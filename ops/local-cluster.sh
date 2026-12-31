#!/usr/bin/env bash
# Native equivalent of compose for a machine without a Docker daemon: PostgreSQL, Redis, two replicas, NGINX.
# Usage: ops/local-cluster.sh start|stop   (needs postgresql 16, redis-server, nginx; run `npm run build` first)
set -euo pipefail
W=${WORK:-/tmp/nereid-lab}
PG=${PG_BIN:-/usr/lib/postgresql/16/bin}
asdb() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
if [ "$1" = stop ]; then
  for f in "$W"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; done
  redis-cli -p 6390 shutdown nosave 2>/dev/null || true
  asdb "$PG/pg_ctl -D $W/pg stop" || true
  exit 0
fi
mkdir -p "$W" && chmod 755 "$W"
if [ ! -d "$W/pg" ]; then
  mkdir "$W/pg"; [ "$(id -u)" = 0 ] && chown postgres "$W/pg"
  asdb "$PG/initdb -D $W/pg -A trust -U ocean" >/dev/null
fi
asdb "$PG/pg_ctl -D $W/pg -o '-p 5440 -k /tmp' -l $W/pg/server.log start" >/dev/null
for d in ocean ocean_test; do psql -h 127.0.0.1 -p 5440 -U ocean -d postgres -tc "select 1 from pg_database where datname='$d'" | grep -q 1 || createdb -h 127.0.0.1 -p 5440 -U ocean $d; done
redis-server --port 6390 --daemonize yes --save '' >/dev/null
export DATABASE_URL=postgres://ocean@127.0.0.1:5440/ocean REDIS_URL=redis://127.0.0.1:6390
export JWT_SECRET=${JWT_SECRET:-local-lab-signing-key-not-for-production-0000}
export PILOT_PASSWORD=${PILOT_PASSWORD:-pilot-local} RELAY_PASSWORD=${RELAY_PASSWORD:-relay-local} SCIENTIST_PASSWORD=${SCIENTIST_PASSWORD:-scientist-local}
node scripts/migrate.cjs
for r in east:3001 west:3002; do
  INSTANCE_ID=${r%:*} PORT=${r#*:} nohup node dist/main.js >"$W/${r%:*}.log" 2>&1 & echo $! >"$W/${r%:*}.pid"
done
cat >"$W/nginx.conf" <<CONF
pid $W/nginx.pid; error_log $W/nginx.err; events {}
http { access_log off; upstream consoles { server 127.0.0.1:3001 max_fails=2 fail_timeout=5s; server 127.0.0.1:3002 max_fails=2 fail_timeout=5s; }
 server { listen 127.0.0.1:8080; location = /metrics { return 404; }
  location / { proxy_pass http://consoles; proxy_set_header Host \$host; proxy_next_upstream error timeout http_502 http_503; } } }
CONF
nginx -c "$W/nginx.conf"
for i in $(seq 40); do curl -fs 127.0.0.1:3001/health >/dev/null && curl -fs 127.0.0.1:3002/health >/dev/null && break; sleep 0.5; done
echo "Ready at http://127.0.0.1:8080"
