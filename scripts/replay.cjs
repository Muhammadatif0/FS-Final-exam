// Usage: node scripts/replay.cjs <package.json> [version]. Recomputes from opening data and accepted commands.
const fs = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const { opening, decide, view } = require("../dist/dive");
const pack = JSON.parse(fs.readFileSync(process.argv[2]));
const at = Number(process.argv[3] ?? pack.events.length);
if (!Number.isInteger(at) || at < 0 || at > pack.events.length)
  throw Error("Unknown version");
const frozen = {
  manifest: pack.manifest,
  model: pack.model,
  rulesVersion: pack.rulesVersion ?? 1,
  release: pack.release,
};
let state = opening(frozen);
let divergence = null;
for (const e of pack.events.slice(0, at)) {
  if (e.version !== state.version + 1) {
    divergence = { version: e.version, why: "unexpected order" };
    break;
  }
  state = decide(state, e.command, e.actor, frozen);
  if (!isDeepStrictEqual(state, e.snapshot)) {
    divergence = { version: e.version, why: "snapshot differs" };
    break;
  }
}
const v = view(state, frozen);
if (
  !divergence &&
  at === pack.events.length &&
  (v.score.total !== pack.score.total ||
    v.science.verdict !== pack.science.verdict)
)
  divergence = { version: at, why: "published result differs" };
console.log(
  JSON.stringify(
    {
      dive: pack.dive,
      version: state.version,
      phase: state.phase,
      energy: state.energy,
      score: v.score.total,
      verdict: v.science.verdict,
      holdings: state.copies,
      divergence,
    },
    null,
    2,
  ),
);
if (divergence) process.exitCode = 1;
