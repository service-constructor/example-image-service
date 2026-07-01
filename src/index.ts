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
import { getDelivery, putDelivery, markPending, deliveriesForUser } from "./store.js";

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

  const base: Omit<Quote, "sig" | "kid"> = {
    version: 1,
    serviceId: cfg.serviceId,
    userId,
    amount: product.price,
    currencyId: product.currencyId,
    acceptedCurrencyIds: cfg.acceptedCurrencyIds,
    description: product.title,
    metadata: { productId: product.id },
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

  // Idempotency: already delivered?
  const prior = getDelivery(orderId);
  if (prior && prior.status === "DONE") {
    return res.json({ status: "SUCCESS", externalRef: prior.externalRef });
  }
  if (prior && prior.status === "PENDING") {
    return res.json({ status: "PENDING", externalRef: prior.externalRef });
  }

  const userId = req.body?.userId as string | undefined;
  const productId = req.body?.metadata?.productId as string | undefined;
  const product = (productId && productById(productId)) || pickRandomProduct();

  // ASYNC_DEMO=1 parks the order and finalizes it later via callback, to
  // exercise the platform's PENDING/webhook path.
  if (process.env.ASYNC_DEMO === "1") {
    const externalRef = "img_" + randomUUID();
    markPending(orderId, externalRef, userId, product.id);
    scheduleCallback(orderId, product, externalRef, userId);
    return res.json({ status: "PENDING", externalRef });
  }

  // Synchronous delivery: resolve a concrete random image URL.
  const imageUrl = product.source();
  const externalRef = "img_" + randomUUID();
  putDelivery({
    orderId,
    status: "DONE",
    userId,
    productId: product.id,
    imageUrl,
    externalRef,
    createdAt: Date.now(),
  });
  res.json({ status: "SUCCESS", externalRef });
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

// scheduleCallback simulates async provisioning: after a short delay it marks
// the order delivered and posts a signed callback to the platform.
function scheduleCallback(orderId: string, product: Product, externalRef: string, userId?: string): void {
  setTimeout(async () => {
    const imageUrl = product.source();
    putDelivery({
      orderId,
      status: "DONE",
      userId,
      productId: product.id,
      imageUrl,
      externalRef,
      createdAt: Date.now(),
    });

    const callback = signCallback(
      { orderId, status: "SUCCESS", externalRef },
      keys.privateKey,
      keys.kid,
    );
    try {
      const r = await fetch(`${cfg.platformBaseUrl}/v1/services/callback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(callback),
      });
      console.log(`[callback] order=${orderId} platform responded ${r.status}`);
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
