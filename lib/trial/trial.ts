/**
 * v12.22: Dịch thử miễn phí bằng key Gemini của hệ thống.
 *  - Ai được dùng: tài khoản chưa có key riêng (Kho API Key trống) và chưa được chia sẻ key hệ thống.
 *  - Bao nhiêu: N trang mỗi tài khoản (mặc định 5, Quản trị đặt ở appConfig/settings.trial), tính một lần duy nhất.
 *  - Đếm theo TRANG (mã tài liệu + số trang, trình duyệt gửi kèm). Một trang dịch lại / gọi nhiều lượt (giữ định dạng)
 *    vẫn chỉ tính 1 trang; thêm trần số lượt gọi và token để chặn gửi mã trang giả.
 *  - Key nào: key hệ thống trong NHÓM DỊCH THỬ (trial === true, v12.22.1), nhà cung cấp Google Gemini, đang bật.
 *    Nhóm dịch thử độc lập với chia sẻ: một key có thể vừa chia sẻ vừa dịch thử. Mã key không bao giờ rời máy chủ.
 *  - Lượt dùng lưu ở trialUsage/{uid} — chỉ máy chủ (Admin SDK) đọc/ghi; luật Firestore chặn mọi truy cập từ trình duyệt.
 *  - v13: trialUsage/{uid}.bonusPages = số trang được duyệt THÊM riêng cho tài khoản đó (yêu cầu "Xin thêm trang dịch thử",
 *    lib/trial/trialRequests.ts). Tổng trang của tài khoản = trang chung (cài đặt) + bonusPages. Cài đặt chung không đổi.
 */
import { isGoogleKeyValue, resolveSystemKeyBaseUrl, providerOfKey } from "../../api/_providers.js";

export const TRIAL_MODEL = "gemini-3.1-flash-lite";
export const TRIAL_DEFAULT_PAGES = 5;
const CALLS_PER_PAGE = 12;          // giữ định dạng: OCR + dịch + rà soát… cho 1 trang
const TOKENS_PER_PAGE = 60_000;     // trần token ước tính cho 1 trang

export interface TrialConfig { enabled: boolean; pages: number }

export function trialConfigFrom(settings: any): TrialConfig {
  const t = settings?.trial || {};
  const n = Math.floor(Number(t.pages));
  return { enabled: t.enabled !== false, pages: n >= 0 && n <= 100 ? n : TRIAL_DEFAULT_PAGES };
}

/** Key Gemini của hệ thống dùng cho dịch thử (đang bật, có giá trị, đúng cổng Google) */
export function trialKeys<T extends { value?: string; isActive?: boolean }>(docs: T[]): T[] {
  return docs.filter(d => d.isActive === true && (d as any).trial === true && String(d.value || "").trim() && !(d as any).disabled
    && (isGoogleKeyValue(d.value) || providerOfKey(d, resolveSystemKeyBaseUrl(d)) === "gemini"));
}

/** Mã trang trình duyệt gửi: <mã tài liệu>:<số trang> — chỉ chữ/số, tối đa 120 ký tự */
export function cleanPageId(v: unknown): string {
  const s = String(v || "").trim();
  return /^[A-Za-z0-9_-]{1,100}:\d{1,6}$/.test(s) ? s : "";
}

export async function hasOwnKey(db: any, uid: string): Promise<boolean> {
  try {
    const s = await db.collection("apiKeys").where("ownerId", "==", uid).limit(5).get();
    return (s?.docs || []).some((d: any) => String(d.data()?.value || "").trim());
  } catch { return true; } // không đọc được → coi như đã có key (không phát dịch thử)
}

export const MAX_BONUS_PAGES = 500;
/** Số trang được duyệt thêm riêng cho tài khoản (0 nếu chưa có / sai dữ liệu) */
export const bonusOf = (d: any): number => {
  const n = Math.floor(Number(d?.bonusPages));
  return n > 0 ? Math.min(MAX_BONUS_PAGES, n) : 0;
};

export async function readTrialUsage(db: any, uid: string): Promise<{ pages: string[]; calls: number; tokens: number; bonus: number }> {
  try {
    const s = await db.collection("trialUsage").doc(uid).get();
    const d: any = s?.exists ? s.data() : {};
    return { pages: Array.isArray(d?.pages) ? d.pages : [], calls: Number(d?.calls) || 0, tokens: Number(d?.tokens) || 0, bonus: bonusOf(d) };
  } catch { return { pages: [], calls: 0, tokens: 0, bonus: 0 }; }
}

export type TrialTicket = { ok: true; left: number; newPage: boolean } | { ok: false; status: number; reason: string; error: string };

/** Giữ chỗ 1 lượt gọi cho trang pageId (nguyên tử). Trang mới chỉ được nhận khi còn lượt. */
export async function claimTrial(db: any, uid: string, pageId: string, estTokens: number, cfg: TrialConfig): Promise<TrialTicket> {
  const used = (total: number, msg?: string): TrialTicket => ({ ok: false, status: 403, reason: "trial_used",
    error: msg || `Bạn đã dùng hết ${total} trang dịch thử. Hãy thêm key Gemini miễn phí của bạn để dịch tiếp.` });
  if (!cfg.enabled) return used(0, "Chức năng dịch thử đang tắt. Hãy thêm key Gemini miễn phí của bạn để dịch.");
  if (!pageId) return { ok: false, status: 400, reason: "trial_page", error: "Dịch thử chỉ dùng để dịch trang tài liệu." };
  const ref = db.collection("trialUsage").doc(uid);
  try {
    return await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const d: any = s?.exists ? s.data() : {};
      const pages: string[] = Array.isArray(d?.pages) ? d.pages : [];
      const calls = Number(d?.calls) || 0, tokens = Number(d?.tokens) || 0;
      const total = cfg.pages + bonusOf(d); // v13: cộng trang được duyệt thêm riêng cho tài khoản này
      if (total <= 0) return used(0, "Chức năng dịch thử đang tắt. Hãy thêm key Gemini miễn phí của bạn để dịch.");
      const known = pages.includes(pageId);
      if (!known && pages.length >= total) return used(total);
      if (calls + 1 > total * CALLS_PER_PAGE || tokens + estTokens > total * TOKENS_PER_PAGE) return used(total);
      const next = known ? pages : [...pages, pageId];
      tx.set(ref, { pages: next, calls: calls + 1, tokens: tokens + Math.max(0, Math.round(estTokens)), updatedAt: new Date().toISOString(), ...(s?.exists ? {} : { createdAt: new Date().toISOString() }) }, { merge: true });
      return { ok: true, left: Math.max(0, total - next.length), newPage: !known } as TrialTicket;
    });
  } catch {
    return { ok: false, status: 503, reason: "trial_busy", error: "Tạm thời không kiểm tra được lượt dịch thử. Vui lòng thử lại sau ít giây." };
  }
}

/** Dịch lỗi hoàn toàn ở trang mới → trả lại trang đó (không tính) */
export async function refundTrialPage(db: any, uid: string, pageId: string): Promise<void> {
  try {
    const ref = db.collection("trialUsage").doc(uid);
    await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const d: any = s?.exists ? s.data() : {};
      const pages: string[] = Array.isArray(d?.pages) ? d.pages : [];
      if (!pages.includes(pageId)) return;
      tx.set(ref, { pages: pages.filter(p => p !== pageId) }, { merge: true });
    });
  } catch { /* bỏ qua */ }
}
