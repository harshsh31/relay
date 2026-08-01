import {
  computeSignature,
  verifySignature,
  buildSignatureHeaders,
  SIGNATURE_VERSION,
} from "./signer";

describe("signer", () => {
  const secret = "whsec_test_secret";
  const body = JSON.stringify({ hello: "world" });
  const ts = 1_700_000_000;

  it("is deterministic for the same inputs", () => {
    expect(computeSignature(secret, ts, body)).toBe(
      computeSignature(secret, ts, body),
    );
  });

  it("prefixes the version", () => {
    expect(computeSignature(secret, ts, body)).toMatch(
      new RegExp(`^${SIGNATURE_VERSION}=[0-9a-f]{64}$`),
    );
  });

  it("changes when body, timestamp, or secret change", () => {
    const base = computeSignature(secret, ts, body);
    expect(computeSignature(secret, ts, body + " ")).not.toBe(base);
    expect(computeSignature(secret, ts + 1, body)).not.toBe(base);
    expect(computeSignature("other", ts, body)).not.toBe(base);
  });

  it("round-trips: built headers verify successfully", () => {
    const headers = buildSignatureHeaders(secret, body, ts);
    const res = verifySignature({
      secret,
      rawBody: body,
      timestampHeader: headers["Relay-Timestamp"],
      signatureHeader: headers["Relay-Signature"],
      toleranceSeconds: 300,
      nowSeconds: ts + 10,
    });
    expect(res.valid).toBe(true);
  });

  it("rejects a tampered body", () => {
    const headers = buildSignatureHeaders(secret, body, ts);
    const res = verifySignature({
      secret,
      rawBody: body + "tampered",
      timestampHeader: headers["Relay-Timestamp"],
      signatureHeader: headers["Relay-Signature"],
      toleranceSeconds: 300,
      nowSeconds: ts,
    });
    expect(res.valid).toBe(false);
    expect(res.reason).toBe("signature_mismatch");
  });

  it("rejects a replayed delivery outside the tolerance window (edge case 8)", () => {
    const headers = buildSignatureHeaders(secret, body, ts);
    const res = verifySignature({
      secret,
      rawBody: body,
      timestampHeader: headers["Relay-Timestamp"],
      signatureHeader: headers["Relay-Signature"],
      toleranceSeconds: 300,
      nowSeconds: ts + 301,
    });
    expect(res.valid).toBe(false);
    expect(res.reason).toBe("timestamp_out_of_tolerance");
  });

  it("rejects a non-numeric timestamp", () => {
    const res = verifySignature({
      secret,
      rawBody: body,
      timestampHeader: "not-a-number",
      signatureHeader: computeSignature(secret, ts, body),
      toleranceSeconds: 300,
      nowSeconds: ts,
    });
    expect(res.valid).toBe(false);
    expect(res.reason).toBe("invalid_timestamp");
  });
});
