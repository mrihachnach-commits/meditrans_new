/**
 * v11.8: chống SSRF cho Base URL của key hệ thống (máy chủ MedTran sẽ gọi tới địa chỉ này kèm key).
 * Chỉ chấp nhận https, không user:pass, cổng mặc định/443/8443, và KHÔNG trỏ vào mạng nội bộ / metadata đám mây.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTS = new Set([
  "localhost", "metadata", "metadata.google.internal", "metadata.goog", "instance-data", "kubernetes.default",
]);

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    if (s.startsWith("::ffff:")) {
      const rest = s.slice(7);
      if (isIP(rest) === 4) return isPrivateIp(rest);
      const m = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/); // dạng URL chuẩn hoá: ::ffff:7f00:1
      if (m) { const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16); return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`); }
      return true;
    }
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return false;
}

/** Kiểm tra tĩnh (không tra DNS). Chuỗi rỗng = hợp lệ (dùng mặc định). */
export function isSafeBaseUrl(raw: string): boolean {
  if (!raw) return true;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (u.port && !["443", "8443"].includes(u.port)) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return false;
  if (isIP(host)) return !isPrivateIp(host);
  return host.includes(".");
}

/** Kiểm tra tĩnh + tra DNS: mọi địa chỉ IP phân giải ra đều phải là IP công khai. */
export async function isSafeBaseUrlResolved(raw: string): Promise<boolean> {
  if (!isSafeBaseUrl(raw)) return false;
  if (!raw) return true;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return true;
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
  } catch {
    return false;
  }
}
