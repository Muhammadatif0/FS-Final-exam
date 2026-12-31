import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  ConflictException,
  UnauthorizedException,
  ValidationPipe,
  Header,
  Catch,
  ExceptionFilter,
  ArgumentsHost,
  HttpException,
  CanActivate,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { init, db, Ledger } from "./store";
import {
  Command,
  Login,
  State,
  Frozen,
  current,
  opening,
  missing,
} from "./dive";
import {
  model,
  probability,
  advise,
  tree,
  reconstruct,
  value,
  digest,
  Options,
  Model,
} from "./ocean";

const node = process.env.INSTANCE_ID || hostname();
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["pilot", "relay", "scientist"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "nereid", audience: "console" };
const latency = new Histogram({
  name: "nereid_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();

@Injectable()
class Session implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      );
      req.actor = payload.sub;
    } catch (e) {
      throw new UnauthorizedException(
        (e as Error).name === "TokenExpiredError"
          ? "Session expired"
          : "Sign in required",
      );
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid dive name");
    return true;
  }
}
@Catch()
class Errors implements ExceptionFilter {
  catch(error: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500,
      message: unknown = "Internal error";
    if (error instanceof HttpException) {
      status = error.getStatus();
      message = (error.getResponse() as any).message ?? error.message;
    } else if (error?.type === "entity.parse.failed") {
      status = 400;
      message = "Malformed JSON";
    } else if (error?.driverError?.code === "55P03") {
      status = 503;
      message = "Dive is busy, retry with the same command key";
    } else if (
      /ECONNREFUSED|terminat|Connection/i.test(String(error?.message))
    ) {
      status = 503;
      message = "Authoritative database unavailable";
    } else
      console.error(
        JSON.stringify({
          request: res.getHeader("X-Request-Id"),
          error: String(error?.message),
        }),
      );
    res.status(status).json({
      statusCode: status,
      message,
      requestId: res.getHeader("X-Request-Id"),
    });
  }
}
@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node, release: process.env.RELEASE_ID || "local" };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException("Wrong console or password");
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        expiresIn: "45m",
      }),
    };
  }
}

const version = (at?: string) => {
  if (at === undefined) return undefined;
  if (!/^\d+$/.test(at)) throw new BadRequestException("Unknown version");
  return Number(at);
};
/* Preview controls never reach the journal and never change the learned model. */
function preview(f: Frozen, query: Record<string, string>): Options {
  const o: Options = { m: f.manifest, md: f.model };
  const known = (id: string) => {
    if (!f.manifest.windows.some((w) => w.id === id))
      throw new BadRequestException("Unknown window");
    return id;
  };
  if (query.window !== undefined) {
    const p = Number(query.p);
    if (query.p === undefined || query.p === "" || !(p >= 0 && p <= 1))
      throw new BadRequestException("p must be between 0 and 1");
    o.force = { [known(query.window)]: p };
  }
  if (query.remove) o.remove = known(query.remove);
  return o;
}

