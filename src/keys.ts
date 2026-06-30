import {
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  KeyObject,
} from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const PRIV_PATH = process.env.PRIVATE_KEY_PATH ?? "keys/service.private.pem";
const PUB_PATH = process.env.PUBLIC_KEY_PATH ?? "keys/service.public.pem";

export interface ServiceKeys {
  privateKey: KeyObject;
  publicKeyPEM: string;
  kid: string;
}

// generateAndSave creates an Ed25519 key pair and writes PKCS#8 private + PKIX
// public PEM files (the public PEM format the platform registry expects).
export function generateAndSave(): { privateKeyPEM: string; publicKeyPEM: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privateKeyPEM = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const publicKeyPEM = publicKey.export({ type: "spki", format: "pem" }) as string;

  mkdirSync(dirname(PRIV_PATH), { recursive: true });
  writeFileSync(PRIV_PATH, privateKeyPEM, { mode: 0o600 });
  writeFileSync(PUB_PATH, publicKeyPEM);
  return { privateKeyPEM, publicKeyPEM };
}

// loadKeys reads the service keys from disk (or from env), generating them on
// first run if missing. The kid is configurable; it must match the kid
// registered with the public key in the platform.
export function loadKeys(): ServiceKeys {
  const kid = process.env.SERVICE_KID ?? "example-svc-key-1";

  // Prefer an inline private key from env (e.g. a secret manager).
  const inline = process.env.PRIVATE_KEY_PEM;
  if (inline) {
    const privateKey = createPrivateKey(inline);
    const publicKeyPEM = publicFromPrivate(privateKey);
    return { privateKey, publicKeyPEM, kid };
  }

  if (!existsSync(PRIV_PATH)) {
    generateAndSave();
  }
  const privateKey = createPrivateKey(readFileSync(PRIV_PATH, "utf8"));
  const publicKeyPEM = existsSync(PUB_PATH)
    ? readFileSync(PUB_PATH, "utf8")
    : publicFromPrivate(privateKey);
  return { privateKey, publicKeyPEM, kid };
}

function publicFromPrivate(privateKey: KeyObject): string {
  return createPublicKey(privateKey).export({ type: "spki", format: "pem" }) as string;
}
