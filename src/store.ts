// In-memory record of what this service has delivered, keyed by the platform's
// orderId. Used for execute idempotency (never deliver twice) and to answer the
// platform's /status reconciliation query (query-before-compensate).

export type DeliveryStatus = "DONE" | "NOT_DONE" | "PENDING";

export interface Delivery {
  orderId: string;
  status: DeliveryStatus;
  // userId who bought it (from the execute payload), so we can list a user's
  // purchases for the mini-app gallery.
  userId?: string;
  productId?: string;
  imageUrl?: string;
  externalRef?: string;
  createdAt: number;
}

const deliveries = new Map<string, Delivery>();

export function getDelivery(orderId: string): Delivery | undefined {
  return deliveries.get(orderId);
}

export function putDelivery(d: Delivery): void {
  deliveries.set(d.orderId, d);
}

// markPending records an order as awaiting async finalization.
export function markPending(orderId: string, externalRef: string, userId?: string, productId?: string): Delivery {
  const d: Delivery = {
    orderId,
    status: "PENDING",
    externalRef,
    userId,
    productId,
    createdAt: Date.now(),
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
