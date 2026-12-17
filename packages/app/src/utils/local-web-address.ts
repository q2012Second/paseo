const IPV4_LOOPBACK_PATTERN = /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV4_MAPPED_IPV6_PATTERN = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

export function isLoopbackHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!normalized) return false;
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    IPV4_LOOPBACK_PATTERN.test(normalized)
  );
}

/** The four octets of a dotted-decimal IPv4 address, or null when the host is not one. */
function parseIpv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return null;
  }
  return octets;
}

// Tailscale assigns addresses from the RFC 6598 CGNAT range 100.64.0.0/10.
function isCgnatIpv4([first, second]: number[]): boolean {
  return first === 100 && second >= 64 && second <= 127;
}

export function isTailscaleIpv4(host: string): boolean {
  const octets = parseIpv4(host);
  return octets !== null && isCgnatIpv4(octets);
}

function isLocalIpv4(octets: number[]): boolean {
  const [first, second] = octets;
  const isUnspecified = octets.every((octet) => octet === 0);
  return (
    isUnspecified ||
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254) ||
    isCgnatIpv4(octets)
  );
}

/** Expects the URL parser's canonical form: lowercase, compressed, IPv4-mapped tail in hex. */
function isLocalIpv6(host: string): boolean {
  if (host === "::" || host === "::1") return true;
  const mapped = IPV4_MAPPED_IPV6_PATTERN.exec(host);
  if (mapped) {
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    return isLocalIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
  }
  const firstGroup = Number.parseInt(host.split(":")[0] || "0", 16);
  const isUniqueLocal = (firstGroup & 0xfe00) === 0xfc00;
  const isLinkLocal = (firstGroup & 0xffc0) === 0xfe80;
  return isUniqueLocal || isLinkLocal;
}

function hasSubdomainOf(host: string, suffix: string): boolean {
  return host.endsWith(suffix) && host.length > suffix.length;
}

/**
 * True when an http(s) URL points at this machine, a private network, or a tailnet. Decided by the
 * parsed host only, so a path, query, fragment or user name never makes a public page local.
 */
export function isLocalWebAddress(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return false;
  if (isLoopbackHost(host)) return true;
  const ipv4 = parseIpv4(host);
  if (ipv4) return isLocalIpv4(ipv4);
  if (host.includes(":")) return isLocalIpv6(host);
  // A dotless name only resolves on the local network or through a search domain.
  return !host.includes(".") || hasSubdomainOf(host, ".local") || hasSubdomainOf(host, ".ts.net");
}
