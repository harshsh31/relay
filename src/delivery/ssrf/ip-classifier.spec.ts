import { classifyIp, ipv6ToBigInt } from "./ip-classifier";

describe("classifyIp (IPv4)", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["10.0.0.5", "private"],
    ["172.16.5.4", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "link-local"], // cloud metadata — the classic SSRF target
    ["0.0.0.0", "this-network"],
    ["100.64.0.1", "cgnat"],
    ["224.0.0.1", "multicast"],
    ["255.255.255.255", "broadcast"],
  ])("blocks %s (%s)", (ip, category) => {
    const res = classifyIp(ip);
    expect(res.blocked).toBe(true);
    expect(res.category).toBe(category);
  });

  it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "11.0.0.1"])(
    "allows public %s",
    (ip) => {
      expect(classifyIp(ip).blocked).toBe(false);
    },
  );

  it("treats the boundary just outside 172.16/12 as public", () => {
    expect(classifyIp("172.15.255.255").blocked).toBe(false);
    expect(classifyIp("172.32.0.0").blocked).toBe(false);
  });
});

describe("classifyIp (IPv6)", () => {
  it.each([
    ["::1", "loopback"],
    ["::", "unspecified"],
    ["fe80::1", "link-local"],
    ["fc00::1", "ula"],
    ["fd12:3456::1", "ula"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "documentation"],
  ])("blocks %s (%s)", (ip, category) => {
    const res = classifyIp(ip);
    expect(res.blocked).toBe(true);
    expect(res.category).toBe(category);
  });

  it("blocks IPv4-mapped private addresses (::ffff:169.254.169.254)", () => {
    const res = classifyIp("::ffff:169.254.169.254");
    expect(res.blocked).toBe(true);
    expect(res.category).toBe("link-local");
  });

  it("allows a public IPv6 (2606:4700:4700::1111)", () => {
    expect(classifyIp("2606:4700:4700::1111").blocked).toBe(false);
  });
});

describe("ipv6ToBigInt", () => {
  it("expands loopback", () => {
    expect(ipv6ToBigInt("::1")).toBe(1n);
  });
  it("expands full form", () => {
    expect(ipv6ToBigInt("0:0:0:0:0:0:0:1")).toBe(1n);
  });
  it("expands embedded IPv4", () => {
    // ::ffff:1.2.3.4 -> 0xffff00000000 ... lower 48 bits
    expect(ipv6ToBigInt("::ffff:1.2.3.4")).toBe((0xffffn << 32n) | 0x01020304n);
  });
});

describe("classifyIp (garbage)", () => {
  it("blocks non-IP input defensively", () => {
    expect(classifyIp("not-an-ip").blocked).toBe(true);
    expect(classifyIp("").blocked).toBe(true);
  });
});
