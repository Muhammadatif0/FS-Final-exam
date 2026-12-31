// Independent full-tree enumeration (no memo, no shared planner code) against the application.
const assert = require("node:assert/strict");
const { advise, mission, model, probability } = require("../dist/ocean");
function enumerate(m, q, i, energy, held) {
  const value = (ice) =>
    m.packets
      .filter((p) => ice.includes(p.id))
      .reduce((a, p) => a + p.value, 0) +
    m.sets
      .filter((s) => s.requires.every((r) => ice.includes(r)))
      .reduce((a, s) => a + s.bonus, 0);
  if (i === m.windows.length) return { v: value(held.Ice), actions: [] };
  const w = m.windows[i];
  const actions = [
    {
      packet: "WAIT",
      cost: 0,
      expected: enumerate(m, q, i + 1, energy, held).v,
    },
  ];
  for (const p of held[w.sender])
    if (w.cost <= energy && !held[w.receiver].includes(p)) {
      const got = { ...held, [w.receiver]: [...held[w.receiver], p] };
      const expected =
        q[i] * enumerate(m, q, i + 1, energy - w.cost, got).v +
        (1 - q[i]) * enumerate(m, q, i + 1, energy - w.cost, held).v;
      actions.push({ packet: p, cost: w.cost, expected });
    }
  const max = Math.max(...actions.map((a) => a.expected));
  const best = actions
    .filter((a) => max - a.expected <= 1e-6)
    .sort((a, b) => a.cost - b.cost || (a.packet < b.packet ? -1 : 1))[0];
  return { v: best.expected, best: best.packet, actions };
}
const opening = (m) =>
  Object.fromEntries(
    Object.keys(m.nodes).map((n) => [
      n,
      m.packets.filter((p) => p.source === n).map((p) => p.id),
    ]),
  );
function compare(m) {
  const q = m.windows.map((w) => probability(w, model));
  const mine = enumerate(m, q, 0, m.energy, opening(m));
  const app = advise(
    { step: 0, energy: m.energy, copies: opening(m) },
    { m, md: model },
  );
  assert.equal(app.choices[0].packet, mine.best);
  assert.equal(app.choices.length, mine.actions.length);
  for (const a of mine.actions)
    assert.ok(
      Math.abs(
        app.choices.find((c) => c.packet === a.packet).expected - a.expected,
      ) < 1e-9,
    );
  return { best: mine.best, expected: mine.v, actions: mine.actions };
}
function random(seed) {
  let n = seed;
  const u = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const names = ["Kite", "Bell", "Moth", "Ice"];
  return {
    ...mission,
    energy: 3 + Math.floor(u() * 7),
    windows: Array.from({ length: 5 }, (_, i) => {
      const a = Math.floor(u() * 3);
      let b = Math.floor(u() * 4);
      if (b === a) b = 3;
      return {
        id: "S" + i,
        sender: names[a],
        receiver: names[b],
        cost: 1 + Math.floor(u() * 3),
        noise: Math.floor(u() * 101),
        turbulence: Math.floor(u() * 101),
        range: 1 + Math.floor(u() * 25),
      };
    }),
  };
}
module.exports = { compare, random, enumerate };
if (require.main === module) {
  const input = require("../data/mirror.json");
  const result = compare(input);
  for (let seed = 1; seed <= 50; seed++) compare(random(seed));
  const report = {
    input: "data/mirror.json (5 windows) + 50 generated dives, seeds 1-50",
    tolerance: 1e-9,
    mirror: result,
    status: "all agree",
  };
  require("node:fs").mkdirSync("evidence", { recursive: true });
  require("node:fs").writeFileSync(
    "evidence/verification.json",
    JSON.stringify(report, null, 2),
  );
  console.log(report);
}
