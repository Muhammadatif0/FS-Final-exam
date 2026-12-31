const { test } = require("node:test");
const assert = require("node:assert/strict");
const o = require("../dist/ocean");
const { opening, decide, missing } = require("../dist/dive");
const { compare, random } = require("../scripts/verify.cjs");
const run = (cmds) =>
  cmds.reduce(
    (s, [actor, c]) => decide(s, { ...c, version: s.version }, actor),
    opening(),
  );
const launch = ["pilot", { action: "launch" }];
const send = (packet) => ["pilot", { action: "send", packet }];
const receipt = (outcome) => ["relay", { action: "resolve", outcome }];

test("surface starts empty", () => assert.deepEqual(opening().copies.Ice, []));
test("clock anchors map to 0 and 20000", () => {
  assert.equal(o.calibrate("Kite", 1800), 0);
  assert.equal(o.calibrate("Bell", 16640), 20000);
});
test("clock conversion keeps full precision", () =>
  assert.ok(
    Math.abs(o.calibrate("Bell", 8154) - (20000 * 11454) / 19940) < 1e-9,
  ));
test("collection value counted once per packet", () => {
  assert.equal(o.value(["MAP", "ICE"]).total, 35);
  assert.equal(
    o.value(["TX", "B", "M", "LOG"]).total,
    10 + 12 + 12 + 7 + 38 + 11,
  );
});
test("incomplete collections list absent packets", () =>
  assert.deepEqual(o.value(["TX"]).bonuses[0].absent, ["B", "M"]));
test("lost send spends energy and adds no copy", () => {
  const s = run([launch, send("TX"), receipt("lost")]);
  assert.equal(s.energy, 16);
  assert.deepEqual(s.copies.Bell, ["B", "ICE"]);
});
test("sender keeps its copy", () => {
  const s = run([launch, send("TX"), receipt("received")]);
  assert.ok(s.copies.Kite.includes("TX") && s.copies.Bell.includes("TX"));
});
test("wait is free", () =>
  assert.equal(run([launch, ["pilot", { action: "wait" }]]).energy, 17));
test("only one packet in transit", () =>
  assert.throws(() => run([launch, send("TX"), send("LOG")]), /not available/));
test("roles are enforced", () =>
  assert.throws(
    () => run([["relay", { action: "launch" }]]),
    /Only the pilot/,
  ));
test("foreign fields are rejected", () =>
  assert.throws(
    () => run([["pilot", { action: "launch", packet: "TX" }]]),
    /does not belong/,
  ));
test("stale version conflicts", () =>
  assert.throws(
    () => decide(opening(), { action: "launch", version: 3 }, "pilot"),
    /Stale/,
  ));
test("invalid manifest is refused", () => {
  assert.throws(() => o.validate({ ...o.mission, energy: 25 }), /energy/);
  assert.throws(
    () =>
      o.validate({
        ...o.mission,
        windows: [...o.mission.windows, o.mission.windows[0]],
      }),
    /window/,
  );
});
test("forecasts are probabilities", () =>
  o.mission.windows.forEach((w) =>
    assert.ok(o.probability(w) > 0 && o.probability(w) < 1),
  ));
test("planner state includes underwater copies", () => {
  const a = run([launch, send("TX"), receipt("received")]);
  const b = run([launch, send("TX"), receipt("lost")]);
  assert.equal(o.value(a.copies.Ice).total, o.value(b.copies.Ice).total);
  assert.ok(o.advise(a).expected > o.advise(b).expected);
});
test("ties prefer lower cost", () => {
  const s = opening();
  const choices = o.advise(s, { force: { W1: 0 } }).choices;
  assert.equal(choices[0].packet, "WAIT");
});
test("policy is at least as good as the baseline", () => {
  const a = o.advise(opening());
  assert.ok(a.expected >= a.baseline);
});
test("full enumeration agrees on Mirror Basin", () =>
  compare(require("../data/mirror.json")));
