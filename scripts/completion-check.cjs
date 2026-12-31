// Uses HTTP for all operational checks; computes probabilities independently of dist/ocean.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { login, request, field } = require("./rehearsal.cjs");
const md = require("../data/model.json");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const out = process.env.CHECK_LABEL || "completion-check";
function independent(w) {
  if (md.kind === "constant") return md.constant;
  if (md.kind === "table") {
    const k = [
      Math.min(3, Math.floor(w.noise / 25)),
      Math.min(2, Math.floor((3 * w.turbulence) / 100)),
      w.range <= 8 ? 0 : w.range <= 16 ? 1 : 2,
    ].join("-");
    return md.table[k] ?? md.prior;
  }
  const [bias, n, t, r] = md.w;
  const logOdds =
    bias +
    (n * w.noise) / 100 +
    (t * w.turbulence) / 100 +
    (r * w.range) / md.rangeScale;
  return 1 / (1 + Math.exp(-logOdds));
}
async function main() {
  const pilot = await login("pilot"),
    relay = await login("relay"),
    scientist = await login("scientist");
  const m = await request("api/mission", pilot);
  const rows = m.windows.map((w) => ({
    id: w.id,
    noise: w.noise,
    turbulence: w.turbulence,
    range: w.range,
    api: w.p,
    offline: independent(w),
    difference: Math.abs(w.p - independent(w)),
  }));
  rows.forEach((w) => assert.ok(w.difference < 1e-12));
  assert.equal(m.model.version, md.version);
  const name = "check-" + Date.now().toString(36),
    path = "api/dive/" + name;
  const start = await request(path, pilot);
  await request(path, pilot, { action: "launch", version: 0, key: "launch" });
  const send = { action: "send", packet: "TX", version: 1, key: "send" };
  const pending = await request(path, pilot, send);
  assert.equal(pending.energy, start.energy - start.window.cost);
  assert.equal(pending.phase, "InTransit");
  assert.equal(pending.step, 0);
  assert.deepEqual(pending.copies.Ice, []);
  assert.deepEqual(await request(path, pilot, send), pending);
  const pendingEvidence = await request(path + "/package?at=2", scientist);
  assert.equal(pendingEvidence.trace[0].result, "pending");
  assert.equal(pendingEvidence.events.length, 2);
  const receipt = {
    action: "resolve",
    outcome: "received",
    version: 2,
    key: "receipt",
  };
  const actual = await request(path, relay, receipt);
  assert.equal(actual.energy, pending.energy);
  assert.equal(actual.version, 3);
  assert.deepEqual(await request(path, relay, receipt), actual);
  assert.equal((await request(path + "/events", scientist)).length, 3);
  assert.deepEqual(await request(path + "?at=2", pilot), pending);
  const rehearsal = "hearing-" + Date.now().toString(36);
  const mirror = m.name === "Mirror Basin";
  await field(
    require(mirror ? "../data/passage.json" : "../data/drift.json"),
    rehearsal,
  );
  const publication = await request(
    "api/dive/" + rehearsal + "/package",
    scientist,
  );
  assert.equal(publication.phase, "Published");
  assert.equal(publication.science.verdict, mirror ? "Ambiguous" : "Delayed");
  assert.equal(publication.score.total, mirror ? 72 : 107);
  assert.equal(publication.rulesVersion, 2);
  const health = await (await fetch(base + "/health")).json();
  const data = {
    release: health.release,
    manifest: m.name,
    openingEnergy: start.energy,
    model: md.version,
    parity: rows,
    maximumDifference: Math.max(...rows.map((r) => r.difference)),
    flightRecorder: {
      dive: name,
      pendingVersion: 2,
      pendingEnergy: pending.energy,
      phase: pending.phase,
      available: pending.available,
      score: pending.score.total,
      currentVersion: actual.version,
      identicalReceiptReplay: true,
      journalCount: 3,
    },
    publication: {
      dive: rehearsal,
      version: publication.version,
      score: publication.score.total,
      verdict: publication.science.verdict,
      energy: publication.energy,
      fitCount: publication.science.fits.length,
    },
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync("evidence/" + out + ".json", JSON.stringify(data, null, 2));
  fs.writeFileSync(
    "evidence/" + out + "-publication.json",
    JSON.stringify(publication, null, 2),
  );
  fs.writeFileSync(
    "evidence/" + out + "-pending.json",
    JSON.stringify(pendingEvidence, null, 2),
  );
  console.log(JSON.stringify(data, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
