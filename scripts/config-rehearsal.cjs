const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nereid-config-"));
const db = path.join(dir, "state.sqlite"),
  changed = path.join(dir, "changed.json");
const base = "http://127.0.0.1:3195";
const m = require("../data/mission.json");
fs.writeFileSync(changed, JSON.stringify({ ...m, energy: m.energy + 1 }));
let server;
async function stop() {
  if (server) {
    const done = new Promise((r) => server.once("exit", r));
    server.kill();
    await done;
    server = null;
  }
}
async function start(file, release) {
  const env = {
    ...process.env,
    PORT: "3195",
    DB_FILE: db,
    MISSION_FILE: file,
    RELEASE_ID: release,
  };
  delete env.DATABASE_URL;
  server = spawn(process.execPath, ["dist/main.js"], { env, stdio: "ignore" });
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(base + "/health")).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("API not ready");
}
async function api(route, token, body) {
  const res = await fetch(base + "/" + route, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body && JSON.stringify(body),
  });
  assert.ok(res.ok, await res.clone().text());
  return res.json();
}
async function publish(id) {
  const tokens = {};
  for (const role of ["pilot", "relay", "scientist"])
    tokens[role] = (
      await api("login", "", { name: role, password: role + "-local" })
    ).token;
  const endpoint = "api/dive/" + id;
  let s = await api(endpoint, tokens.pilot);
  for (const cmd of require("../data/drift.json")) {
    const role =
      cmd.action === "resolve"
        ? "relay"
        : cmd.action === "publish"
          ? "scientist"
          : "pilot";
    s = await api(endpoint, tokens[role], {
      ...cmd,
      version: s.version,
      key: "v" + s.version,
    });
  }
  return api(endpoint + "/package", tokens.scientist);
}
(async () => {
  try {
    await start("data/mission.json", "config-original");
    const original = await publish("original");
    assert.equal(original.score.total, 107);
    assert.equal(original.energy, 0);
    await stop();
    await start(changed, "config-changed");
    const replacement = await publish("changed");
    const token = (
      await api("login", "", { name: "scientist", password: "scientist-local" })
    ).token;
    const retained = await api("api/dive/original/package", token);
    assert.deepEqual(retained, original);
    assert.equal(replacement.manifest.energy, 18);
    assert.equal(replacement.energy, 1);
    assert.equal(replacement.score.total, 107);
    assert.equal(replacement.science.verdict, original.science.verdict);
    const result = {
      storage: "isolated persistent SQL.js file",
      original: {
        release: original.release,
        energy: original.manifest.energy,
        remaining: original.energy,
        score: original.score.total,
        version: original.version,
      },
      changed: {
        release: replacement.release,
        energy: replacement.manifest.energy,
        remaining: replacement.energy,
        score: replacement.score.total,
        version: replacement.version,
      },
      retainedOriginalUnchanged: true,
    };
    fs.writeFileSync(
      "evidence/completion-config-rehearsal.json",
      JSON.stringify(result, null, 2),
    );
    console.log(result);
  } finally {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
