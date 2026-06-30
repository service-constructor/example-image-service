// Demo wallet-device tooling. In a real wallet the device key lives in secure
// hardware and the platform is configured with its public key; here we generate
// a stable demo device key on disk so the platform (DEVICE_KEY_PEM) and this
// script agree.
//
// Subcommands:
//   device.ts pubkey                 -> print the demo device PUBLIC key PEM
//   device.ts jwt <sub> [roles]      -> print an HS256 JWT (secret: AUTH_JWT_SECRET or "devsecret")
//   device.ts pay <serviceId>        -> read a service quote JSON on stdin, print a /pay request body
import {
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  sign as edSign,
  createHmac,
  createHash,
  KeyObject,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const DEVICE_PRIV = "demo/keys/device.private.pem";
const DEVICE_KID = "demo-device-1";

function loadDeviceKey(): KeyObject {
  if (!existsSync(DEVICE_PRIV)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    mkdirSync(dirname(DEVICE_PRIV), { recursive: true });
    writeFileSync(DEVICE_PRIV, privateKey.export({ type: "pkcs8", format: "pem" }) as string, {
      mode: 0o600,
    });
  }
  return createPrivateKey(readFileSync(DEVICE_PRIV, "utf8"));
}

function b64url(b: Buffer): string {
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// canonical JSON for the consent, matching the platform (Go encoding/json:
// field order, "sig":"", HTML escaping). Reuse the service's canonical encoder.
import { encodeStruct } from "../src/canonical.js";

function consentCanonical(c: {
  quoteHash: string;
  walletId: string;
  nonce: string;
  ts: number;
  deviceKid: string;
}): Buffer {
  return Buffer.from(
    encodeStruct([
      { key: "quoteHash", value: c.quoteHash },
      { key: "walletId", value: c.walletId },
      { key: "nonce", value: c.nonce },
      { key: "ts", value: c.ts },
      { key: "deviceKid", value: c.deviceKid },
      { key: "sig", value: "" },
    ]),
    "utf8",
  );
}

// quoteCanonical mirrors src/quote.ts canonicalQuoteBytes so we can recompute
// the hash the consent binds to.
function quoteCanonical(q: Record<string, unknown>): Buffer {
  return Buffer.from(
    encodeStruct([
      { key: "version", value: q.version as number },
      { key: "serviceId", value: q.serviceId as string },
      { key: "userId", value: q.userId as string },
      { key: "amount", value: q.amount as string },
      { key: "currencyId", value: q.currencyId as number },
      { key: "acceptedCurrencyIds", value: q.acceptedCurrencyIds as number[] },
      { key: "description", value: q.description as string },
      { key: "metadata", value: (q.metadata as Record<string, string>) ?? null, omitempty: true },
      { key: "nonce", value: q.nonce as string },
      { key: "exp", value: q.exp as number },
      { key: "kid", value: q.kid as string },
      { key: "sig", value: "" },
    ]),
    "utf8",
  );
}

const cmd = process.argv[2];

if (cmd === "pubkey") {
  const pub = createPublicKey(loadDeviceKey()).export({ type: "spki", format: "pem" }) as string;
  process.stdout.write(pub);
} else if (cmd === "jwt") {
  const sub = process.argv[3] ?? "u_42";
  const roles = (process.argv[4] ?? "admin").split(",");
  const secret = process.env.AUTH_JWT_SECRET ?? "devsecret";
  const header = b64url(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(Buffer.from(JSON.stringify({ sub, roles })));
  const sig = b64url(createHmac("sha256", secret).update(`${header}.${payload}`).digest());
  process.stdout.write(`${header}.${payload}.${sig}`);
} else if (cmd === "pay") {
  const walletId = process.env.WALLET_ID ?? "wlt_user_usdt";
  const currencyId = Number(process.env.WALLET_CURRENCY_ID ?? 1);
  const input = JSON.parse(readFileSync(0, "utf8")); // { quote: {...} }
  const quote = input.quote;
  const hash = createHash("sha256").update(quoteCanonical(quote)).digest("hex");

  const consent = {
    quoteHash: hash,
    walletId,
    nonce: "demo-consent-" + Date.now(),
    ts: Math.floor(Date.now() / 1000),
    deviceKid: DEVICE_KID,
    sig: "",
  };
  consent.sig = edSign(null, consentCanonical(consent), loadDeviceKey()).toString("base64");

  const payReq = {
    quote,
    consent,
    selectedWalletId: walletId,
    selectedWalletCurrencyId: String(currencyId),
  };
  process.stdout.write(JSON.stringify(payReq));
} else {
  process.stderr.write("usage: device.ts <pubkey|jwt|pay> ...\n");
  process.exit(1);
}
