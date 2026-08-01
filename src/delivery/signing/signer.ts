import { createHmac, timingSafeEqual } from "node:crypto";

// Relay signature scheme (v1). We sign `${timestamp}.${body}` with the
// endpoint's secret; the receiver checks the timestamp window (replay defence)
// then does a constant-time HMAC compare. Full spec in DECISIONS.md.

export const SIGNATURE_VERSION = "v1";

export interface SignatureHeaders {
  "Relay-Timestamp": string;
  "Relay-Signature": string;
}

export function computeSignature(
  secret: string,
  timestamp: number,
  rawBody: string,
): string {
  const signedPayload = `${timestamp}.${rawBody}`;
  const digest = createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");
  return `${SIGNATURE_VERSION}=${digest}`;
}

export function buildSignatureHeaders(
  secret: string,
  rawBody: string,
  timestampSeconds: number,
): SignatureHeaders {
  return {
    "Relay-Timestamp": String(timestampSeconds),
    "Relay-Signature": computeSignature(secret, timestampSeconds, rawBody),
  };
}

// Reference verifier — used by the mock receiver and copyable by customers.
export function verifySignature(params: {
  secret: string;
  rawBody: string;
  timestampHeader: string;
  signatureHeader: string;
  toleranceSeconds: number;
  nowSeconds?: number;
}): { valid: boolean; reason?: string } {
  const {
    secret,
    rawBody,
    timestampHeader,
    signatureHeader,
    toleranceSeconds,
  } = params;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);

  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts)) {
    return { valid: false, reason: "invalid_timestamp" };
  }
  if (Math.abs(now - ts) > toleranceSeconds) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }

  const expected = computeSignature(secret, ts, rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) {
    return { valid: false, reason: "signature_mismatch" };
  }
  if (!timingSafeEqual(a, b)) {
    return { valid: false, reason: "signature_mismatch" };
  }
  return { valid: true };
}