test("full enumeration agrees on 20 seeded dives", () => {
  for (let seed = 100; seed < 120; seed++) compare(random(seed));
});
test("removing a contact never raises the optimum", () =>
  assert.ok(
    o.advise(opening(), { remove: "W8" }).expected <=
      o.advise(opening()).expected + 1e-9,
  ));
test("missing recording is insufficient", () => {
  assert.equal(o.reconstruct([]).verdict, "Insufficient");
  assert.equal(o.reconstruct(["TX", "B"]).verdict, "Insufficient");
});
test("Janus Trench has a delayed fit using ordered distinct peaks", () => {
  const r = o.reconstruct(["TX", "B", "M"]);
  assert.equal(r.verdict, "Delayed");
  assert.deepEqual(
    [r.fits[0].x, r.fits[0].y, r.fits[0].delay],
    [900, 600, 320],
  );
  for (const rec of r.fits[0].records) {
    const peaks = rec.matches.map((m) => m.peak);
    assert.ok(peaks[0] < peaks[1] && peaks[1] < peaks[2]);
    rec.matches.forEach((m) => assert.ok(Math.abs(m.residual) <= 12));
  }
});
test("Mirror Basin stays ambiguous", () => {
  const r = o.reconstruct(["TX", "B", "M"], require("../data/mirror.json"));
  assert.equal(r.verdict, "Ambiguous");
  assert.equal(r.fits.length, 2);
});
test("lost packet with no later path is reported", () => {
  let s = opening();
  s = { ...s, step: o.mission.windows.length };
  assert.ok(missing(s).every((m) => !m.canStillReachIce));
});

test("accepted send debits energy immediately and receipt never debits twice", () => {
  const pending = run([launch, send("TX")]);
  assert.equal(pending.energy, 16);
  assert.equal(pending.phase, "InTransit");
  assert.equal(pending.step, 0);
  assert.ok(!pending.copies.Bell.includes("TX"));
  assert.equal(
    decide(
      pending,
      { action: "resolve", outcome: "received", version: 2 },
      "relay",
    ).energy,
    16,
  );
  assert.equal(
    decide(pending, { action: "resolve", outcome: "lost", version: 2 }, "relay")
      .energy,
    16,
  );
});
test("legacy opening rules retain receipt-time debit for replay", () => {
  const frozen = { manifest: o.mission, model: o.model };
  const start = decide(
    opening(frozen),
    { action: "launch", version: 0 },
    "pilot",
    frozen,
  );
  const send = decide(
    start,
    { action: "send", packet: "TX", version: 1 },
    "pilot",
    frozen,
  );
  assert.equal(send.energy, 17);
  assert.equal(
    decide(
      send,
      { action: "resolve", outcome: "lost", version: 2 },
      "relay",
      frozen,
    ).energy,
    16,
  );
});
test("manifest rejects malformed identifiers, readings, geometry, anchors and duplicate collection members", () => {
  const checks = [
    (m) => {
      m.windows[0].id = "";
    },
    (m) => {
      m.windows[0].noise = 101;
    },
    (m) => {
      m.windows[0].turbulence = -1;
    },
    (m) => {
      m.packets[0].id = "WAIT";
    },
    (m) => {
      m.sets[0].requires.push("TX");
    },
    (m) => {
      m.sets[1].id = m.sets[0].id;
    },
    (m) => {
      m.nodes.Kite = [0, Infinity];
    },
    (m) => {
      m.clocks.Bell = [0, Infinity];
    },
    (m) => {
      m.grid = [NaN];
    },
    (m) => {
      m.delays = [-1];
    },
    (m) => {
      m.packets[0].peaks = [1, 2];
    },
    (m) => {
      m.packets[1].source = "Ice";
    },
    (m) => {
      m.windows = null;
    },
    (m) => {
      m.speed = Infinity;
    },
  ];
  for (const mutate of checks) {
    const m = structuredClone(o.mission);
    mutate(m);
    assert.throws(() => o.validate(m), /Invalid manifest/);
  }
  assert.equal(o.validate(structuredClone(o.mission)).name, o.mission.name);
  assert.equal(o.validate(require("../data/mirror.json")).name, "Mirror Basin");
});
