/**
 * v19.1: diễn giải lỗi mạng khi gọi MB Bank thành câu dễ hiểu, kèm bước đang làm và vùng máy chủ Vercel đang chạy.
 * Tách riêng (không kéo theo main.wasm / model captcha) để trang Quản trị đọc được vùng máy chủ.
 */

const REGION_NAMES: Record<string, string> = {
  iad1: "Washington, Mỹ", cle1: "Cleveland, Mỹ", pdx1: "Portland, Mỹ", sfo1: "San Francisco, Mỹ",
  sin1: "Singapore", hkg1: "Hồng Kông", hnd1: "Tokyo", kix1: "Osaka", icn1: "Seoul", bom1: "Mumbai", syd1: "Sydney",
  fra1: "Frankfurt", cdg1: "Paris", lhr1: "London", dub1: "Dublin", arn1: "Stockholm", gru1: "São Paulo", cpt1: "Cape Town", dxb1: "Dubai",
};

/** Vùng máy chủ Vercel đang chạy hàm này, vd "iad1 (Washington, Mỹ)"; chạy ngoài Vercel thì trả "" */
export function serverRegion(): string {
  const r = String(process.env.VERCEL_REGION || "").trim().toLowerCase();
  if (!r) return "";
  return REGION_NAMES[r] ? `${r} (${REGION_NAMES[r]})` : r;
}
/** Vùng gần Việt Nam (Singapore, Hồng Kông) */
export function regionNearVn(): boolean {
  const r = String(process.env.VERCEL_REGION || "").trim().toLowerCase();
  return r === "sin1" || r === "hkg1";
}

/** Mã lỗi mạng: TIMEOUT (quá giờ chờ), DNS, NET (bị ngắt / từ chối) */
export function netError(e: any, step: string, ms: number): { code: "TIMEOUT" | "DNS" | "NET"; message: string } {
  const name = String(e?.name || "");
  const cause = String(e?.cause?.code || e?.code || "");
  const where = serverRegion();
  const at = where ? ` (máy chủ Vercel đang chạy ở ${where})` : "";
  if (name === "TimeoutError" || name === "AbortError" || cause === "UND_ERR_CONNECT_TIMEOUT" || cause === "ETIMEDOUT" || cause === "UND_ERR_HEADERS_TIMEOUT")
    return { code: "TIMEOUT", message: `MB Bank không trả lời sau ${Math.max(1, Math.round(ms / 1000))} giây ở bước ${step}${at}.` };
  if (cause === "ENOTFOUND" || cause === "EAI_AGAIN")
    return { code: "DNS", message: `Không tìm thấy máy chủ MB Bank ở bước ${step}${at}.` };
  if (cause) return { code: "NET", message: `MB Bank ngắt kết nối ở bước ${step} (${cause})${at}.` };
  return { code: "NET", message: `Không kết nối được MB Bank ở bước ${step}${at}: ${String(e?.message || e).slice(0, 100)}` };
}

export const NET_CODES = ["TIMEOUT", "DNS", "NET"];
