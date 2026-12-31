import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export type Link = {
  id: string;
  sender: string;
  receiver: string;
  cost: number;
  noise: number;
  turbulence: number;
  range: number;
};
export type Packet = {
  id: string;
  source: string;
  value: number;
  peaks?: number[];
};
export type Mission = {
  name: string;
  energy: number;
  speed: number;
  clocks: Record<string, number[]>;
  nodes: Record<string, number[]>;
  grid: number[];
  delays: number[];
  tolerance: number;
  packets: Packet[];
  windows: Link[];
  sets: { id: string; requires: string[]; bonus: number }[];
};
export type Model = {
  version: string;
  kind: "constant" | "logistic" | "table";
  w?: number[];
  constant?: number;
  rangeScale?: number;
  table?: Record<string, number>;
  prior?: number;
};
export type Position = {
  step: number;
  energy: number;
  copies: Record<string, string[]>;
};

export const digest = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 12);

export function validate(m: Mission) {
  const fail = (why: string): never => {
    throw new Error("Invalid manifest: " + why);
  };
  const int = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const unique = (ids: unknown[]) => new Set(ids).size === ids.length;
  const id = (v: unknown) =>
    typeof v === "string" && /^[A-Za-z0-9_-]{1,20}$/.test(v);
  const records = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === "object" && !Array.isArray(v);
  const arrays = (v: unknown): v is number[] =>
    Array.isArray(v) && v.length > 0 && v.every(finite);
  if (!records(m) || typeof m.name !== "string" || !m.name.trim()) fail("name");
  if (!records(m.nodes)) fail("nodes");
  const nodes = Object.keys(m.nodes);
  if (
    nodes.length !== 4 ||
    ["Kite", "Bell", "Moth", "Ice"].some((n) => !nodes.includes(n))
  )
    fail("expected nodes Kite, Bell, Moth, Ice");
  for (const n of nodes)
    if (!arrays(m.nodes[n]) || m.nodes[n].length !== 2)
      fail("coordinates " + n);
  if (!int(m.energy) || m.energy > 24) fail("energy must be an integer 0..24");
  if (
    !Array.isArray(m.packets) ||
    m.packets.length < 1 ||
    m.packets.length > 6 ||
    m.packets.some(
      (p) => !records(p) || !id(p.id) || p.id === "WAIT" || p.id === "END",
    ) ||
    !unique(m.packets.map((p) => p.id))
  )
    fail("packet identifiers");
  const sources: Record<string, string> = { TX: "Kite", B: "Bell", M: "Moth" };
  for (const p of m.packets) {
    if (!nodes.includes(p.source) || !int(p.value)) fail("packet " + p.id);
    if (
      Object.hasOwn(sources, p.id) &&
      (p.source !== sources[p.id] ||
        !arrays(p.peaks) ||
        (p.id === "TX" ? p.peaks.length !== 3 : p.peaks.length < 3))
    )
      fail("recording " + p.id);
    if (
      p.peaks !== undefined &&
      (!arrays(p.peaks) ||
        p.peaks.some((t, i) => i > 0 && t <= p.peaks![i - 1]))
    )
      fail("peaks must be increasing in " + p.id);
    if (p.peaks !== undefined && p.source === "Ice")
      fail("recording requires a recorder clock");
  }
  if (
    !Array.isArray(m.windows) ||
    m.windows.length < 4 ||
    m.windows.length > 12 ||
    m.windows.some((w) => !records(w) || !id(w.id)) ||
    !unique(m.windows.map((w) => w.id))
  )
    fail("window count or identifiers");
  for (const w of m.windows)
    if (
      !nodes.includes(w.sender) ||
      !nodes.includes(w.receiver) ||
      w.sender === w.receiver ||
      !int(w.cost) ||
      ![w.noise, w.turbulence].every((v) => finite(v) && v >= 0 && v <= 100) ||
      !finite(w.range) ||
      w.range < 0
    )
      fail("window " + w.id);
  if (
    !Array.isArray(m.sets) ||
    m.sets.some((s) => !records(s) || !id(s.id)) ||
    !unique(m.sets.map((s) => s.id))
  )
    fail("collection identifiers");
  for (const s of m.sets)
    if (
      !int(s.bonus) ||
      !Array.isArray(s.requires) ||
      !s.requires.length ||
      !unique(s.requires) ||
      !s.requires.every((r) => m.packets.some((p) => p.id === r))
    )
      fail("collection " + s.id);
  if (!records(m.clocks)) fail("clock anchors");
  for (const n of ["Kite", "Bell", "Moth"]) {
    const c = m.clocks[n];
    if (!arrays(c) || c.length !== 2 || !(c[1] > c[0]))
      fail("clock anchors " + n);
  }
  if (
    !finite(m.speed) ||
    m.speed <= 0 ||
    !finite(m.tolerance) ||
    m.tolerance < 0 ||
    !arrays(m.grid) ||
    !unique(m.grid) ||
    !arrays(m.delays) ||
    !unique(m.delays) ||
    m.delays.some((d) => d < 0)
  )
    fail("acoustic settings");
  return m;
}

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
export const mission: Mission = validate(
  read(
    process.env.MISSION_FILE ||
      "data/" +
        (process.env.SCENARIO === "mirror" ? "mirror" : "mission") +
        ".json",
  ),
);
export const model: Model = read("data/model.json");

