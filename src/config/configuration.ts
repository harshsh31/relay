import { hostname } from "node:os";

// Typed config with defaults, so the system runs with an empty .env.
export interface RelayConfig {
  databaseUrl: string;
  apiPort: number;
  worker: {
    id: string;
    batchSize: number;
    pollIntervalMs: number;
    maxConcurrency: number;
    perEndpointConcurrency: number;
    leaseMs: number;
  };
  delivery: {
    timeoutMs: number;
    maxAttempts: number;
    backoffBaseMs: number;
    backoffMaxMs: number;
    autoDisableThreshold: number;
  };
  signature: {
    toleranceSeconds: number;
  };
  ssrf: {
    allowedHosts: string[];
  };
}

const num = (v: string | undefined, fallback: number): number => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const list = (v: string | undefined): string[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export default (): RelayConfig => ({
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://relay:relay@localhost:5432/relay",
  apiPort: num(process.env.API_PORT, 3000),
  worker: {
    id: process.env.WORKER_ID || `${hostname()}:${process.pid}`,
    batchSize: num(process.env.WORKER_BATCH_SIZE, 20),
    pollIntervalMs: num(process.env.WORKER_POLL_INTERVAL_MS, 500),
    maxConcurrency: num(process.env.WORKER_MAX_CONCURRENCY, 50),
    perEndpointConcurrency: num(process.env.WORKER_PER_ENDPOINT_CONCURRENCY, 5),
    leaseMs: num(process.env.DELIVERY_LEASE_MS, 60_000),
  },
  delivery: {
    timeoutMs: num(process.env.DELIVERY_TIMEOUT_MS, 10_000),
    maxAttempts: num(process.env.DELIVERY_MAX_ATTEMPTS, 8),
    backoffBaseMs: num(process.env.DELIVERY_BACKOFF_BASE_MS, 1_000),
    backoffMaxMs: num(process.env.DELIVERY_BACKOFF_MAX_MS, 3_600_000),
    autoDisableThreshold: num(process.env.DELIVERY_AUTO_DISABLE_THRESHOLD, 15),
  },
  signature: {
    toleranceSeconds: num(process.env.SIGNATURE_TOLERANCE_SECONDS, 300),
  },
  ssrf: {
    allowedHosts: list(process.env.SSRF_ALLOWED_HOSTS),
  },
});
