#!/usr/bin/env bash
# Run on a disposable, authenticated runner. Different project names and port sets isolate staging/exam.
set -euo pipefail
: "${IMAGE:?immutable image reference (repo@sha256:...)}"
: "${RELEASE_DIR:?private release directory}"
: "${COMPOSE_PROJECT_NAME:?isolated project name}"
[[ "$IMAGE" =~ @sha256:[[:xdigit:]]{64}$ ]] || { echo "Digest required"; exit 1; }
: "${RELEASE_ID:=$IMAGE}"
: "${EDGE_PORT:=8080}"
mkdir -p "$RELEASE_DIR"
test -f "$RELEASE_DIR/.env"
# Compose reads credentials from the private file, never from the repository.
export RELEASE_ID EDGE_PORT
compose() { docker compose --env-file "$RELEASE_DIR/.env" -p "$COMPOSE_PROJECT_NAME" "$@"; }
previous=$(cat "$RELEASE_DIR/active" 2>/dev/null || true)
previous_release=$(cat "$RELEASE_DIR/release-id" 2>/dev/null || true)
base="http://127.0.0.1:$EDGE_PORT"
launch() {
  IMAGE="$1" RELEASE_ID="$2" compose up -d --no-build --wait --wait-timeout 150 || return 1
  compose exec -T edge nginx -s reload || return 1
  curl -fsS --retry 5 --retry-connrefused "$base/health" |
    EXPECTED="$2" node -e 'let b="";process.stdin.on("data",d=>b+=d);process.stdin.on("end",()=>{const r=JSON.parse(b);if(!r.ok||r.release!==process.env.EXPECTED)process.exit(1);console.log("Verified release",r.release);});' || return 1
  BASE_URL="$base" node --env-file="$RELEASE_DIR/.env" scripts/rehearsal.cjs || return 1
}
if docker pull "$IMAGE" && launch "$IMAGE" "$RELEASE_ID"; then
  printf '%s\n' "$IMAGE" > "$RELEASE_DIR/active"
  printf '%s\n' "$RELEASE_ID" > "$RELEASE_DIR/release-id"
  echo "Deployment passed: $IMAGE"
else
  echo "Deployment failed; attempting previous release"
  if [ -n "$previous" ]; then
    launch "$previous" "$previous_release" || { echo "Rollback failed: investigate"; exit 2; }
    echo "Rollback verified: $previous"
  else
    echo "No prior release available; isolate the failed deployment."
  fi
  exit 1
fi