export const cell = (s: Pick<Link, "noise" | "turbulence" | "range">) =>
  [
    Math.min(3, Math.floor(s.noise / 25)),
    Math.min(2, Math.floor(s.turbulence / (100 / 3))),
    s.range <= 8 ? 0 : s.range <= 16 ? 1 : 2,
  ].join("-");

export function probability(
  s: Pick<Link, "noise" | "turbulence" | "range">,
  md: Model = model,
): number {
  if (md.kind === "constant") return md.constant!;
  if (md.kind === "table") return md.table![cell(s)] ?? md.prior!;
  const x = [1, s.noise / 100, s.turbulence / 100, s.range / md.rangeScale!];
  return 1 / (1 + Math.exp(-x.reduce((a, v, i) => a + v * md.w![i], 0)));
}

export function value(ids: string[], m: Mission = mission) {
  const base = m.packets
    .filter((p) => ids.includes(p.id))
    .reduce((a, p) => a + p.value, 0);
  const bonuses = m.sets.map((s) => {
    const absent = s.requires.filter((id) => !ids.includes(id));
    return { id: s.id, points: absent.length ? 0 : s.bonus, absent };
  });
  return {
    base,
    bonuses,
    total: base + bonuses.reduce((a, b) => a + b.points, 0),
  };
}

export function available(s: Position, m: Mission = mission) {
  const w = m.windows[s.step];
  if (!w || w.cost > s.energy) return [];
  return s.copies[w.sender]
    .filter((p) => !s.copies[w.receiver].includes(p))
    .sort();
}

/* An accepted send spends the window cost whether it is received or lost. */
export function advance(
  s: Position,
  packet: string,
  ok: boolean,
  m: Mission = mission,
): Position {
  const w = m.windows[s.step];
  const copies = { ...s.copies };
  if (ok && packet) copies[w.receiver] = [...copies[w.receiver], packet];
  return { step: s.step + 1, energy: s.energy - (packet ? w.cost : 0), copies };
}

export type Options = {
  m?: Mission;
  md?: Model;
  force?: Record<string, number>;
  remove?: string;
};
export type Choice = {
  packet: string;
  q: number;
  cost: number;
  expected: number;
  success: number;
  failure: number;
  onSuccess: string;
  onFailure: string;
};

