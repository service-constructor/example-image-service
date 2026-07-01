// X25519 encryption keys for the encrypted user-context flow. The shell
// (personal cabinet) sealed-box encrypts the user id to this service's PUBLIC
// key; only this service, holding the PRIVATE key, can decrypt it. This is
// separate from the Ed25519 signing keys in keys.ts (signing != encryption).
import sodium from "libsodium-wrappers";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const PRIV_PATH = process.env.ENC_PRIVATE_KEY_PATH ?? "keys/enc.private.key";
const PUB_PATH = process.env.ENC_PUBLIC_KEY_PATH ?? "keys/enc.public.key";

export interface EncKeys {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  // publicKeyB64 is the base64 (original variant) the platform registry stores.
  publicKeyB64: string;
}

// loadEncKeys reads the X25519 keypair from disk (base64), generating it on
// first run. Both files hold base64-encoded raw 32-byte keys.
export async function loadEncKeys(): Promise<EncKeys> {
  await sodium.ready;

  const inlinePriv = process.env.ENC_PRIVATE_KEY_B64;
  if (inlinePriv) {
    const privateKey = sodium.from_base64(inlinePriv, sodium.base64_variants.ORIGINAL);
    const publicKey = sodium.crypto_scalarmult_base(privateKey);
    return { publicKey, privateKey, publicKeyB64: b64(publicKey) };
  }

  if (!existsSync(PRIV_PATH)) {
    const kp = sodium.crypto_box_keypair();
    mkdirSync(dirname(PRIV_PATH), { recursive: true });
    writeFileSync(PRIV_PATH, b64(kp.privateKey), { mode: 0o600 });
    writeFileSync(PUB_PATH, b64(kp.publicKey));
  }
  const privateKey = sodium.from_base64(readFileSync(PRIV_PATH, "utf8").trim(), sodium.base64_variants.ORIGINAL);
  const publicKey = existsSync(PUB_PATH)
    ? sodium.from_base64(readFileSync(PUB_PATH, "utf8").trim(), sodium.base64_variants.ORIGINAL)
    : sodium.crypto_scalarmult_base(privateKey);
  return { publicKey, privateKey, publicKeyB64: b64(publicKey) };
}

// decryptUserId opens a sealed box produced by the shell against this service's
// public key, returning the plaintext user id. Throws if the ciphertext is
// forged or was sealed to a different key.
export async function decryptUserId(keys: EncKeys, encUserIdB64: string): Promise<string> {
  await sodium.ready;
  const sealed = sodium.from_base64(encUserIdB64, sodium.base64_variants.ORIGINAL);
  const opened = sodium.crypto_box_seal_open(sealed, keys.publicKey, keys.privateKey);
  return sodium.to_string(opened);
}

function b64(b: Uint8Array): string {
  return sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
}
