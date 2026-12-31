#!/usr/bin/env bash
# Run only in the isolated examination Compose deployment; does not delete volumes.
set -euo pipefail
: "${ENV_FILE:=.env}"
: "${BASE_URL:=http://127.0.0.1:8080}"
: "${PROM_URL:=http://127.0.0.1:9090}"
export BASE_URL
tag=$(date +%s)
dir="evidence/incident-$tag"
mkdir -p "$dir"
compose(){ docker compose --env-file "$ENV_FILE" "$@"; }
restore(){ compose start east >/dev/null 2>&1 || true; }
trap restore EXIT
snapshot(){
  curl -fsS "$PROM_URL/api/v1/query?query=up%7Bjob%3D%22nereid%22%7D" > "$dir/$1-up.json"
  curl -fsS "$PROM_URL/api/v1/alerts" > "$dir/$1-alerts.json"
}
start=$(date +%s)
snapshot before
RUN_ID="h-$tag" LABEL="incident-$tag/healthy" node --env-file="$ENV_FILE" scripts/load.cjs
date -u +%FT%TZ > "$dir/loss-start.txt"
compose stop east
# Wait for scrape and for:30s alert, then verify it is actually firing.
for i in $(seq 1 20); do
  snapshot outage
  if node -e 'const a=require("./"+process.argv[1]);process.exit(a.data.alerts.some(x=>x.labels.alertname==="RedundancyLost"&&x.state==="firing")?0:1)' "$dir/outage-alerts.json"; then break; fi
  sleep 5
done
node -e 'const a=require("./"+process.argv[1]);if(!a.data.alerts.some(x=>x.labels.alertname==="RedundancyLost"&&x.state==="firing"))process.exit(1)' "$dir/outage-alerts.json"
RUN_ID="l-$tag" LABEL="incident-$tag/interrupted" node --env-file="$ENV_FILE" scripts/load.cjs
compose start east
compose exec -T edge nginx -s reload
date -u +%FT%TZ > "$dir/loss-end.txt"
for i in $(seq 1 30); do
  snapshot recovered
  if node -e 'const a=require("./"+process.argv[1]);process.exit(a.data.result.length===2&&a.data.result.every(x=>x.value[1]==="1")?0:1)' "$dir/recovered-up.json"; then break; fi
  sleep 5
done
for i in $(seq 1 20); do curl -fsS -D - "$BASE_URL/health" -o /dev/null; done > "$dir/recovered-headers.txt"
grep -iq 'x-node: east' "$dir/recovered-headers.txt"
grep -iq 'x-node: west' "$dir/recovered-headers.txt"
compose logs --since 10m east west > "$dir/replica-logs.txt"
end=$(date +%s)
for metric in 'up{job="nereid"}' 'sum by(instance)(rate(nereid_http_seconds_count[1m]))' 'histogram_quantile(0.95,sum by(le)(rate(nereid_http_seconds_bucket[1m])))' 'sum by(result)(rate(nereid_cache_reads_total[1m]))' 'sum by(action)(rate(nereid_decisions_total[1m]))'; do
  n=$(printf '%s' "$metric" | sha256sum | cut -c1-10)
  curl -fsSG "$PROM_URL/api/v1/query_range" --data-urlencode "query=$metric" --data-urlencode "start=$start" --data-urlencode "end=$end" --data-urlencode "step=5s" > "$dir/metric-$n.json"
done
node - "$dir" <<'NODE'
const fs=require("node:fs"),dir=process.argv[2];
for(const name of ["healthy","interrupted"]){
 const r=JSON.parse(fs.readFileSync(dir+"/"+name+".json"));
 if(r.operations!==1000 || r.reconciliation.acknowledgedMissing.length || r.reconciliation.errors.length)throw Error("Unreconciled workload "+name);
 console.log(name,r.liveReadP95ms+"ms",r.failed+" failed",r.byNode);
}
NODE
echo "Evidence saved in $dir. Capture Grafana dashboard covering loss-start/loss-end and review incident report."
