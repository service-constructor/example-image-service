// In-memory record of what this service has delivered, keyed by the platform's
// orderId. Used for execute idempotency (never deliver twice) and to answer the
// platform's /status reconciliation query (query-before-compensate).

export type DeliveryStatus = "DONE" | "NOT_DONE" | "PENDING";

export interface Delivery {
  orderId: string;
  status: DeliveryStatus;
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
export function markPending(orderId: string, externalRef: string): Delivery {
  const d: Delivery = { orderId, status: "PENDING", externalRef, createdAt: Date.now() };
  deliveries.set(orderId, d);
  return d;
}
