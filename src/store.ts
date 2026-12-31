import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
  MigrationInterface,
  QueryRunner,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Counter } from "prom-client";
import {
  Command,
  State,
  Frozen,
  current,
  decide,
  opening,
  view,
  meaning,
} from "./dive";
import { digest } from "./ocean";

@Entity()
export class Dive {
  @PrimaryColumn({ type: "varchar" }) id!: string;
  @Column({ type: "simple-json" }) state!: State;
  @Column({ type: "int", default: 0 }) version!: number;
  @Column({ type: "simple-json", nullable: true }) frozen!: Frozen | null;
}
@Entity()
@Index(["dive", "version"], { unique: true })
@Index(["dive", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column({ type: "varchar" }) dive!: string;
  @Column({ type: "int" }) version!: number;
  @Column({ type: "varchar" }) actor!: string;
  @Column({ type: "varchar" }) key!: string;
  @Column({ type: "simple-json" }) command!: Command;
  @Column({ type: "simple-json" }) snapshot!: State;
  @Column({ type: "simple-json", nullable: true }) response!: unknown;
  @Column({ type: "varchar", nullable: true }) catalogue!: string | null;
  @Column({ type: "varchar", nullable: true }) model!: string | null;
  @Column({ type: "varchar" }) at!: string;
}

export class Baseline1700000000001 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `CREATE TABLE IF NOT EXISTS dive (id varchar PRIMARY KEY, state text NOT NULL)`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS decision (seq serial PRIMARY KEY,
      dive varchar NOT NULL REFERENCES dive(id), version integer NOT NULL, actor varchar NOT NULL,
      key varchar NOT NULL, command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL,
      UNIQUE(dive,version), UNIQUE(dive,key))`);
  }
  async down() {}
}
export class Evidence1700000000002 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TABLE dive ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0`,
    );
    await q.query(`ALTER TABLE dive ADD COLUMN IF NOT EXISTS frozen text`);
    await q.query(`UPDATE dive SET version = (state::json->>'version')::int`);
    await q.query(
      `ALTER TABLE decision ADD COLUMN IF NOT EXISTS response text`,
    );
    await q.query(
      `ALTER TABLE decision ADD COLUMN IF NOT EXISTS catalogue varchar`,
    );
    await q.query(
      `ALTER TABLE decision ADD COLUMN IF NOT EXISTS model varchar`,
    );
    await q.query(`CREATE OR REPLACE FUNCTION journal_is_append_only() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'decision journal is append-only'; END $$ LANGUAGE plpgsql`);
    await q.query(`CREATE TRIGGER decision_append_only BEFORE UPDATE OR DELETE ON decision
      FOR EACH ROW EXECUTE FUNCTION journal_is_append_only()`);
  }
  async down(q: QueryRunner) {
    await q.query(`DROP TRIGGER decision_append_only ON decision`);
  }
}

const url = process.env.DATABASE_URL;
const common = { entities: [Dive, Decision] };
export const db = new DataSource(
  url
    ? {
        type: "postgres",
        url,
        ...common,
        synchronize: false,
        migrations: [Baseline1700000000001, Evidence1700000000002],
      }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "nereid.sqlite",
        autoSave: true,
        synchronize: true,
        ...common,
      },
);
const hits = new Counter({
  name: "nereid_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "nereid_decisions_total",
  help: "Accepted decisions",
  labelNames: ["action"],
});
const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => {});

export async function init() {
  await db.initialize();
  if (cache)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}

@Injectable()
export class Ledger {
  private tail: Promise<unknown> = Promise.resolve();

  events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { dive: id }, order: { version: "ASC" } });
  }
  /* State and the frozen inputs at a version. An omitted version means live. */
  async at(
    id: string,
    cut?: number,
  ): Promise<{ state: State; frozen: Frozen }> {
    const row = await db.getRepository(Dive).findOneBy({ id });
    const frozen = row?.frozen ?? current;
    let state = row?.state ?? opening(frozen);
    if (cut !== undefined && cut !== state.version) {
      if (!Number.isInteger(cut) || cut < 0 || cut > state.version)
        throw new BadRequestException("Unknown version");
      const e =
        cut === 0
          ? null
          : await db
              .getRepository(Decision)
              .findOneBy({ dive: id, version: cut });
      state = e ? e.snapshot : opening(frozen);
    }
    return { state, frozen };
  }
  /* Cache keys carry the authoritative version, so a cached view can never be stale. */
  async read(id: string, cut?: number) {
    const [row] = await db
      .getRepository(Dive)
      .find({ where: { id }, select: { version: true, id: true } });
    const version = cut ?? row?.version ?? 0;
    const k = `nereid:view:v2:${id}:v${version}`;
    const usable = row && cache?.isReady && version <= row.version;
    if (usable) {
      const hit = await cache.get(k).catch(() => null);
      if (hit) {
        hits.inc({ result: "hit" });
        return JSON.parse(hit);
      }
    }
    hits.inc({ result: cache?.isReady ? "miss" : "bypass" });
    const { state, frozen } = await this.at(id, cut);
    const data = view(state, frozen);
    if (usable)
      await cache
        .set(`nereid:view:v2:${id}:v${state.version}`, JSON.stringify(data), {
          EX: 60,
        })
        .catch(() => null);
    return data;
  }
  async apply(id: string, c: Command, actor: string) {
    let replayed = false;
    const run = () =>
      db.transaction(async (manager) => {
        const repo = manager.getRepository(Dive);
        if (url) {
          await manager.query("SET LOCAL lock_timeout = '3s'");
          // Lock order: per-dive advisory lock (covers a dive with no row), then the row.
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
        }
        let dive = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        const journal = manager.getRepository(Decision);
        const prev = await journal.findOneBy({ dive: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || meaning(prev.command) !== meaning(c))
            throw new ConflictException(
              "Command key already used for a different command",
            );
          replayed = true;
          return prev.response ?? view(prev.snapshot, dive?.frozen ?? current);
        }
        const frozen = dive?.frozen ?? current;
        const state = decide(dive?.state ?? opening(frozen), c, actor, frozen);
        const response = view(state, frozen);
        dive = repo.create({ id, state, version: state.version, frozen });
        await repo.save(dive);
        await journal.insert({
          dive: id,
          version: state.version,
          key: c.key,
          actor,
          command: { ...c },
          snapshot: state,
          response: response as object,
          catalogue: digest(frozen.manifest),
          model: frozen.model.version,
          at: new Date().toISOString(),
        });
        return response;
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    const result = await op;
    if (!replayed) commits.inc({ action: c.action });
    return result;
  }
}
