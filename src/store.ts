// In-memory record of what this service has delivered, keyed by the platform's
// orderId. Used for execute idempotency (never deliver twice) and to answer the
// platform's /status reconciliation query (query-before-compensate).

// DONE / NOT_DONE / PENDING are the canonical statuses the reconciler maps.
// UNKNOWN lets a scenario keep an order genuinely undecided (reconciler no-op).
export type DeliveryStatus = "DONE" | "NOT_DONE" | "PENDING" | "UNKNOWN";

export interface Delivery {
  orderId: string;
  status: DeliveryStatus;
  // userId who bought it (from the execute payload), so we can list a user's
  // purchases for the mini-app gallery.
  userId?: string;
  productId?: string;
  imageUrl?: string;
  externalRef?: string;
  // scenario carried from the quote metadata, so /status and the async callback
  // know how this order is meant to resolve.
  scenario?: string;
  // attempts counts how many times /execute has been called for this order —
  // used by the retry scenarios to fail the first N attempts then succeed.
  attempts?: number;
  createdAt: number;
}

const deliveries = new Map<string, Delivery>();

export function getDelivery(orderId: string): Delivery | undefined {
  return deliveries.get(orderId);
}

export function putDelivery(d: Delivery): void {
  deliveries.set(d.orderId, d);
}

// bumpAttempts increments (and returns) the execute attempt counter for an
// order, creating a placeholder record if this is the first attempt.
export function bumpAttempts(orderId: string, scenario?: string): number {
  const existing = deliveries.get(orderId);
  const attempts = (existing?.attempts ?? 0) + 1;
  deliveries.set(orderId, {
    orderId,
    status: existing?.status ?? "NOT_DONE",
    userId: existing?.userId,
    productId: existing?.productId,
    imageUrl: existing?.imageUrl,
    externalRef: existing?.externalRef,
    scenario: scenario ?? existing?.scenario,
    attempts,
    createdAt: existing?.createdAt ?? Date.now(),
  });
  return attempts;
}

// markPending records an order as awaiting async finalization.
export function markPending(
  orderId: string,
  externalRef: string,
  userId?: string,
  productId?: string,
  scenario?: string,
): Delivery {
  const existing = deliveries.get(orderId);
  const d: Delivery = {
    orderId,
    status: "PENDING",
    externalRef,
    userId,
    productId,
    scenario,
    attempts: existing?.attempts,
    createdAt: existing?.createdAt ?? Date.now(),
  };
  deliveries.set(orderId, d);
  return d;
}

// deliveriesForUser returns the DONE deliveries for a user, newest first.
export function deliveriesForUser(userId: string): Delivery[] {
  return [...deliveries.values()]
    .filter((d) => d.userId === userId && d.status === "DONE")
    .sort((a, b) => b.createdAt - a.createdAt);
}
