const fs = require("node:fs");
const { probability } = require("../dist/ocean");
const rows = require("../data/archive.json").filter((r) => r.batch > 90);
const model = require("../data/model.json");
const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const BOUNDARY = 13; // hundreds of metres; fixed as the middle of the 1-25 range before evaluation
function summary(m, set) {
  const bins = Array.from({ length: 5 }, () => []);
  const errors = set.map((r) => {
    const p = probability(r, m);
    bins[Math.min(4, Math.floor(p * 5))].push({ p, y: r.received });
    return (p - r.received) ** 2;
  });
  return {
    n: set.length,
    observed: mean(set.map((r) => r.received)),
    brier: mean(errors),
    bands: bins
      .map((b, i) => ({
        from: i / 5,
        to: (i + 1) / 5,
        n: b.length,
        forecast: mean(b.map((s) => s.p)),
        observed: mean(b.map((s) => s.y)),
      }))
      .filter((b) => b.n),
  };
}
const out = {
  evaluationBatches: "91-120",
  selected: model.version,
  boundary: BOUNDARY,
  methods: {},
};
for (const [name, m] of Object.entries(model.alternatives))
  out.methods[name] = {
    all: summary(m, rows),
    short: summary(
      m,
      rows.filter((r) => r.range <= BOUNDARY),
    ),
    long: summary(
      m,
      rows.filter((r) => r.range > BOUNDARY),
    ),
  };
fs.mkdirSync("evidence", { recursive: true });
fs.writeFileSync("evidence/evaluation.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
