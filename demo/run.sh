#!/usr/bin/env bash
#
# One-command demo: start the platform + this example service, register the
# service, run a real payment through the saga, and open the delivered image.
#
# Prereqs: the platform repo is a sibling dir (../constructor), Go + Node + Docker
# installed. Run from the example-service repo root:  bash demo/run.sh
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"      # example-service root
PLATFORM="${PLATFORM_DIR:-$HERE/../constructor}"
JWT_SECRET="devsecret"
PORT_SVC=4000
PORT_HTTP=8080
LOG_DIR="$HERE/demo/.logs"
mkdir -p "$LOG_DIR"

say() { printf "\n\033[1;36m== %s ==\033[0m\n" "$*"; }
cleanup() {
  say "stopping demo processes"
  [[ -n "${SVC_PID:-}" ]] && kill "$SVC_PID" 2>/dev/null || true
  [[ -n "${PLT_PID:-}" ]] && kill "$PLT_PID" 2>/dev/null || true
  lsof -ti:$PORT_SVC | xargs kill -9 2>/dev/null || true
  lsof -ti:$PORT_HTTP | xargs kill -9 2>/dev/null || true
  lsof -ti:9090 | xargs kill -9 2>/dev/null || true
}
trap cleanup EXIT

# --- 0. Postgres -----------------------------------------------------------
say "ensuring Postgres is up"
docker compose -f "$PLATFORM/deploy/docker-compose.yml" up -d >/dev/null
for i in $(seq 1 30); do
  [[ "$(docker inspect -f '{{.State.Health.Status}}' sc-postgres 2>/dev/null)" == "healthy" ]] && break
  sleep 1
done

# --- 1. service keys -------------------------------------------------------
say "generating service keys (if missing)"
[[ -f "$HERE/keys/service.public.pem" ]] || (cd "$HERE" && npm run keygen >/dev/null)
SVC_PUB="$(cat "$HERE/keys/service.public.pem")"

# --- 2. device key for the platform ---------------------------------------
say "generating demo device key"
DEV_PUB="$(cd "$HERE" && npx tsx demo/device.ts pubkey)"

# --- 3. start the platform (HTTP executor) --------------------------------
say "starting platform on :$PORT_HTTP (EXECUTOR_MODE=http)"
( cd "$PLATFORM" && AUTH_MODE=jwt AUTH_JWT_SECRET="$JWT_SECRET" \
    DEVICE_KEY_PEM="$DEV_PUB" EXECUTOR_MODE=http \
    go run ./cmd/server > "$LOG_DIR/platform.log" 2>&1 ) &
PLT_PID=$!
for i in $(seq 1 30); do curl -sf "http://localhost:$PORT_HTTP/v1/admin/services" -o /dev/null -H "Authorization: Bearer x" 2>/dev/null && break; sleep 1; done
sleep 2

# --- 4. register the service ----------------------------------------------
say "registering the service"
TOKEN="$(cd "$HERE" && AUTH_JWT_SECRET="$JWT_SECRET" npx tsx demo/device.ts jwt u_42 admin)"
BODY="$(SVC_PUB="$SVC_PUB" node -e '
  const pub = process.env.SVC_PUB;
  console.log(JSON.stringify({
    name: "Random Image Service", status: "SERVICE_STATUS_ACTIVE",
    executeUrl: "http://localhost:4000/execute", statusUrl: "http://localhost:4000/status",
    publicKeys: [{ kid: "example-svc-key-1", pem: pub }],
    receivingWallets: [{ currencyId: "1", walletId: "wlt_recv_img" }],
    fee: { percent: "10" },
  }));
')"
SVC_ID="$(curl -s -X POST "http://localhost:$PORT_HTTP/v1/admin/services" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY" \
  | node -e 'process.stdin.once("data",d=>console.log(JSON.parse(d).serviceId))')"
echo "serviceId = $SVC_ID"

# --- 5. start the example service -----------------------------------------
say "starting example-service on :$PORT_SVC"
( cd "$HERE" && SERVICE_ID="$SVC_ID" PORT=$PORT_SVC PLATFORM_BASE_URL="http://localhost:$PORT_HTTP" \
    npm run start > "$LOG_DIR/service.log" 2>&1 ) &
SVC_PID=$!
for i in $(seq 1 20); do curl -sf "http://localhost:$PORT_SVC/healthz" -o /dev/null && break; sleep 1; done

# --- 6. run a payment ------------------------------------------------------
say "buying a random image (product: photo)"
QUOTE="$(curl -s -X POST "http://localhost:$PORT_SVC/quote" -H 'Content-Type: application/json' -d '{"userId":"u_42","productId":"photo"}')"
PAYREQ="$(cd "$HERE" && echo "$QUOTE" | npx tsx demo/device.ts pay "$SVC_ID")"
RESP="$(curl -s -X POST "http://localhost:$PORT_HTTP/v1/services/pay" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$PAYREQ")"
echo "$RESP" | node -e 'process.stdin.once("data",d=>{const o=JSON.parse(d);console.log("  state:",o.state,"externalRef:",o.externalRef,"fee:",o.fee,"net:",o.net)})'
ORD="$(echo "$RESP" | node -e 'process.stdin.once("data",d=>console.log(JSON.parse(d).orderId))')"

# --- 7. show the image -----------------------------------------------------
IMG="http://localhost:$PORT_SVC/orders/$ORD/image"
say "delivered image"
echo "  order:  $ORD"
echo "  image:  $IMG  (302 -> the real public image)"
command -v open >/dev/null && open "$IMG" || echo "  open this URL in your browser ^"

say "demo is running — Ctrl+C to stop (platform :$PORT_HTTP, service :$PORT_SVC)"
echo "  service catalog: http://localhost:$PORT_SVC/healthz"
echo "  logs: $LOG_DIR/{platform,service}.log"
# Keep processes alive until the user interrupts.
wait
