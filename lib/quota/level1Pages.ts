/**
 * v12.22.2: Đếm trang Level 1 ở MÁY CHỦ cho key Gemini riêng của người dùng (đi qua /api/ai/gemini).
 *  - Mỗi trang (<mã tài liệu>:<số trang>, trình duyệt gửi trong header X-MT-Page) tính 1 lần cho mỗi loại
 *    (dịch thường / giữ định dạng / tóm tắt) trong một ngày theo giờ Việt Nam; dịch lại cùng trang không tính thêm.
 *  - Ngày đổi lúc 00:00 giờ Việt Nam (Asia/Ho_Chi_Minh, UTC+7), không phụ thuộc giờ trên máy người dùng.
 *  - Lưu ở dailyPageUsage/{uid}_{YYYY-MM-DD}. Chỉ máy chủ (Admin SDK) đọc/ghi; luật Firestore mặc định chặn trình duyệt.
 *  - Chỉ GHI khi có trang mới, và nhớ trang đã tính trong bộ nhớ máy chủ → tốn ít lượt đọc/ghi Firestore (gói Spark).
 *  - Firestore lỗi → cho qua (bộ đếm ở trình duyệt vẫn chặn như cũ), để không làm hỏng việc dịch.
 *  - Tắt hẳn bằng biến môi trường L1_SERVER_QUOTA=0.
 */
import { normalizeAppSettings } from "../../src/services/appSettings.js";

export type PageBucket = "normal" | "layout" | "summary";

/** Loại lượt gọi (kind) trình duyệt gửi → loại hạn mức. Lượt OCR, tra cứu, thuật ngữ, kiểm duyệt không tính trang. */
const KIND_BUCKET: Record<string, PageBucket> = {
  "dich-thuong": "normal",
  "giu-dinh-dang": "layout",
  "tom-tat": "summary",
};
export const bucketOfKind = (k: unknown): PageBucket | null => KIND_BUCKET[String(k || "")] || null;

const LABELS: Record<PageBucket, string> = { normal: "dịch thường", layout: "dịch giữ định dạng", summary: "tóm tắt" };

export const serverQuotaEnabled = (): boolean => process.env.L1_SERVER_QUOTA !== "0";

/** Ngày hiện tại theo giờ Việt Nam, dạng YYYY-MM-DD */
export const vnDay = (now = Date.now()): string => new Date(now + 7 * 3600_000).toISOString().slice(0, 10);

/** Mã trang hợp lệ: <mã tài liệu>:<số trang> (cùng quy tắc với dịch thử) */
export function cleanPageId(v: unknown): string {
  const s = String(v || "").trim();
  return /^[A-Za-z0-9_-]{1,100}:\d{1,6}$/.test(s) ? s : "";
}

const toMillis = (v: any): number | null => {
  if (!v) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  const n = typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(n) ? n : null;
};

/** Tài khoản đang ở Level 1 (giống effLevel ở lib/notify/events.ts). Quản trị / nhóm quyền quản trị không giới hạn. */
export function isLevel1(u: any, now = Date.now()): boolean {
  if (!u) return true;
  if (u.role === "admin" || u.role === "deputy" || String(u.adminRole || "")) return false;
  const lv = Math.min(4, Math.max(1, Math.floor(Number(u.level ?? 1)) || 1));
  if (lv <= 1) return true;
  if (u.levelExpiresAt) {
    const exp = toMillis(u.levelExpiresAt);
    if (exp === null || exp < now) return true;
  }
  return false;
}

/* Hạn mức Level 1 do Quản trị đặt (appConfig/settings.level1Limits), nhớ 5 phút để đỡ lượt đọc */
let limitsCache: { at: number; v: Record<PageBucket, number> } | null = null;
export async function level1Limits(db: any): Promise<Record<PageBucket, number>> {
  if (limitsCache && Date.now() - limitsCache.at < 5 * 60_000) return limitsCache.v;
  let raw: any = null;
  try { const s = await db.collection("appConfig").doc("settings").get(); raw = s.exists ? s.data() : null; } catch { /* dùng mặc định */ }
  const c = normalizeAppSettings(raw).level1Limits;
  const v = { normal: c.dailyNormalPages, layout: c.dailyLayoutPages, summary: c.dailySummaryPages };
  limitsCache = { at: Date.now(), v };
  return v;
}

/* Trang đã tính trong ngày, nhớ trong bộ nhớ máy chủ (mỗi instance) để khỏi mở transaction cho mỗi lượt gọi */
const known = new Map<string, Set<string>>();
const memKey = (uid: string, day: string, b: PageBucket) => `${uid}|${day}|${b}`;
function remember(k: string, pageId: string) {
  if (known.size > 5000) known.clear();
  const s = known.get(k) || new Set<string>();
  s.add(pageId);
  known.set(k, s);
}

export type PageTicket =
  | { ok: true; newPage: boolean; day: string }
  | { ok: false; status: number; reason: string; error: string };

/** Nhận 1 trang cho uid trong loại b (nguyên tử). Trang đã tính hôm nay → luôn cho qua. */
export async function claimLevel1Page(db: any, uid: string, b: PageBucket, pageId: string, limits: Record<PageBucket, number>): Promise<PageTicket> {
  const day = vnDay();
  const k = memKey(uid, day, b);
  if (known.get(k)?.has(pageId)) return { ok: true, newPage: false, day };
  const limit = Math.max(0, Number(limits[b]) || 0);
  const ref = db.collection("dailyPageUsage").doc(`${uid}_${day}`);
  try {
    const t: PageTicket = await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const d: any = s?.exists ? s.data() || {} : {};
      const pages: string[] = Array.isArray(d[b]) ? d[b] : [];
      if (pages.includes(pageId)) return { ok: true, newPage: false, day } as PageTicket;
      if (pages.length >= limit) {
        return {
          ok: false, status: 409, reason: "daily_pages",
          error: `Tài khoản Level 1 đã dùng hết hạn mức ${LABELS[b]} hôm nay (${limit} trang/ngày). ` +
            `Hạn mức được làm mới lúc 0 giờ (giờ Việt Nam), hoặc nâng cấp lên Level 2 để dùng không giới hạn.`,
        } as PageTicket;
      }
      tx.set(ref, { uid, day, [b]: [...pages, pageId], updatedAt: new Date().toISOString() }, { merge: true });
      return { ok: true, newPage: true, day } as PageTicket;
    });
    if (t.ok) remember(k, pageId);
    return t;
  } catch (e: any) {
    console.warn("[level1Pages] không kiểm tra được hạn mức, cho qua:", String(e?.message || e).slice(0, 160));
    return { ok: true, newPage: false, day };
  }
}

/** Lượt dịch trang MỚI bị lỗi / bị huỷ → trả lại trang đó (không tính) */
export async function refundLevel1Page(db: any, uid: string, b: PageBucket, pageId: string, day: string): Promise<void> {
  known.get(memKey(uid, day, b))?.delete(pageId);
  try {
    const ref = db.collection("dailyPageUsage").doc(`${uid}_${day}`);
    await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const d: any = s?.exists ? s.data() || {} : {};
      const pages: string[] = Array.isArray(d[b]) ? d[b] : [];
      if (!pages.includes(pageId)) return;
      tx.set(ref, { [b]: pages.filter(p => p !== pageId), updatedAt: new Date().toISOString() }, { merge: true });
    });
  } catch { /* bỏ qua */ }
}
