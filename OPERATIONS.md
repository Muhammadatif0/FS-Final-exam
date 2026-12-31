# Operations guide

## Laptop (one process, SQL.js)
    npm ci && npm run build && npm test && npm start      # http://127.0.0.1:3000
Passwords: pilot-local, relay-local, scientist-local. One role per browser session.
Mirror Basin: `SCENARIO=mirror DB_FILE=mirror.sqlite npm start`.

## Two replicas without Docker (used for the evidence)
Needs PostgreSQL 16, redis-server, nginx.
    npm ci && npm run build && bash ops/local-cluster.sh start     # http://127.0.0.1:8080
    bash ops/local-cluster.sh stop

## Docker Compose (not executed in this submission)
    node scripts/setup.cjs && docker build -t nereid:local . && docker compose up --no-build -d --wait
NGINX 8080, Prometheus 9090, Grafana 3100.

## Checks
    TEST_DATABASE_URL=postgres://ocean@127.0.0.1:5440/ocean_test TEST_REDIS_URL=redis://127.0.0.1:6390 npm run test:all
    (browser cases need Playwright Chromium: npx playwright install chromium)
    npm run check && npm run verify && npm run train && npm run evaluate
    BASE_URL=http://127.0.0.1:8080 node scripts/field.cjs data/drift.json NEW-NAME
    node scripts/replay.cjs exports/NEW-NAME.json [version]
    node scripts/analyse.cjs
    BASE_URL=http://127.0.0.1:8080 LABEL=load-healthy node scripts/load.cjs

## Changing campaign inputs (demonstration)
Edit data/mission.json (or set MISSION_FILE=path), restart, and open a NEW dive name. Existing dives keep their frozen manifest.

## Database
`npm run migrate` applies versioned migrations. Backup: pg_dump -Fc; restore with pg_restore into a new database, then export and replay.

## API additions
GET /api/dive/:id/advice?at=&window=&p=&remove= , /tree, /compare, /analysis?at=&omit=, /package?at=

## Completion follow-up
Fresh evidence and remaining target checks: docs/COMPLETION.md. For a local check:
    npm ci
    npm run check
    npm run build
    npm test
    npm run verify
    npx playwright install chromium
    # Linux/macOS: E2E=1 SCREENSHOTS=1 node --test --test-concurrency=1 tests/browser.test.cjs tests/hearing.test.cjs
    node scripts/config-rehearsal.cjs

Start the server and run, in a separate terminal:
    node scripts/completion-check.cjs
    npx --yes newman run ops/Nereid.postman_collection.json -e ops/postman_environment.json
Default Postman profile is local SQL.js; supply actual configured role passwords via a private environment for Compose. Never export an environment or JSON response log containing bearer tokens.

### Isolated deployment and incident
Docker Desktop/Engine + Compose are required. First run:
    node scripts/setup.cjs
    docker compose build
    docker compose up -d --wait
    docker compose ps
    BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/completion-check.cjs
    bash ops/incident.sh
Open http://127.0.0.1:9090/alerts and http://127.0.0.1:3100/d/nereid (use the privately generated Grafana admin password). Capture dashboard screenshots around the outage interval, raw Prometheus responses, logs and restored headers. The redundancy alert requires only one scrapeable replica for 30 seconds; investigate east/west health, logs, nginx and DB, restart/reload and confirm both healthy. The slow-console alert uses p95 >0.5s over 5m for 2m; inspect latency, DB/cache/CPU and recover when below threshold. The outage harness verifies actual firing and handles distinct run IDs with the same fixed workload mix. It does not fabricate monitoring results. Keep database/cache ports internal.

### Restore on Compose target
Use pg_dump -Fc on the original DB in the isolated project, then pg_restore to a separate PostgreSQL container and volume; point a disposable API at that restored instance and compare exports at the published and pending versions with scripts/replay.cjs. The separately restored PostgreSQL cluster actually used in this follow-up was a cold physical copy of an isolated local instance, not Compose.

### Standalone real-services rehearsal (fresh evidence)
Set TEST_DATABASE_URL and TEST_REDIS_URL to isolated real services and run node --test tests/service.test.cjs. The follow-up used standalone PostgreSQL 19 and Redis 8.12.2; the Compose profile uses pinned different versions. To replicate the non-Docker two-process rehearsal, set DATABASE_URL, REDIS_URL, JWT_SECRET and all three role passwords privately and run node scripts/replica-rehearsal.cjs. The script expects a migrated disposable database. It starts two API processes, warms and measures two 1000-operation workloads, keeps east offline for at least 31 seconds, restores it, confirms header distribution, and captures raw request and metrics data. This local proxy is test-only; do not substitute it for target Compose evidence.
