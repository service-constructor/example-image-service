// Reference Service Constructor service: "buy a random image".
//
// It demonstrates the service side of the platform contract (white paper §13):
//   POST /quote    -> issue a signed quote (the wallet shell drives /pay)
//   POST /execute  -> deliver the service (resolve a random image URL)
//   GET  /status/:orderId -> canonical status for the reconciler
//
// For PENDING (async) demo orders it later POSTs a signed callback to the
// platform. Quote and callback are signed with the service Ed25519 key; the
// platform verifies them against the public key registered under `kid`.
import express, { type Request, type Response } from "express";
import { randomUUID } from "node:crypto";

import { loadConfig } from "./config.js";
import { loadKeys } from "./keys.js";
import { loadEncKeys, decryptUserId } from "./enckeys.js";
import { signQuote, signCallback, type Quote } from "./quote.js";
import { CATALOG, productById, pickRandomProduct, type Product } from "./catalog.js";
import { getDelivery, putDelivery, markPending, bumpAttempts, deliveriesForUser } from "./store.js";
import { SCENARIOS, resolveScenario, DEFAULT_SCENARIO } from "./scenarios.js";

const cfg = loadConfig();
const keys = loadKeys();
// X25519 keypair for the encrypted user-context flow; generated on first run.
const encKeys = await loadEncKeys();
const app = express();
app.use(express.json());

// --- POST /quote -----------------------------------------------------------
// The service web app calls this to obtain a signed quote, which it then hands
// to the wallet via the bridge. In production userId comes from the verified
// platform session token; here it is supplied directly for the demo.
app.post("/quote", (req: Request, res: Response) => {
  if (!cfg.serviceId) {
    return res.status(500).json({ error: "SERVICE_ID not configured" });
  }
  const userId = String(req.body?.userId ?? "").trim();
  if (!userId) return res.status(400).json({ error: "userId is required" });

  const product: Product | undefined = req.body?.productId
    ? productById(String(req.body.productId))
    : pickRandomProduct();
  if (!product) return res.status(400).json({ error: "unknown productId" });

  // The mini-app picks a saga demo scenario; it rides in the quote metadata and
  // the platform echoes it back to /execute so we can drive every saga path.
  const scenario = resolveScenario(req.body?.scenario);

  const base: Omit<Quote, "sig" | "kid"> = {
    version: 1,
    serviceId: cfg.serviceId,
    userId,
    amount: product.price,
    currencyId: product.currencyId,
    acceptedCurrencyIds: cfg.acceptedCurrencyIds,
    description: `${product.title} · ${scenario.title}`,
    metadata: { productId: product.id, scenario: scenario.id },
    nonce: randomUUID(),
    exp: Math.floor(Date.now() / 1000) + cfg.quoteTtlSeconds,
  };
  const quote = signQuote(base, keys.privateKey, keys.kid);
  res.json({ quote });
});

// --- POST /execute ---------------------------------------------------------
// Called by the platform orchestrator to deliver the service. Idempotent by
// orderId: a repeated call returns the same result and never re-delivers.
app.post("/execute", async (req: Request, res: Response) => {
  const orderId = String(req.body?.orderId ?? "").trim();
  if (!orderId) return res.status(400).json({ status: "FAILED", reason: "missing orderId" });

  // Idempotency: an already-resolved order returns its verdict without re-doing
  // work. PENDING is re-reported so the platform keeps waiting for the webhook.
  const prior = getDelivery(orderId);
  if (prior && prior.status === "DONE") {
    return res.json({ status: "SUCCESS", externalRef: prior.externalRef });
  }
  if (prior && prior.status === "PENDING") {
    return res.json({ status: "PENDING", externalRef: prior.externalRef });
  }

  const userId = req.body?.userId as string | undefined;
  const meta = (req.body?.metadata ?? {}) as Record<string, string>;
  const productId = meta.productId;
  const product = (productId && productById(productId)) || pickRandomProduct();
  const scenario = resolveScenario(meta.scenario);
  const externalRef = "img_" + randomUUID();

  switch (scenario.kind) {
    case "sync": {
      if (scenario.verdict === "FAILED") {
        putDelivery({ orderId, status: "NOT_DONE", userId, productId: product.id, externalRef, scenario: scenario.id, createdAt: Date.now() });
        return res.json({ status: "FAILED", reason: "scenario: sync failure" });
      }
      deliverNow(orderId, product, userId, externalRef, scenario.id);
      return res.json({ status: "SUCCESS", externalRef });
    }

    case "retry": {
      // Fail the first failAttempts calls with 503 so the platform's HTTP
      // executor retries with backoff. retry-exhausted (Infinity) never succeeds
      // and the executor eventually gives up -> platform compensates (refund).
      const attempt = bumpAttempts(orderId, scenario.id);
      const failUntil = scenario.failAttempts ?? 0;
      if (attempt <= failUntil) {
        return res.status(503).json({ status: "FAILED", reason: `scenario: retry (attempt ${attempt})` });
      }
      deliverNow(orderId, product, userId, externalRef, scenario.id);
      return res.json({ status: "SUCCESS", externalRef });
    }

    case "async-callback": {
      // Park PENDING, then finalize via a signed webhook (success or fail).
      markPending(orderId, externalRef, userId, product.id, scenario.id);
      scheduleCallback(orderId, product, externalRef, userId, scenario.verdict);
      return res.json({ status: "PENDING", externalRef });
    }

    case "async-reconcile": {
      // Park PENDING and send NO webhook. The order resolves only when the
      // reconciler queries /status, which reports scenario.reconcileStatus.
      markPending(orderId, externalRef, userId, product.id, scenario.id);
      return res.json({ status: "PENDING", externalRef });
    }
  }
});

