// Recomputes every decision number quoted in the report.
const fs = require("node:fs");
const o = require("../dist/ocean");
const { opening } = require("../dist/dive");
const pack = require("../evidence/first-dive.json");
const m = o.mission,
  out = {};
const states = [opening(), ...pack.events.map((e) => e.snapshot)];
const brief = (a) =>
  a.choices
    .slice(0, 3)
    .map((c) => ({ a: c.packet, ev: +c.expected.toFixed(3) }));
const at = (w) =>
  states.find(
    (s) =>
      s.step === m.windows.findIndex((x) => x.id === w) &&
      !s.pending &&
      s.phase !== "Ready",
  );
out.path = m.windows.map((w) => ({
  window: w.id,
  q: +o.probability(w).toFixed(3),
  top: brief(o.advise(at(w.id))),
}));
out.trace = [];
for (const w of m.windows)
  for (const bonus of [0, 10, 20, 30, 38, 50, 70, 100]) {
    const mm = {
      ...m,
      sets: m.sets.map((s) => (s.id === "Trace" ? { ...s, bonus } : s)),
    };
    out.trace.push({
      window: w.id,
      bonus,
      action: o.advise(at(w.id), { m: mm }).choices[0].packet,
    });
  }
const open = opening();
const run = (opts) => {
  const a = o.advise(open, opts);
  return {
    first: a.choices[0].packet,
    ev: +a.expected.toFixed(3),
    pTrace: +a.traceProbability.toFixed(4),
  };
};
out.base = run({});
out.blackout = {};
out.perfect = {};
out.removed = {};
for (const w of m.windows) {
  const reach = (p) => {
    const changed = m.windows
      .filter(
        (v) =>
          at(v.id) &&
          o.advise(at(v.id), { force: { [w.id]: p } }).choices[0].packet !==
            o.advise(at(v.id)).choices[0].packet,
      )
      .map((v) => v.id);
    return {
      ...run({ force: { [w.id]: p } }),
      changedRecommendationsAt: changed,
    };
  };
  out.blackout[w.id] = reach(0);
  out.perfect[w.id] = reach(1);
  out.removed[w.id] = run({ remove: w.id });
}
const stress = {
  ...m,
  energy: 24,
  windows: Array.from({ length: 12 }, (_, i) => ({
    ...m.windows[i % 10],
    id: "X" + i,
    cost: 1,
  })),
};
const s = o.advise(opening({ manifest: stress, model: o.model }), {
  m: stress,
});
out.stress = {
  energy: 24,
  windows: 12,
  states: s.explored,
  ms: Math.round(s.milliseconds),
  rssMB: Math.round(s.memoryMB),
};
const mirror = require("../data/mirror.json");
const mo = opening({ manifest: mirror, model: o.model });
const ma = o.advise(mo, { m: mirror });
out.mirror = {
  choices: ma.choices,
  baseline: ma.baseline,
  states: ma.explored,
};
fs.writeFileSync("evidence/analysis.json", JSON.stringify(out, null, 2));
module.exports = out;
