import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * v19.2: mã hoá tài khoản MB khi máy chủ gửi cho trạm ở nhà. Dùng chung cho máy chủ (lib/pay/mbbank/station.ts)
 * và chương trình trạm (station/main.ts), chỉ cần node:crypto.
 *
 * Khoá = sha256 của mã trạm (mã chỉ hiện một lần ở Quản trị; máy chủ chỉ giữ mã băm của nó, trạm giữ trong config.json).
 * Trạm giải mã trong bộ nhớ khi cần đăng nhập MB, không ghi tên đăng nhập / mật khẩu ra ổ đĩa.
 */
const AAD = Buffer.from("medtran:mbbank-station-creds:v1");
const wrapKey = (stationKey: string) => createHash("sha256").update(`medtran-station-wrap-v1:${stationKey}`).digest();

export interface StationBox { v: 1; iv: string; tag: string; data: string }

export function wrapForStation(obj: unknown, stationKey: string): StationBox {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", wrapKey(stationKey), iv);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function unwrapForStation<T = any>(box: any, stationKey: string): T | null {
  try {
    if (!box || box.v !== 1) return null;
    const d = createDecipheriv("aes-256-gcm", wrapKey(stationKey), Buffer.from(String(box.iv), "base64"));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(String(box.tag), "base64"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(String(box.data), "base64")), d.final()]).toString("utf8")) as T;
  } catch { return null; }
}

/** Mã băm của mã trạm (máy chủ chỉ lưu cái này) */
export const stationKeyHash = (stationKey: string) => createHash("sha256").update(`medtran-station-v1:${stationKey}`).digest("hex");

/** So phiên bản dạng 19.2.0 */
export function versionAtLeast(have: string, want: string) {
  const a = String(have || "0").split(".").map(n => parseInt(n, 10) || 0), b = String(want).split(".").map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return true;
}
