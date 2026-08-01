import { createHash, randomBytes } from "node:crypto";

// API keys are stored as a SHA-256 hash (a DB leak reveals no usable tokens);
// signing secrets are stored plaintext because we sign every delivery with them.
export function generateApiKey(): string {
  return `rly_${randomBytes(24).toString("base64url")}`;
}

export function generateSigningSecret(): string {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