export function planner(o: Options = {}) {
  const base = o.m ?? mission;
  const md = o.md ?? model;
  const m = o.remove
    ? { ...base, windows: base.windows.filter((w) => w.id !== o.remove) }
    : base;
  const q = m.windows.map((w) => o.force?.[w.id] ?? probability(w, md));
  const nodes = Object.keys(m.nodes).sort();
  const ids = m.packets.map((p) => p.id);
  // Window index, energy and every node's holdings determine all future legal actions and scores.
  const key = (s: Position) =>
    s.step +
    "|" +
    s.energy +
    "|" +
    nodes
      .map((n) => s.copies[n].reduce((a, p) => a | (1 << ids.indexOf(p)), 0))
      .join(".");
  const memo = new Map<string, { expected: number; best: string }>();
  const END = "END";

  function solve(s: Position): { expected: number; best: string } {
    if (s.step >= m.windows.length)
      return { expected: value(s.copies.Ice, m).total, best: END };
    const k = key(s);
    let hit = memo.get(k);
    if (!hit) {
      const top = rank(s)[0];
      memo.set(k, (hit = { expected: top.expected, best: top.packet }));
    }
    return hit;
  }
  function rank(s: Position): Choice[] {
    const w = m.windows[s.step];
    if (!w) return [];
    const list: Choice[] = [...available(s, m), ""].map((p) => {
      const chance = p ? q[s.step] : 1;
      const S = solve(advance(s, p, true, m));
      const F = p ? solve(advance(s, p, false, m)) : S;
      return {
        packet: p || "WAIT",
        q: chance,
        cost: p ? w.cost : 0,
        expected: chance * S.expected + (1 - chance) * F.expected,
        success: S.expected,
        failure: F.expected,
        onSuccess: S.best,
        onFailure: F.best,
      };
    });
    // Order by value; within 1e-6 of the maximum prefer lower cost, then ASCII identifier.
    const out: Choice[] = [];
    while (list.length) {
      const max = Math.max(...list.map((c) => c.expected));
      const pick = list
        .filter((c) => max - c.expected <= 1e-6)
        .sort((a, b) => a.cost - b.cost || (a.packet < b.packet ? -1 : 1))[0];
      out.push(pick);
      list.splice(list.indexOf(pick), 1);
    }
    return out;
  }
  const greedy = (s: Position) =>
    [...available(s, m)].sort((a, b) => {
      const v = (id: string) => m.packets.find((p) => p.id === id)!.value;
      return v(b) - v(a) || (a < b ? -1 : 1);
    })[0] ?? "";

  /* Exact expectation of a terminal measure when a fixed policy is followed. */
  function follow(
    root: Position,
    policy: (s: Position) => string,
    measure: (s: Position) => number,
  ) {
    const seen = new Map<string, number>();
    const go = (s: Position): number => {
      if (s.step >= m.windows.length) return measure(s);
      const k = key(s);
      if (!seen.has(k)) {
        const p = policy(s),
          c = p ? q[s.step] : 1;
        seen.set(
          k,
          c * go(advance(s, p, true, m)) +
            (p ? (1 - c) * go(advance(s, p, false, m)) : 0),
        );
      }
      return seen.get(k)!;
    };
    return go(root);
  }
  const optimal = (s: Position) => {
    const b = solve(s).best;
    return b === "WAIT" || b === END ? "" : b;
  };
  return {
    m,
    q,
    rank,
    solve,
    follow,
    greedy,
    optimal,
    states: () => memo.size,
  };
}

/* A state at a later window keeps its place when an earlier-listed future window is removed. */
export function advise(root: Position, o: Options = {}) {
  const started = performance.now();
  const base = o.m ?? mission;
  if (o.remove) {
    const i = base.windows.findIndex((w) => w.id === o.remove);
    if (i < root.step) o = { ...o, remove: undefined };
  }
  const p = planner(o);
  const choices = p.rank(root);
  const expected = choices[0]?.expected ?? value(root.copies.Ice, p.m).total;
  const trace = base.sets.find((s) => s.id === "Trace");
  const hasTrace = (s: Position) =>
    trace && trace.requires.every((id) => s.copies.Ice.includes(id)) ? 1 : 0;
  return {
    window: p.m.windows[root.step]?.id ?? null,
    choices,
    expected,
    baseline: p.follow(root, p.greedy, (s) => value(s.copies.Ice, p.m).total),
    traceProbability: p.follow(root, p.optimal, hasTrace),
    baselineTraceProbability: p.follow(root, p.greedy, hasTrace),
    explored: p.states(),
    milliseconds: performance.now() - started,
    memoryMB: process.resourceUsage().maxRSS / 1024, // peak resident set
  };
}

