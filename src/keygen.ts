// CLI: generate a service key pair and print the public PEM + kid to register
// with the platform. Run with `npm run keygen`.
import { generateAndSave } from "./keys.js";

const { publicKeyPEM } = generateAndSave();
const kid = process.env.SERVICE_KID ?? "example-svc-key-1";

console.log("Service key pair generated (keys/service.{private,public}.pem).");
console.log("\nRegister this public key with the platform (kid + pem):\n");
console.log(JSON.stringify({ kid, pem: publicKeyPEM }, null, 2));
