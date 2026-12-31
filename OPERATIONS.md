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
