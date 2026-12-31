// 100 warm reads, then 1,000 operations from 20 clients: 880 reads and 120 decisions on 30 dives.
const fs = require("node:fs");
const os = require("node:os");
const { login, request } = require("./rehearsal.cjs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const run = process.env.RUN_ID || "load" + Date.now().toString(36);
async function call(path, token, body) {
  const t = performance.now();
  try {
    const r = await fetch(base + "/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    await r.arrayBuffer();
    return {
      ok: r.ok,
      status: r.status,
      node: r.headers.get("x-node"),
      ms: performance.now() - t,
    };
  } catch {
    return { ok: false, status: 0, node: null, ms: performance.now() - t };
  }
}
async function main() {
  const pilot = await login("pilot"),
    relay = await login("relay");
  const warm = `${run}-warm`;
  await request("api/dive/" + warm, pilot, {
    action: "launch",
    version: 0,
    key: "warm-launch",
  });
  for (let i = 0; i < 100; i++) await call("api/dive/" + warm, pilot);
  const dives = Array.from({ length: 30 }, (_, d) => async () => {
    const id = `${run}-${d}`,
      out = [];
    const steps = [
      ["pilot", { action: "launch" }],
      ["pilot", { action: "send", packet: "TX" }],
      ["relay", { action: "resolve", outcome: "received" }],
      ["pilot", { action: "wait" }],
    ];
    let version = 0,
      blocked = false;
    for (const [who, cmd] of steps) {
      const body = { ...cmd, key: `${id}-${version}`, version };
      if (blocked) {
        out.push({
          ok: false,
          status: null,
          node: null,
          ms: null,
          kind: "decision",
          key: body.key,
          dive: id,
          skipped: true,
        });
        version++;
        continue;
      }
      let r = await call(
        "api/dive/" + id,
        who === "pilot" ? pilot : relay,
        body,
      );
      const firstAttempt = r;
      const retried = !r.ok && (r.status === 0 || r.status >= 500);
      if (retried)
        r = await call("api/dive/" + id, who === "pilot" ? pilot : relay, body);
      out.push({
        ...r,
        kind: "decision",
        key: body.key,
        dive: id,
        retried,
        attempts: retried ? [firstAttempt, r] : [r],
      });
      if (!r.ok) blocked = true;
      version++;
    }
    return out;
  });
  const reads = Array.from({ length: 880 }, (_, i) => async () => [
    {
      ...(await call(`api/dive/${run}-${i % 30}`, pilot)),
      kind: "read",
      dive: `${run}-${i % 30}`,
    },
  ]);
  const jobs = [];
  for (let i = 0; i < reads.length; i++) {
    if (i % 29 === 0 && dives.length) jobs.push(dives.shift());
    jobs.push(reads[i]);
  }
  const results = [],
    started = performance.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      while (next < jobs.length) results.push(...(await jobs[next++]()));
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  const pct = (kind, p) => {
    const a = results
      .filter((r) => r.ok && (!kind || r.kind === kind))
      .map((r) => r.ms)
      .sort((x, y) => x - y);
    return Number(a[Math.ceil(a.length * p) - 1]?.toFixed(1));
  };
  const byNode = {};
  for (const r of results) byNode[r.node] = (byNode[r.node] || 0) + 1;
  const accepted = new Set(
    results.filter((r) => r.kind === "decision" && r.ok).map((r) => r.key),
  );
  const durable = new Set();
  const reconciliationErrors = [];
  for (let i = 0; i < 30; i++) {
    const dive = `${run}-${i}`;
    try {
      for (const e of await request("api/dive/" + dive + "/events", pilot))
        durable.add(e.key);
    } catch (e) {
      reconciliationErrors.push({ dive, message: e.message });
    }
  }
  const report = {
    run,
    workloadSeed: "fixed-interleave-v1",
    hardware: {
      platform: os.platform(),
      arch: os.arch(),
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      memoryBytes: os.totalmem(),
    },
    requestMix: { reads: 880, decisions: 120, concurrency: 20, warmReads: 100 },
    reconciliation: {
      durableKeys: [...durable],
      acknowledgedMissing: [...accepted].filter((k) => !durable.has(k)),
      committedUnacknowledged: [...durable].filter((k) => !accepted.has(k)),
      errors: reconciliationErrors,
    },
    skipped: results.filter((r) => r.skipped).length,
    timeouts: results.filter((r) => r.status === 0).length,
    deliberateConflicts: 0,
    operations: results.length,
    seconds: +seconds.toFixed(2),
    perSecond: Math.round(results.length / seconds),
    p50ms: pct(null, 0.5),
    p95ms: pct(null, 0.95),
    liveReadP95ms: pct("read", 0.95),
    acceptedDecisions: results.filter((r) => r.kind === "decision" && r.ok)
      .length,
    failed: results.filter((r) => !r.ok).length,
    retried: results.filter((r) => r.retried).length,
    byNode,
    acceptedKeys: results
      .filter((r) => r.kind === "decision" && r.ok)
      .map((r) => r.key),
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync(
    `evidence/${process.env.LABEL || "load"}.json`,
    JSON.stringify({ ...report, results }, null, 1),
  );
  console.log(
    JSON.stringify({ ...report, acceptedKeys: report.acceptedKeys.length }),
  );
}
main();
