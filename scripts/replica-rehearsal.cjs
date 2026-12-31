// Local non-Docker rehearsal. Requires real disposable PostgreSQL and Redis.
// This test harness is not the assessed NGINX deployment.
const fs = require("node:fs");
const http = require("node:http");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const { createClient } = require("redis");
const base = "http://127.0.0.1:3210";
const nodes = [
  { name: "east", port: 3211 },
  { name: "west", port: 3212 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
const env = { ...process.env, RELEASE_ID: "completion-local-replica" };
if (!env.DATABASE_URL || !env.REDIS_URL)
  throw Error("Provide disposable DATABASE_URL and REDIS_URL");
const children = new Map();
let proxy;
function start(n) {
  const log = fs.openSync(
    "evidence/completion-" + n.name + "-requests.jsonl",
    "a",
  );
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: { ...env, PORT: String(n.port), INSTANCE_ID: n.name },
    stdio: ["ignore", log, log],
  });
  children.set(n.name, child);
}
async function stop(n) {
  const child = children.get(n.name);
  if (!child) return;
  const done = new Promise((r) => child.once("exit", r));
  child.kill();
  await done;
  children.delete(n.name);
}
async function ready(n) {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch("http://127.0.0.1:" + n.port + "/health")).ok) return;
    } catch {}
    await sleep(250);
  }
  throw Error("Replica not healthy " + n.name);
}
async function workload(label, id) {
  const p = spawn(process.execPath, ["scripts/load.cjs"], {
    env: { ...env, BASE_URL: base, RUN_ID: id, LABEL: label },
    stdio: "ignore",
  });
  assert.equal(await new Promise((r) => p.on("exit", r)), 0);
  const data = require("../evidence/" + label + ".json");
  assert.equal(data.operations, 1000);
  assert.equal(data.reconciliation.acknowledgedMissing.length, 0);
  assert.equal(data.reconciliation.errors.length, 0);
  assert.equal(data.reconciliation.committedUnacknowledged.length, 0);
  return {
    operations: data.operations,
    p95: data.liveReadP95ms,
    failed: data.failed,
    accepted: data.acceptedDecisions,
    byNode: data.byNode,
  };
}
async function metrics(label, n) {
  const res = await fetch("http://127.0.0.1:" + n.port + "/metrics");
  fs.writeFileSync(
    "evidence/completion-" + label + "-" + n.name + "-metrics.txt",
    await res.text(),
  );
}
async function main() {
  const redis = createClient({
    url: env.REDIS_URL,
    socket: { reconnectStrategy: false },
  });
  await redis.connect();
  assert.equal(await redis.ping(), "PONG");
  await redis.quit();
  for (const n of nodes) {
    start(n);
    await ready(n);
  }
  let next = 0;
  proxy = http.createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = Buffer.concat(parts);
    const route = nodes[next++ % 2];
    const other = nodes.find((n) => n !== route);
    // Requests remain authenticated and keep the same command identity on failover.
    for (const n of [route, other]) {
      try {
        const response = await fetch("http://127.0.0.1:" + n.port + req.url, {
          method: req.method,
          headers: {
            "content-type": req.headers["content-type"] || "application/json",
            authorization: req.headers.authorization || "",
          },
          body: body.length ? body : undefined,
          signal: AbortSignal.timeout(4000),
        });
        for (const name of ["content-type", "x-node", "x-request-id"]) {
          const v = response.headers.get(name);
          if (v) res.setHeader(name, v);
        }
        res.statusCode = response.status;
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      } catch {}
    }
    res.statusCode = 502;
    res.end("{}");
  });
  await new Promise((r) => proxy.listen(3210, "127.0.0.1", r));
  const healthy = await workload("completion-load-healthy", "h-" + run);
  await metrics("healthy", nodes[0]);
  await metrics("healthy", nodes[1]);
  const lostAt = new Date().toISOString(),
    startTime = Date.now();
  await stop(nodes[0]);
  const interrupted = await workload("completion-load-interrupted", "l-" + run);
  await metrics("interrupted", nodes[1]);
  // Maintain loss for at least 30 s for a clearly observed offline interval.
  await sleep(Math.max(0, 31000 - (Date.now() - startTime)));
  start(nodes[0]);
  await ready(nodes[0]);
  const restoredAt = new Date().toISOString();
  const responseNodes = [];
  for (let i = 0; i < 20; i++)
    responseNodes.push((await fetch(base + "/health")).headers.get("x-node"));
  assert.equal(new Set(responseNodes).size, 2);
  await metrics("recovered", nodes[0]);
  await metrics("recovered", nodes[1]);
  const evidence = {
    profile:
      "two actual API replicas + real PostgreSQL/Redis behind a test-only round-robin proxy; not Docker/NGINX",
    run,
    healthy,
    interrupted,
    lostAt,
    restoredAt,
    durationSeconds: (Date.now() - startTime) / 1000,
    responseNodes,
    observability:
      "raw prom-client metrics and request logs; no Prometheus/Grafana deployment or alert claimed",
  };
  fs.writeFileSync(
    "evidence/completion-local-replica.json",
    JSON.stringify(evidence, null, 2),
  );
  console.log(evidence);
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (proxy) proxy.close();
    for (const n of nodes) await stop(n);
  });
