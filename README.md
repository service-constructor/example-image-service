# Service Constructor — Example Service

A **reference service** for the [Service Constructor](../constructor) platform,
written in Node.js + TypeScript. It implements the service side of the platform
contract (white paper §13) and sells a toy "service": **a random image** from a
free public API (cataas.com / picsum.photos).

It exists to show third-party integrators exactly what a service must do:

1. **Sign quotes** with its own Ed25519 key (the platform verifies them against
   the public key it has registered, by `kid`).
2. Implement **`/execute`** — deliver the service, idempotently by `orderId`.
3. Implement **`/status`** — answer the platform reconciler's
   query-before-compensate.
4. For async work, send a **signed callback** to the platform to finalize a
   `PENDING` order.

The trickiest part — producing a signature the Go platform accepts — is solved
in [`src/canonical.ts`](src/canonical.ts): it reproduces Go's `encoding/json`
byte-for-byte (field order, `"sig":""`, sorted map keys, `<>&` HTML-escaping).
A cross-language test in the platform repo confirms a TS-signed quote verifies
in Go.

## Endpoints

| Method & path                  | Role                                                  |
|--------------------------------|-------------------------------------------------------|
| `POST /quote`                  | Issue a signed quote (`{userId, productId?}`)         |
| `POST /execute`                | Platform calls this to deliver the service            |
| `GET  /status/:orderId`        | Canonical status for the reconciler (DONE/NOT_DONE)   |
| `GET  /orders/:orderId/image`  | Redirect to the delivered image (human view)          |
| `GET  /healthz`                | Liveness + product list                               |

Products: `cat`, `cat-says`, `photo` (see [`src/catalog.ts`](src/catalog.ts)).

## One-command demo

With the platform repo as a sibling (`../constructor`) and Docker running:

```bash
npm install
bash demo/run.sh
```

It starts Postgres, the platform (real HTTP executor) and this service,
registers the service, buys a random image through the saga, prints the order
(`COMPLETED`, with fee/net), and opens the delivered image in your browser.
Press Ctrl+C to stop everything. Logs land in `demo/.logs/`.

The `demo/` folder also has small helpers you can use by hand:
`npx tsx demo/device.ts jwt u_42 admin` (mint a token),
`... pubkey` (the demo device key), `... pay <serviceId>` (turn a service quote
on stdin into a signed `/pay` body).

## Quick start (manual)

```bash
npm install

# 1. Generate the service key pair; prints the public key + kid to register.
npm run keygen

# 2. Register the service on the platform admin API using that {kid, pem},
#    with executeUrl=http://localhost:4000/execute,
#    statusUrl=http://localhost:4000/status, and a receiving wallet.
#    (You get back a serviceId.)

# 3. Run the service.
SERVICE_ID=<serviceId> PLATFORM_BASE_URL=http://localhost:8080 npm run start
```

### Environment

| Var                   | Default                  | Meaning                                  |
|-----------------------|--------------------------|------------------------------------------|
| `PORT`                | `4000`                   | Listen port                              |
| `SERVICE_ID`          | —                        | Platform-assigned service id (required)  |
| `PLATFORM_BASE_URL`   | `http://localhost:8080`  | Platform gateway (for callbacks)         |
| `SERVICE_KID`         | `example-svc-key-1`      | Key id; must match the registered key    |
| `ACCEPTED_CURRENCY_IDS` | `1`                    | Currencies the service accepts           |
| `QUOTE_TTL_SECONDS`   | `120`                    | Signed quote lifetime                    |
| `ASYNC_DEMO`          | `0`                      | If `1`, `/execute` returns PENDING and finalizes via callback |
| `PRIVATE_KEY_PEM`     | —                        | Inline private key (else read from `keys/`) |

## Payment flow

```
service /quote ──signed quote──► wallet ──consent──► platform /v1/services/pay
                                                          │
                                          freeze → execute(this service) → capture
```

The service signs the quote; the user approves it on the wallet's trusted
screen (device-signed consent); the platform verifies both and runs the saga,
calling this service's `/execute` to deliver.

> **Note:** the platform currently ships a *mock* executor for local runs, so it
> may not HTTP-call `/execute` until its real HTTP Executor is enabled. The
> quote-signing integration is fully exercised regardless — the platform
> verifies this service's signature on every `/pay`.

## Security notes

- The **private key never leaves the service** (`keys/service.private.pem`, or
  `PRIVATE_KEY_PEM`). The platform only ever holds the public key.
- `/execute` is **idempotent by `orderId`** — a redelivered call returns the
  same `externalRef` and does not provision twice.
- In production, `userId` on `/quote` must come from the platform-signed session
  token (white paper §6.1), not request input. This demo takes it directly for
  simplicity.
