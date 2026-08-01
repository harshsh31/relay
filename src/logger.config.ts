import { Params } from "nestjs-pino";

// Structured logging with secret redaction — auth headers, signing secrets,
// and tokens are never emitted (see redact paths below).
export const loggerConfig: Params = {
  pinoHttp: {
    level: process.env.LOG_LEVEL ?? "info",
    transport:
      process.env.NODE_ENV === "production"
        ? undefined
        : { target: "pino-pretty", options: { singleLine: true } },
    redact: {
      paths: [
        "req.headers.authorization",
        'req.headers["x-api-key"]',
        "*.signingSecret",
        "*.secret",
        "*.token",
        "*.tokenHash",
      ],
      censor: "[redacted]",
    },
    autoLogging: true,
  },
};