@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}

  @Get("mission") manifest() {
    const m = current.manifest;
    return {
      ...m,
      catalogue: digest(m),
      model,
      windows: m.windows.map((w) => ({ ...w, p: probability(w) })),
    };
  }
  @Get("dive/:id/advice") async advice(
    @Param("id") id: string,
    @Query() query: Record<string, string>,
  ) {
    const { state, frozen } = await this.ledger.at(id, version(query.at));
    const o = preview(frozen, query);
    if (state.phase === "InTransit")
      throw new ConflictException(
        "Receipt pending; no new pilot action is legal",
      );
    return {
      version: state.version,
      preview: !!(o.force || o.remove),
      ...advise(state, o),
    };
  }
  @Get("dive/:id/tree") async tree(
    @Param("id") id: string,
    @Query() query: Record<string, string>,
  ) {
    const { state, frozen } = await this.ledger.at(id, version(query.at));
    return {
      version: state.version,
      ...tree(
        state,
        state.phase === "InTransit" ? 0 : 2,
        preview(frozen, query),
      ),
    };
  }
  /* First state on this dive's path where the constant and chosen forecasts disagree. */
  @Get("dive/:id/compare") async compare(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const { state, frozen } = await this.ledger.at(id, version(at));
    const events = (await this.ledger.events(id)).filter(
      (e) => e.version <= state.version,
    );
    const constant: Model = {
      version: "constant",
      kind: "constant",
      constant: (frozen.model as any).baseRate,
    };
    const states: State[] = [
      opening(frozen),
      ...events.map((e) => e.snapshot),
    ].filter((s) => s.pending === "");
    const seen = new Set<number>();
    const rows = states
      .filter(
        (s) =>
          s.step < frozen.manifest.windows.length &&
          !seen.has(s.step) &&
          seen.add(s.step),
      )
      .map((s) => {
        const a = advise(s, { m: frozen.manifest, md: frozen.model });
        const b = advise(s, { m: frozen.manifest, md: constant });
        return {
          version: s.version,
          window: a.window,
          chosen: a.choices[0].packet,
          constant: b.choices[0].packet,
          margin:
            a.choices.length > 1
              ? a.choices[0].expected - a.choices[1].expected
              : null,
        };
      });
    return {
      at: state.version,
      firstDifference: rows.find((r) => r.chosen !== r.constant) ?? null,
      rows,
    };
  }
  @Get("dive/:id/analysis") async analysis(
    @Param("id") id: string,
    @Query("at") at?: string,
    @Query("omit") omit?: string,
  ) {
    const { state, frozen } = await this.ledger.at(id, version(at));
    return reconstruct(
      state.copies.Ice.filter((p) => p !== omit),
      frozen.manifest,
    );
  }
  /* Evidence package: enough to replay the dive and trace a statement back to decisions. */
  @Get("dive/:id/package") async pack(
    @Param("id") id: string,
    @Query("at") at?: string,
  ) {
    const { state, frozen } = await this.ledger.at(id, version(at));
    const events = (await this.ledger.events(id)).filter(
      (e) => e.version <= state.version,
    );
    let before = opening(frozen);
    const trace = [];
    for (const e of events) {
      if (e.command.action === "send" || e.command.action === "wait") {
        const a = advise(before, { m: frozen.manifest, md: frozen.model });
        trace.push({
          version: e.version,
          window: a.window,
          operator: e.actor,
          chosen: e.command.packet ?? "WAIT",
          recommended: a.choices[0].packet,
          forecast: a.choices[0].packet === "WAIT" ? null : a.choices[0].q,
          result: e.command.action === "wait" ? "skipped" : "pending",
          receiptVersion: null as number | null,
        });
      }
      if (e.command.action === "resolve") {
        const last = trace.at(-1)!;
        last.result = e.command.outcome!;
        last.receiptVersion = e.version;
        Object.assign(last, { receiptActor: e.actor, receiptKey: e.key });
      }
      before = e.snapshot;
    }
    return {
      dive: id,
      version: state.version,
      release: frozen.release ?? "legacy-unrecorded",
      catalogue: digest(frozen.manifest),
      manifest: frozen.manifest,
      model: frozen.model,
      rulesVersion: frozen.rulesVersion ?? 1,
      phase: state.phase,
      holdings: state.copies,
      energy: state.energy,
      receipts: state.receipts,
      score: value(state.copies.Ice, frozen.manifest),
      missing: missing(state, frozen),
      science: reconstruct(state.copies.Ice, frozen.manifest),
      trace,
      events: events.map(({ response, ...e }) => e),
    };
  }
  @Get("dive/:id") state(@Param("id") id: string, @Query("at") at?: string) {
    return this.ledger.read(id, version(at));
  }
  @Get("dive/:id/events") async events(@Param("id") id: string) {
    return (await this.ledger.events(id)).map(({ response, ...e }) => e);
  }
  @Post("dive/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Request & { actor: string },
  ) {
    req.res!.locals.action = c.action;
    return this.ledger.apply(id, c, req.actor);
  }
}
@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}

async function main() {
  await init();
  const app = await NestFactory.create(App, { logger: ["error", "warn"] });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const request = randomUUID(),
      stop = latency.startTimer();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", node);
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      console.log(
        JSON.stringify({
          request,
          node,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          action: res.locals.action,
          seconds,
        }),
      );
    });
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: false,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new Errors());
  app.use(files("public"));
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();
