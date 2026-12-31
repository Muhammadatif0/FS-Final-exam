// Deterministic fit (no random seed). Batches 1-75 fit, 76-90 select, 1-90 final fit, 91-120 held out.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { cell, probability } = require("../dist/ocean");
const raw = fs.readFileSync("data/archive.json", "utf8");
const rows = JSON.parse(raw);
const mean = (a) => a.reduce((n, v) => n + v, 0) / a.length;
const between = (a, b) => rows.filter((r) => r.batch >= a && r.batch <= b);
const brier = (set, m) =>
  mean(set.map((r) => (probability(r, m) - r.received) ** 2));
const fit = {
  constant: (set) => ({
    kind: "constant",
    constant: mean(set.map((r) => r.received)),
  }),
  logistic: (set) => {
    const x = (s) => [1, s.noise / 100, s.turbulence / 100, s.range / 25];
    const w = [0, 0, 0, 0];
    for (let i = 0; i < 6000; i++) {
      const g = [0, 0, 0, 0];
      for (const s of set) {
        const f = x(s);
        const p = 1 / (1 + Math.exp(-f.reduce((a, v, j) => a + v * w[j], 0)));
        f.forEach((v, j) => (g[j] += (s.received - p) * v));
      }
      g.forEach((v, j) => (w[j] += (1.0 * v) / set.length));
    }
    return { kind: "logistic", w, rangeScale: 25 };
  },
  // Cells shrink towards the base rate with the weight of 8 records, so rare combinations stay near it.
  table: (set) => {
    const prior = mean(set.map((r) => r.received)),
      seen = {};
    for (const r of set) (seen[cell(r)] ||= []).push(r.received);
    const table = {};
    for (const [k, v] of Object.entries(seen))
      table[k] = (v.reduce((a, b) => a + b, 0) + 8 * prior) / (v.length + 8);
    return { kind: "table", table, prior };
  },
};
const development = {};
for (const [name, f] of Object.entries(fit))
  development[name] = brier(between(76, 90), f(between(1, 75)));
const chosen = Object.keys(development).sort(
  (a, b) => development[a] - development[b],
)[0];
const model = {
  ...fit[chosen](between(1, 90)),
  version: chosen + "-2",
  features: ["bias", "noise/100", "turbulence/100", "range/25"],
  baseRate: mean(between(1, 90).map((r) => r.received)),
  development,
  fitBatches: "1-90",
  trainingRows: between(1, 90).length,
  dataRevision: crypto
    .createHash("sha256")
    .update(raw)
    .digest("hex")
    .slice(0, 16),
  command: "npm run build && npm run train",
};
model.alternatives = Object.fromEntries(
  Object.entries(fit).map(([n, f]) => [n, f(between(1, 90))]),
);
fs.writeFileSync("data/model.json", JSON.stringify(model, null, 2) + "\n");
console.log({ development, chosen });
