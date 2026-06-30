import { createHash, sign as edSign, KeyObject } from "node:crypto";
import { encodeStruct, type FieldSpec } from "./canonical.js";

// Quote mirrors the platform's saga.Quote (Go field order matters).
export interface Quote {
  version: number;
  serviceId: string;
  userId: string;
  amount: string;
  currencyId: number;
  acceptedCurrencyIds: number[];
  description: string;
  metadata?: Record<string, string>;
  nonce: string;
  exp: number;
  kid: string;
  sig: string;
}

// Callback mirrors the platform's saga.Callback.
export interface Callback {
  orderId: string;
  status: "SUCCESS" | "FAILED";
  externalRef: string;
  kid: string;
  sig: string;
}

// canonicalQuoteFields lists quote fields in Go declaration order. `sig` is
// emitted as "" (the platform signs over the blanked-sig form); `metadata` is
// omitempty.
function canonicalQuoteFields(q: Quote): FieldSpec[] {
  return [
    { key: "version", value: q.version },
    { key: "serviceId", value: q.serviceId },
    { key: "userId", value: q.userId },
    { key: "amount", value: q.amount },
    { key: "currencyId", value: q.currencyId },
    { key: "acceptedCurrencyIds", value: q.acceptedCurrencyIds },
    { key: "description", value: q.description },
    { key: "metadata", value: q.metadata ?? null, omitempty: true },
    { key: "nonce", value: q.nonce },
    { key: "exp", value: q.exp },
    { key: "kid", value: q.kid },
    { key: "sig", value: "" },
  ];
}

function canonicalCallbackFields(c: Callback): FieldSpec[] {
  return [
    { key: "orderId", value: c.orderId },
    { key: "status", value: c.status },
    { key: "externalRef", value: c.externalRef },
    { key: "kid", value: c.kid },
    { key: "sig", value: "" },
  ];
}

export function canonicalQuoteBytes(q: Quote): Buffer {
  return Buffer.from(encodeStruct(canonicalQuoteFields(q)), "utf8");
}

export function canonicalCallbackBytes(c: Callback): Buffer {
  return Buffer.from(encodeStruct(canonicalCallbackFields(c)), "utf8");
}

// quoteHash returns the hex sha256 of the canonical quote bytes — the value the
// wallet shell binds into the device-signed consent.
export function quoteHash(q: Quote): string {
  return createHash("sha256").update(canonicalQuoteBytes(q)).digest("hex");
}

// signQuote signs the canonical quote with the service Ed25519 private key and
// returns the quote with `sig` (base64) and `kid` populated. The caller's `kid`
// field (if any) is overridden by the explicit argument.
export function signQuote(q: Omit<Quote, "sig" | "kid">, privateKey: KeyObject, kid: string): Quote {
  const withKid: Quote = { ...q, kid, sig: "" };
  const sig = edSign(null, canonicalQuoteBytes(withKid), privateKey);
  return { ...withKid, sig: sig.toString("base64") };
}

// signCallback signs the canonical callback with the service private key.
export function signCallback(c: Omit<Callback, "sig" | "kid">, privateKey: KeyObject, kid: string): Callback {
  const withKid: Callback = { ...c, kid, sig: "" };
  const sig = edSign(null, canonicalCallbackBytes(withKid), privateKey);
  return { ...withKid, sig: sig.toString("base64") };
}
