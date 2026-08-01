import { isIP } from "node:net";

// Pure IP classification for SSRF defence — no DNS, no I/O. Deny by category
// (the reserved space is well-defined) rather than allowlisting publics.
export interface IpClassification {
  blocked: boolean;
  category: string;
}

interface V4Range {
  cidr: string;
  category: string;
}

// RFC 1918 / 5735 / 6598 / 3927 etc. Everything here is NOT publicly routable
// (or is otherwise dangerous), including the cloud metadata address.
const V4_BLOCKED: V4Range[] = [
  { cidr: "0.0.0.0/8", category: "this-network" },
  { cidr: "10.0.0.0/8", category: "private" },
  { cidr: "100.64.0.0/10", category: "cgnat" },
  { cidr: "127.0.0.0/8", category: "loopback" },
  { cidr: "169.254.0.0/16", category: "link-local" }, // incl. 169.254.169.254 metadata
  { cidr: "172.16.0.0/12", category: "private" },
  { cidr: "192.0.0.0/24", category: "ietf-protocol" },
  { cidr: "192.0.2.0/24", category: "test-net" },
  { cidr: "192.168.0.0/16", category: "private" },
  { cidr: "198.18.0.0/15", category: "benchmark" },
  { cidr: "198.51.100.0/24", category: "test-net" },
  { cidr: "203.0.113.0/24", category: "test-net" },
  { cidr: "224.0.0.0/4", category: "multicast" },
  // Broadcast is inside 240.0.0.0/4; list it first so it gets the precise label.
  { cidr: "255.255.255.255/32", category: "broadcast" },
  { cidr: "240.0.0.0/4", category: "reserved" },
];

function ipv4ToLong(ip: string): number {
  return ip.split(".").reduce((acc, octet) => acc * 256 + Number(octet), 0);
}

function v4RangeBounds(cidr: string): [number, number] {
  const [base, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  const start = ipv4ToLong(base);
  const size = 2 ** (32 - bits);
  return [start, start + size - 1];
}

const V4_BOUNDS = V4_BLOCKED.map((r) => ({
  ...r,
  bounds: v4RangeBounds(r.cidr),
}));

function classifyV4(ip: string): IpClassification {
  const long = ipv4ToLong(ip);
  for (const r of V4_BOUNDS) {
    if (long >= r.bounds[0] && long <= r.bounds[1]) {
      return { blocked: true, category: r.category };
    }
  }
  return { blocked: false, category: "public" };
}

/** Expand any valid IPv6 (with :: and embedded IPv4) to a 128-bit BigInt. */
export function ipv6ToBigInt(ip: string): bigint {
  let addr = ip;
  // Strip zone id (e.g. fe80::1%eth0)
  const pct = addr.indexOf("%");
  if (pct !== -1) addr = addr.slice(0, pct);

  // Handle embedded IPv4 (e.g. ::ffff:192.168.0.1 or ::192.168.0.1)
  const lastColon = addr.lastIndexOf(":");
  const tail = addr.slice(lastColon + 1);
  if (tail.includes(".")) {
    const long = ipv4ToLong(tail);
    const hi = (long >>> 16) & 0xffff;
    const lo = long & 0xffff;
    addr =
      addr.slice(0, lastColon + 1) + hi.toString(16) + ":" + lo.toString(16);
  }

  const [head, rest] = addr.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = rest !== undefined && rest ? rest.split(":") : [];
  const missing = 8 - (headGroups.length + tailGroups.length);
  const groups =
    rest !== undefined
      ? [...headGroups, ...Array(missing).fill("0"), ...tailGroups]
      : headGroups;

  let result = 0n;
  for (const g of groups) {
    result = (result << 16n) + BigInt(parseInt(g || "0", 16));
  }
  return result;
}

function classifyV6(ip: string): IpClassification {
  const value = ipv6ToBigInt(ip);

  // IPv4-mapped ::ffff:0:0/96 -> classify the embedded IPv4
  const mappedPrefix = 0xffffn << 32n; // ::ffff:0:0
  if (value >> 32n === mappedPrefix >> 32n) {
    const v4 = Number(value & 0xffffffffn);
    const dotted = [
      (v4 >>> 24) & 0xff,
      (v4 >>> 16) & 0xff,
      (v4 >>> 8) & 0xff,
      v4 & 0xff,
    ].join(".");
    return classifyV4(dotted);
  }

  if (value === 0n) return { blocked: true, category: "unspecified" };
  if (value === 1n) return { blocked: true, category: "loopback" };

  const inRange = (prefix: bigint, prefixBits: number): boolean => {
    const shift = BigInt(128 - prefixBits);
    return value >> shift === prefix >> shift;
  };

  // fe80::/10 link-local
  if (inRange(0xfe80n << 112n, 10))
    return { blocked: true, category: "link-local" };
  // fc00::/7 unique-local (ULA)
  if (inRange(0xfc00n << 112n, 7)) return { blocked: true, category: "ula" };
  // ff00::/8 multicast
  if (inRange(0xff00n << 112n, 8))
    return { blocked: true, category: "multicast" };
  // 2001:db8::/32 documentation
  if (inRange((0x2001n << 112n) | (0x0db8n << 96n), 32))
    return { blocked: true, category: "documentation" };

  return { blocked: false, category: "public" };
}

/**
 * Classify a literal IP address. Non-IP input is treated as blocked (defensive).
 */
export function classifyIp(ip: string): IpClassification {
  const family = isIP(ip);
  if (family === 4) return classifyV4(ip);
  if (family === 6) return classifyV6(ip);
  return { blocked: true, category: "not-an-ip" };
}
