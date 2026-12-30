import { BlockList, isIP } from 'node:net';

/**
 * Egress allowlist entries:
 *   "api.example.com"   exact hostname; its addresses must be public
 *   "*.example.com"     any subdomain of example.com; addresses must be public
 *   "10.1.2.3", "::1"   one IP literal, explicitly allowed even if private or loopback
 *   "10.0.0.0/8"        an IP range, explicitly allowed even if private or loopback
 *
 * An allowlisted hostname that resolves to a private or loopback address is allowed only when
 * that address is also covered by an IP or CIDR entry.
 */

type Family = 'ipv4' | 'ipv6';

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

// Only global unicast 2000::/3 is public for IPv6; these carve-outs embed or tunnel IPv4.
const BLOCKED_V6: Array<[string, number]> = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

const blocked = new BlockList();
for (const [a, p] of BLOCKED_V4) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of BLOCKED_V6) blocked.addSubnet(a, p, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function family(ip: string): Family {
  return isIP(ip) === 6 ? 'ipv6' : 'ipv4';
}

/** True for loopback, private, link-local, multicast, reserved and other non-public addresses. */
export function isNonPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blocked.check(ip, 'ipv4');
  if (v === 6) return !globalV6.check(ip, 'ipv6') || blocked.check(ip, 'ipv6');
  return true;
}

export function normalizeHost(host: string): string {
  let h = host.toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

export type AllowEntry =
  | { kind: 'host'; host: string }
  | { kind: 'wildcard'; suffix: string }
  | { kind: 'range'; address: string; prefix: number };

const LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

function validHostname(h: string): boolean {
  if (h.length === 0 || h.length > 253) return false;
  const labels = h.split('.');
  if (!labels.every((l) => LABEL.test(l))) return false;
  // Numeric forms such as "127.1" or "0x7f.1" are parsed as IPs by URL; require canonical IPs.
  const last = labels[labels.length - 1]!;
  return !/^(?:\d+|0x[0-9a-f]*)$/.test(last);
}

export function parseAllowEntry(raw: unknown): AllowEntry | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 260 || raw !== raw.trim()) return null;
  if (raw.includes('%')) return null;
  const slash = raw.indexOf('/');
  if (slash >= 0) {
    const address = raw.slice(0, slash).toLowerCase();
    const bits = raw.slice(slash + 1);
    const v = isIP(address);
    if (!v || !/^\d{1,3}$/.test(bits)) return null;
    const prefix = Number(bits);
    if (prefix > (v === 4 ? 32 : 128)) return null;
    return { kind: 'range', address, prefix };
  }
  const h = normalizeHost(raw);
  const v = isIP(h);
  if (v) return { kind: 'range', address: h, prefix: v === 4 ? 32 : 128 };
  if (h.startsWith('*.')) {
    const suffix = h.slice(2);
    return validHostname(suffix) && suffix.includes('.') ? { kind: 'wildcard', suffix } : null;
  }
  return validHostname(h) ? { kind: 'host', host: h } : null;
}

export class EgressPolicy {
  private readonly hosts = new Set<string>();
  private readonly suffixes: string[] = [];
  private readonly ranges: Record<Family, BlockList> = { ipv4: new BlockList(), ipv6: new BlockList() };

  constructor(entries: readonly string[]) {
    for (const raw of entries) {
      const e = parseAllowEntry(raw);
      if (!e) throw new Error(`invalid egress allowlist entry: ${JSON.stringify(raw)}`);
      if (e.kind === 'host') this.hosts.add(e.host);
      else if (e.kind === 'wildcard') this.suffixes.push(`.${e.suffix}`);
      else {
        const f = family(e.address);
        this.ranges[f].addSubnet(e.address, e.prefix, f);
      }
    }
  }

  /** Whether the IP is covered by an explicit IP or CIDR entry. */
  addressExplicitlyAllowed(ip: string): boolean {
    if (!isIP(ip)) return false;
    const f = family(ip);
    return this.ranges[f].check(ip, f);
  }

  hostAllowed(host: string): boolean {
    const h = normalizeHost(host);
    if (isIP(h)) return this.addressExplicitlyAllowed(h);
    return this.hosts.has(h) || this.suffixes.some((s) => h.endsWith(s));
  }

  addressAllowed(ip: string): boolean {
    if (!isIP(ip)) return false;
    return !isNonPublicAddress(ip) || this.addressExplicitlyAllowed(ip);
  }
}
