import { Injectable } from "@nestjs/common";
import { Agent, request } from "undici";
import type { ResolvedTarget } from "../ssrf/ssrf-guard";

export interface DeliveryRequest {
  url: string;
  target: ResolvedTarget;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export type DeliveryOutcome =
  | { kind: "response"; statusCode: number; bodySnippet: string }
  | { kind: "timeout"; error: string }
  | { kind: "network"; error: string };

const SNIPPET_LIMIT = 512;

/**
 * Outbound HTTP for webhook delivery. Two SSRF-critical rules:
 *  - connect to the IP the guard already validated (via connect.lookup), so a
 *    DNS rebind between validation and connect can't redirect us;
 *  - never follow redirects — a 3xx is a delivery failure, not a hop to chase.
 */
@Injectable()
export class DeliveryClient {
  async post(req: DeliveryRequest): Promise<DeliveryOutcome> {
    const { target, timeoutMs } = req;

    // Fresh dispatcher per attempt so the pinned IP can't leak across
    // destinations via a pooled socket.
    const agent = new Agent({
      connect: {
        lookup: (_hostname, _opts, cb) =>
          cb(null, [{ address: target.ip, family: target.family }]),
      },
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
      connectTimeout: timeoutMs,
    });

    try {
      const res = await request(req.url, {
        dispatcher: agent,
        method: "POST",
        headers: { "content-type": "application/json", ...req.headers },
        body: req.body,
        maxRedirections: 0,
      });
      const text = await res.body.text();
      return {
        kind: "response",
        statusCode: res.statusCode,
        bodySnippet: text.slice(0, SNIPPET_LIMIT),
      };
    } catch (err) {
      const e = err as Error & { code?: string };
      const msg = `${e.code ?? e.name}: ${e.message}`;
      const isTimeout =
        e.code === "UND_ERR_HEADERS_TIMEOUT" ||
        e.code === "UND_ERR_BODY_TIMEOUT" ||
        e.code === "UND_ERR_CONNECT_TIMEOUT";
      return isTimeout
        ? { kind: "timeout", error: msg }
        : { kind: "network", error: msg };
    } finally {
      await agent.close();
    }
  }
}
