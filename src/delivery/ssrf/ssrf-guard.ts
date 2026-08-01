import { Injectable, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { lookup } from "node:dns/promises";
import { classifyIp } from "./ip-classifier";

export class SsrfBlockedError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

export interface ResolvedTarget {
  hostname: string;
  ip: string; // the IP we validated and will connect to (pinned, defeats rebinding)
  family: 4 | 6;
  port: number;
}

/**
 * SSRF guard. `assertUrlAllowed` is the cheap check at registration time;
 * `resolveAndValidate` is the delivery-time one — resolve DNS once, require every
 * resolved address to be public, and return a single IP for the client to pin.
 */
@Injectable()
export class SsrfGuard {
  private readonly allowedHosts: Set<string>;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.allowedHosts = new Set(
      config.get<string[]>("ssrf.allowedHosts") ?? [],
    );
  }

  assertUrlAllowed(rawUrl: string): URL {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new SsrfBlockedError(`Invalid URL: ${rawUrl}`, "invalid_url");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new SsrfBlockedError(
        `Unsupported scheme: ${url.protocol}`,
        "bad_scheme",
      );
    }
    if (!url.hostname) {
      throw new SsrfBlockedError("URL has no hostname", "no_hostname");
    }
    // A literal IP can be classified without DNS.
    const literal = classifyIp(stripBrackets(url.hostname));
    if (literal.category !== "not-an-ip" && literal.blocked) {
      if (!this.isAllowlisted(url.hostname)) {
        throw new SsrfBlockedError(
          `Destination IP is not permitted (${literal.category})`,
          `blocked_${literal.category}`,
        );
      }
    }
    return url;
  }

  async resolveAndValidate(rawUrl: string): Promise<ResolvedTarget> {
    const url = this.assertUrlAllowed(rawUrl);
    const hostname = stripBrackets(url.hostname);
    const port = url.port
      ? Number(url.port)
      : url.protocol === "https:"
        ? 443
        : 80;

    // Allowlisted hosts (e.g. the mock receiver) skip classification.
    if (this.isAllowlisted(url.hostname)) {
      const addrs = await this.safeLookup(hostname);
      const first = addrs[0];
      return {
        hostname,
        ip: first ? first.address : hostname,
        family: first ? (first.family as 4 | 6) : 4,
        port,
      };
    }

    const addresses = await this.safeLookup(hostname);
    if (addresses.length === 0) {
      throw new SsrfBlockedError(`Host did not resolve: ${hostname}`, "no_dns");
    }

    // Every resolved address must be public — one bad one and we refuse the host,
    // else a rebinding attacker could race us to it.
    for (const a of addresses) {
      const c = classifyIp(a.address);
      if (c.blocked) {
        throw new SsrfBlockedError(
          `Host ${hostname} resolves to a disallowed address (${c.category})`,
          `blocked_${c.category}`,
        );
      }
    }

    const chosen = addresses[0];
    return {
      hostname,
      ip: chosen.address,
      family: chosen.family as 4 | 6,
      port,
    };
  }

  // The only escape hatch — an operator allowlist. Deliberately no global
  // "allow all private" flag that a leaked env var could flip.
  private isAllowlisted(hostname: string): boolean {
    return this.allowedHosts.has(hostname.toLowerCase());
  }

  private async safeLookup(
    hostname: string,
  ): Promise<Array<{ address: string; family: number }>> {
    try {
      return await lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new SsrfBlockedError(
        `DNS resolution failed for ${hostname}`,
        "dns_error",
      );
    }
  }
}

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}
