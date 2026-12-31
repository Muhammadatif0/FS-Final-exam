const { request, login } = require("./rehearsal.cjs");
const { execSync } = require("node:child_process");
(async () => {
  const t = await login("pilot"),
    id = "cache-" + Date.now().toString(36),
    out = {};
  const timed = async (label) => {
    const s = performance.now();
    const v = await request("api/dive/" + id, t);
    out[label] = {
      version: v.version,
      ms: +(performance.now() - s).toFixed(1),
    };
  };
  await request("api/dive/" + id, t, {
    action: "launch",
    version: 0,
    key: "a",
  });
  await timed("cold");
  await timed("warm");
  await request("api/dive/" + id, t, { action: "wait", version: 1, key: "b" });
  await timed("afterDecision");
  const cli = process.env.REDIS_CLI || "redis-cli -p 6390";
  execSync(cli + " shutdown nosave || true");
  await timed("redisDown");
  await request("api/dive/" + id, t, { action: "wait", version: 2, key: "c" });
  await timed("decisionWithRedisDown");
  execSync("redis-server --port 6390 --daemonize yes --save ''");
  console.log(JSON.stringify(out, null, 2));
})();