export type Tree = {
  window: string | null;
  score: number;
  actions: (Choice & { branches: { result: string; tree: Tree }[] })[];
};
export function tree(root: Position, depth = 2, o: Options = {}): Tree {
  const p = planner(o);
  const walk = (s: Position, d: number): Tree => ({
    window: p.m.windows[s.step]?.id ?? null,
    score: value(s.copies.Ice, p.m).total,
    actions:
      d === 0
        ? []
        : p.rank(s).map((c) => {
            const packet = c.packet === "WAIT" ? "" : c.packet;
            const results = packet ? ["received", "lost"] : ["wait"];
            return {
              ...c,
              branches: results.map((result) => ({
                result,
                tree: walk(
                  advance(s, packet, result === "received", p.m),
                  d - 1,
                ),
              })),
            };
          }),
  });
  return walk(root, depth);
}

export function calibrate(node: string, t: number, m: Mission = mission) {
  const [a, b] = m.clocks[node];
  return (20000 * (t - a)) / (b - a);
}

export function reconstruct(ids: string[], m: Mission = mission) {
  const readings = m.packets
    .filter((p) => p.peaks && ids.includes(p.id))
    .map((p) => ({
      id: p.id,
      node: p.source,
      raw: p.peaks!,
      times: p.peaks!.map((t) => calibrate(p.source, t, m)),
    }));
  const by = (id: string) => readings.find((r) => r.id === id);
  const tx = by("TX"),
    bell = by("B"),
    moth = by("M");
  type Match = {
    peak: number;
    target: number;
    observed: number;
    residual: number;
  };
  const fits: {
    x: number;
    y: number;
    delay: number;
    rms: number;
    records: { id: string; node: string; matches: Match[] }[];
  }[] = [];
  if (tx && bell && moth) {
    const dist = (n: string, x: number, y: number) =>
      Math.hypot(x - m.nodes[n][0], y - m.nodes[n][1]);
    for (const x of m.grid)
      for (const y of m.grid)
        for (const delay of m.delays) {
          const records = [];
          for (const r of [bell, moth]) {
            const shift =
              delay +
              (1000 * (dist(tx.node, x, y) + dist(r.node, x, y))) / m.speed;
            const targets = tx.times.map((t) => t + shift);
            let best: Match[] | null = null,
              bestSum = Infinity;
            const choose = (
              k: number,
              from: number,
              picked: Match[],
              sum: number,
            ) => {
              if (k === 3) {
                // Enumeration is lexicographic, so ties keep the earliest peak indices.
                if (sum < bestSum - 1e-9) {
                  best = picked;
                  bestSum = sum;
                }
                return;
              }
              for (let i = from; i < r.times.length; i++) {
                const residual = r.times[i] - targets[k];
                if (Math.abs(residual) <= m.tolerance + 1e-9)
                  choose(
                    k + 1,
                    i + 1,
                    [
                      ...picked,
                      {
                        peak: i + 1,
                        target: targets[k],
                        observed: r.times[i],
                        residual,
                      },
                    ],
                    sum + residual * residual,
                  );
              }
            };
            choose(0, 0, [], 0);
            if (!best) break;
            records.push({ id: r.id, node: r.node, matches: best as Match[] });
          }
          if (records.length === 2) {
            const sum = records
              .flatMap((r) => r.matches)
              .reduce((a, v) => a + v.residual ** 2, 0);
            fits.push({ x, y, delay, rms: Math.sqrt(sum / 6), records });
          }
        }
  }
  fits.sort(
    (a, b) =>
      (Math.abs(a.rms - b.rms) > 1e-9 ? a.rms - b.rms : 0) ||
      a.delay - b.delay ||
      a.x - b.x ||
      a.y - b.y,
  );
  const verdict = !(tx && bell && moth)
    ? "Insufficient"
    : !fits.length
      ? "Unresolved"
      : fits.every((f) => f.delay === 0)
        ? "Reflection"
        : fits.every((f) => f.delay > 0)
          ? "Delayed"
          : "Ambiguous";
  const span = (v: number[]) =>
    v.length ? [Math.min(...v), Math.max(...v)] : null;
  return {
    readings,
    fits,
    verdict,
    absent: ["TX", "B", "M"].filter((id) => !ids.includes(id)),
    uncertainty: {
      x: span(fits.map((f) => f.x)),
      y: span(fits.map((f) => f.y)),
      delay: span(fits.map((f) => f.delay)),
    },
  };
}
