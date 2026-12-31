// Real PostgreSQL and Redis, real HTTP. Set TEST_DATABASE_URL (empty, disposable) and TEST_REDIS_URL.
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { Client } = require("pg");
const url = process.env.TEST_DATABASE_URL;
const base = "http://127.0.0.1:3197";
const env = {
  ...process.env,
  DATABASE_URL: url,
  REDIS_URL: process.env.TEST_REDIS_URL,
  PORT: "3197",
  JWT_SECRET: "test-signing-key-test-signing-key-0000",
  PILOT_PASSWORD: "pilot-local",
  RELAY_PASSWORD: "relay-local",
  SCIENTIST_PASSWORD: "scientist-local",
};
let server, pilot, relay;
const call = async (path, token, body) => {
  const r = await fetch(base + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: typeof body === "string" ? body : body && JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};
const dive = () => "t" + Math.random().toString(36).slice(2, 10);
const launch = (key) => ({ action: "launch", version: 0, key });

describe("service", { skip: !url && "TEST_DATABASE_URL not set" }, () => {
  before(async () => {
    execFileSync("node", ["scripts/migrate.cjs"], { env });
    server = spawn("node", ["dist/main.js"], { env, stdio: "ignore" });
    for (let i = 0; i < 60; i++) {
      try {
        await fetch(base + "/health");
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    const login = async (name) =>
      (await call("login", "", { name, password: name + "-local" })).body.token;
    pilot = await login("pilot");
    relay = await login("relay");
  });
  after(() => server?.kill());

  test("401 without a token", async () =>
    assert.equal((await call("api/dive/abc", "x")).status, 401));
  test("403 for the wrong role", async () =>
    assert.equal(
      (await call("api/dive/" + dive(), relay, launch("k1"))).status,
      403,
    ));
  test("400 for unknown fields and malformed JSON", async () => {
    assert.equal(
      (await call("api/dive/" + dive(), pilot, { ...launch("k1"), extra: 1 }))
        .status,
      400,
    );
    assert.equal((await call("api/dive/" + dive(), pilot, "{bad")).status, 400);
  });
  test("identical retry returns the original response once", async () => {
    const path = "api/dive/" + dive();
    const first = await call(path, pilot, launch("same"));
    await call(path, pilot, { action: "wait", version: 1, key: "later" });
    const again = await call(path, pilot, launch("same"));
    assert.deepEqual(again.body, first.body);
    assert.equal((await call(path + "/events", pilot)).body.length, 2);
  });
  test("reused key with a different meaning is 409", async () => {
    const path = "api/dive/" + dive();
    await call(path, pilot, launch("k"));
    assert.equal(
      (await call(path, pilot, { action: "wait", version: 1, key: "k" }))
        .status,
      409,
    );
  });
  test("two commands on one version: exactly one wins, even with no prior row", async () => {
    const path = "api/dive/" + dive();
    const results = await Promise.all([
      call(path, pilot, launch("a")),
      call(path, pilot, launch("b")),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  });
  test("history and live reads do not share a cache entry", async () => {
    const path = "api/dive/" + dive();
    await call(path, pilot, launch("k"));
    await call(path, pilot);
    assert.equal((await call(path + "?at=0", pilot)).body.version, 0);
    assert.equal((await call(path, pilot)).body.version, 1);
    assert.equal((await call(path + "?at=9", pilot)).status, 400);
  });
  test("previews leave the journal unchanged", async () => {
    const path = "api/dive/" + dive();
    await call(path, pilot, launch("k"));
    const p = await call(path + "/advice?window=W1&p=0", pilot);
    assert.equal(p.body.choices[0].packet, "WAIT");
    assert.equal((await call(path + "/events", pilot)).body.length, 1);
  });
  test("journal refuses edits and the row lock waits are bounded", async () => {
    const id = dive();
    await call("api/dive/" + id, pilot, launch("k"));
    const a = new Client({ connectionString: url }),
      b = new Client({ connectionString: url });
    await a.connect();
    await b.connect();
    try {
      await assert.rejects(
        a.query("UPDATE decision SET actor='x' WHERE dive=$1", [id]),
        /append-only/,
      );
      await a.query("BEGIN");
      await a.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]);
      await b.query("BEGIN");
      await b.query("SET LOCAL lock_timeout='300ms'");
      await assert.rejects(
        b.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]),
        /lock timeout/,
      );
      // An unrelated dive is not blocked.
      assert.equal(
        (await call("api/dive/" + dive(), pilot, launch("k"))).status,
        201,
      );
    } finally {
      await a.end();
      await b.end();
    }
  });
  test(
    "real Redis replies to PING and service records cache hits",
    { skip: !process.env.TEST_REDIS_URL },
    async () => {
      const { createClient } = require("redis");
      const cache = createClient({
        url: process.env.TEST_REDIS_URL,
        socket: { reconnectStrategy: false },
      });
      try {
        await cache.connect();
        assert.equal(await cache.ping(), "PONG");
        const path = "api/dive/" + dive();
        await call(path, pilot, launch("warm"));
        const hit = async () => {
          const text = await (await fetch(base + "/metrics")).text();
          return Number(
            text.match(/nereid_cache_reads_total\{result="hit"\} (\d+)/)?.[1] ||
              0,
          );
        };
        const before = await hit();
        await call(path, pilot);
        await call(path, pilot);
        assert.ok((await hit()) > before);
        await call(path, pilot, { action: "wait", version: 1, key: "next" });
        assert.equal((await call(path, pilot)).body.version, 2);
      } finally {
        if (cache.isOpen) await cache.quit();
      }
    },
  );
});