// deliverNow records a successful delivery with a concrete image URL.
function deliverNow(orderId: string, product: Product, userId: string | undefined, externalRef: string, scenario: string): void {
  putDelivery({
    orderId,
    status: "DONE",
    userId,
    productId: product.id,
    imageUrl: product.source(),
    externalRef,
    scenario,
    createdAt: Date.now(),
  });
}

// --- GET /scenarios --------------------------------------------------------
// The mini-app fetches the scenario catalog to render its picker.
app.get("/scenarios", (_req, res) => {
  res.json({
    scenarios: Object.values(SCENARIOS).map((s) => ({ id: s.id, title: s.title })),
    default: DEFAULT_SCENARIO,
  });
});

// --- GET /orders?userId=... ------------------------------------------------
// A user's delivered purchases, for the mini-app gallery. Each entry includes a
// stable image URL the mini-app can render.
app.get("/orders", (req: Request, res: Response) => {
  const userId = String(req.query.userId ?? "").trim();
  if (!userId) return res.status(400).json({ error: "userId is required" });
  const items = deliveriesForUser(userId).map((d) => ({
    orderId: d.orderId,
    productId: d.productId,
    imageUrl: d.imageUrl,
    externalRef: d.externalRef,
    createdAt: d.createdAt,
  }));
  res.json({ orders: items });
});

// --- GET /status/:orderId --------------------------------------------------
// The reconciler queries this before any compensation. Returns the canonical
// status the platform maps onto DONE / NOT_DONE / UNKNOWN.
app.get("/status/:orderId", (req: Request, res: Response) => {
  const d = getDelivery(req.params.orderId);
  if (!d) return res.json({ status: "NOT_DONE" });

  // For async-reconcile scenarios the order sits PENDING with no webhook; the
  // reconciler drives the outcome purely from what /status reports here.
  if (d.status === "PENDING" && d.scenario) {
    const scenario = resolveScenario(d.scenario);
    if (scenario.kind === "async-reconcile" && scenario.reconcileStatus) {
      // A DONE reconcile also delivers the image so the gallery shows it.
      if (scenario.reconcileStatus === "DONE" && !d.imageUrl) {
        const product = (d.productId && productById(d.productId)) || pickRandomProduct();
        deliverNow(d.orderId, product, d.userId, d.externalRef ?? "img_reconciled", d.scenario);
      }
      return res.json({ status: scenario.reconcileStatus, externalRef: d.externalRef });
    }
  }
  res.json({ status: d.status, externalRef: d.externalRef, imageUrl: d.imageUrl });
});

// --- GET /orders/:orderId/image -------------------------------------------
// Lets a human see the delivered image (the "service" result).
app.get("/orders/:orderId/image", (req: Request, res: Response) => {
  const d = getDelivery(req.params.orderId);
  if (!d || d.status !== "DONE" || !d.imageUrl) {
    return res.status(404).json({ error: "not delivered" });
  }
  res.redirect(d.imageUrl);
});

app.get("/healthz", (_req, res) =>
  res.json({ ok: true, products: CATALOG.map((p) => p.id), encryptionPublicKey: encKeys.publicKeyB64 }),
);

// --- POST /decrypt-user ----------------------------------------------------
// The mini-app's frontend receives an encrypted user id from the wallet shell
// (sealed to THIS service's public key) and posts it here. Only the service can
// decrypt it, so the returned userId is trustworthy — it cannot be forged or
// read by anyone between the shell and this backend.
app.post("/decrypt-user", async (req: Request, res: Response) => {
  const enc = req.body?.encUserId as string | undefined;
  if (!enc) return res.status(400).json({ error: "encUserId is required" });
  try {
    const userId = await decryptUserId(encKeys, enc);
    res.json({ userId });
  } catch {
    // A forged/tampered ciphertext (or one sealed to another key) fails to open.
    res.status(400).json({ error: "invalid encrypted user id" });
  }
});

// scheduleCallback simulates async provisioning: after a short delay it resolves
// the order (delivering the image on success) and posts a SIGNED callback to the
// platform with the scenario's verdict (SUCCESS or FAILED).
function scheduleCallback(
  orderId: string,
  product: Product,
  externalRef: string,
  userId: string | undefined,
  verdict: "SUCCESS" | "FAILED",
): void {
  setTimeout(async () => {
    if (verdict === "SUCCESS") {
      deliverNow(orderId, product, userId, externalRef, "async-success");
    } else {
      putDelivery({ orderId, status: "NOT_DONE", userId, productId: product.id, externalRef, scenario: "async-fail", createdAt: Date.now() });
    }

    const callback = signCallback(
      { orderId, status: verdict, externalRef },
      keys.privateKey,
      keys.kid,
    );
    try {
      const r = await fetch(`${cfg.platformBaseUrl}/v1/services/callback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(callback),
      });
      console.log(`[callback] order=${orderId} verdict=${verdict} platform responded ${r.status}`);
    } catch (err) {
      console.error(`[callback] order=${orderId} failed:`, err);
    }
  }, Number(process.env.ASYNC_DELAY_MS ?? 1500));
}

app.listen(cfg.port, () => {
  console.log(`example-service on :${cfg.port}`);
  console.log(`  serviceId: ${cfg.serviceId || "(SERVICE_ID not set)"}`);
  console.log(`  kid:       ${keys.kid}`);
  console.log(`  platform:  ${cfg.platformBaseUrl}`);
});
