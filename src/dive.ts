import {
  IsString,
  IsInt,
  IsIn,
  Length,
  Matches,
  ValidateIf,
  Min,
} from "class-validator";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  Position,
  Mission,
  Model,
  mission,
  model,
  available,
  advance,
  value,
  reconstruct,
  validate,
  probability,
} from "./ocean";

export class Login {
  @IsIn(["pilot", "relay", "scientist"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["launch", "send", "resolve", "wait", "publish"]) action!: string;
  @ValidateIf((c) => c.action === "send" || c.packet !== undefined)
  @IsString()
  @Length(1, 20)
  packet?: string;
  @ValidateIf((c) => c.action === "resolve" || c.outcome !== undefined)
  @IsIn(["received", "lost"])
  outcome?: string;
}
export type Frozen = { manifest: Mission; model: Model };
export const current: Frozen = { manifest: mission, model };
export type Receipt = { window: string; packet: string; result: string };
export type State = Position & {
  version: number;
  phase: string;
  pending: string;
  receipts: Receipt[];
};

export function opening(f: Frozen = current): State {
  const m = f.manifest;
  const copies: Record<string, string[]> = {};
  for (const n of Object.keys(m.nodes))
    copies[n] = m.packets.filter((p) => p.source === n).map((p) => p.id);
  return {
    copies,
    step: 0,
    energy: m.energy,
    phase: "Ready",
    version: 0,
    pending: "",
    receipts: [],
  };
}

export const meaning = (c: Command) =>
  JSON.stringify([c.action, c.version, c.packet ?? null, c.outcome ?? null]);

export function decide(
  before: State,
  c: Command,
  actor: string,
  f: Frozen = current,
): State {
  const m = f.manifest;
  if (
    (c.action !== "send" && c.packet !== undefined) ||
    (c.action !== "resolve" && c.outcome !== undefined)
  )
    throw new BadRequestException("Field does not belong to this action");
  if (c.action === "send" && !c.packet)
    throw new BadRequestException("Packet required");
  if (c.action === "resolve" && !c.outcome)
    throw new BadRequestException("Outcome required");
  const role =
    c.action === "resolve"
      ? "relay"
      : c.action === "publish"
        ? "scientist"
        : "pilot";
  if (actor !== role)
    throw new ForbiddenException("Only the " + role + " may " + c.action);
  if (c.version !== before.version)
    throw new ConflictException(
      "Stale version: dive is at version " + before.version,
    );
  const s = structuredClone(before);
  const w = m.windows[s.step];
  if (c.action === "launch" && s.phase === "Ready") {
    validate(m);
    s.phase = "Open";
  } else if (c.action === "send" && s.phase === "Open" && w) {
    if (!available(s, m).includes(c.packet!))
      throw new ConflictException("Packet cannot be sent in this window");
    s.pending = c.packet!;
    s.phase = "InTransit";
  } else if (
    (c.action === "wait" && s.phase === "Open") ||
    (c.action === "resolve" && s.phase === "InTransit")
  ) {
    s.receipts.push({
      window: w.id,
      packet: s.pending,
      result: c.outcome || "skipped",
    });
    Object.assign(s, advance(s, s.pending, c.outcome === "received", m));
    s.pending = "";
    s.phase = s.step === m.windows.length ? "Review" : "Open";
  } else if (c.action === "publish" && s.phase === "Review")
    s.phase = "Published";
  else throw new ConflictException("Action not available in phase " + s.phase);
  s.version++;
  return s;
}

/* Which absent packets could still have reached Ice, ignoring probability. */
export function missing(s: State, f: Frozen = current) {
  const m = f.manifest;
  return m.packets
    .filter((p) => !s.copies.Ice.includes(p.id))
    .map((p) => {
      const holders = Object.keys(s.copies).filter((n) =>
        s.copies[n].includes(p.id),
      );
      const reach = new Map(holders.map((n) => [n, s.energy]));
      for (const w of m.windows.slice(s.step)) {
        const e = reach.get(w.sender);
        if (e !== undefined && e >= w.cost)
          reach.set(
            w.receiver,
            Math.max(reach.get(w.receiver) ?? -1, e - w.cost),
          );
      }
      return {
        packet: p.id,
        heldBy: holders,
        canStillReachIce: reach.has("Ice"),
      };
    });
}

export function view(s: State, f: Frozen = current) {
  const m = f.manifest;
  return {
    ...s,
    window: m.windows[s.step] || null,
    available: available(s, m),
    score: value(s.copies.Ice, m),
    science: reconstruct(s.copies.Ice, m),
    missing: missing(s, f),
    manifest: {
      ...m,
      windows: m.windows.map((w) => ({ ...w, p: probability(w, f.model) })),
    },
    model: f.model.version,
  };
}
