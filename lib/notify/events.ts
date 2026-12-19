import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, isPrimaryAdminToken, checkStaff, sendApiError } from "../../api/_utils.js";
import { normalizeAppSettings, isDemoActive } from "../../src/services/appSettings.js";
import {
  notify, notifyEx, sendTo, findLatestChat, botInfo, loadNotifyConfig, clearNotifyCache, normalizeNotify, telegramTokenSet, type SentRef,
  tgEsc, vnTime, vnd, APP_URL, DEFAULT_EVENTS, type NotifyEvent,
  webhookSecret, setWebhook, deleteWebhook, answerCallback, editMessage, type TgCallbackButton,
} from "./telegram.js";
import { writeAdminLog } from "./adminLog.js";
import { pickFreeSupportKey, notifySupportStock } from "../supportKeys/supportKeys.js";
import { checkPercentPromo, readPromoForApproval, priceWithPromo, launchPercentFor, normCode } from "../promo/promoCodes.js";
/** v19.7: báo trạm MB có đơn chờ tiền mới (nạp trễ như các lệnh /tram bên dưới; lỗi thì bỏ qua) */
async function stampStationOrders(db: any) {
  try { await (await import("../pay/mbbank/station.js")).stampStationOrders(db); } catch { /* trạm tự đọc lại sau tối đa 5 phút */ }
}

/**
 * v12.5: sự kiện gửi Telegram cho quản trị + yêu cầu nâng hạng.
 *
 *  POST /api/site { type:'signup' } + Bearer           → báo "tài khoản mới" (một lần / tài khoản, chỉ trong 30 phút đầu)
 *  POST /api/site { type:'upgradeRequest', pkg, period, memo?, note? } + Bearer → tạo / cập nhật yêu cầu nâng hạng, báo Telegram
 *  GET  /api/site?daily=1 (Vercel Cron, Authorization: Bearer CRON_SECRET)       → tổng kết trong ngày
 *  /api/admin/upgrade-requests  POST { id, decision:'approve'|'reject', reason? } (Level 5+) → duyệt / từ chối
 *  /api/admin/notify            GET trạng thái · POST { op:'connect'|'test'|'events'|'disconnect', events? } (Level 6)
 */

const ADMIN_ACTION_SHORT: Record<string, string> = {
  "user-level": "đổi Level", "user-storage": "gói Lưu trữ", "user-block": "khoá/mở khoá", "user-role": "đổi vai trò",
  "password-reset-email": "email đặt lại MK", "create-user": "tạo tài khoản", "delete-user": "xoá tài khoản", "change-password": "đặt mật khẩu",
  "factory-reset": "đặt lại hệ thống", "system-keys": "key hệ thống", "user-keys": "key thành viên", "posts": "trang web",
  "diagnostics": "kiểm tra hệ thống", "upgrade-requests": "duyệt nâng hạng", "trial-requests": "thêm trang dịch thử", "support-keys": "kho key hỗ trợ", "promo-codes": "mã khuyến mại", "notify": "Telegram", "app-settings": "cấu hình",
  "assistant-config": "cấu hình trợ lý", "assistant-chat": "hội thoại", "feedback": "góp ý",
};

export type Pkg = "level2" | "level3" | "level4" | "storage" | "keysupport";
export type Period = "m1" | "m3" | "m6" | "y1";
export const PKG_LABEL: Record<Pkg, string> = { level2: "Level 2 · Cơ bản", level3: "Level 3 · Nâng cao", level4: "Level 4 · Chuyên gia", storage: "Gói Lưu trữ bản dịch", keysupport: "Gói Hỗ trợ lấy key" };
const PKG_LEVEL: Record<Pkg, number> = { level2: 2, level3: 3, level4: 4, storage: 0, keysupport: 0 };
export const PERIOD: Record<Period, { label: string; days: number; months: number }> = {
  m1: { label: "1 tháng", days: 30, months: 1 },
  m3: { label: "3 tháng", days: 90, months: 3 },
  m6: { label: "6 tháng", days: 180, months: 6 }, // v16
  y1: { label: "12 tháng", days: 365, months: 12 },
};
/**
 * v16: kỳ 1 tháng là gói dùng thử — mỗi tài khoản chỉ mua MỘT lần, cho lần mua đầu tiên (Level 2–4 và Lưu trữ tính chung).
 * Đã có đơn Level / Lưu trữ được duyệt → chỉ bán từ 3 tháng. Gói Hỗ trợ lấy key không tính.
 */
export const TRIAL_USED_MSG = "Kỳ 1 tháng là gói dùng thử, mỗi tài khoản chỉ mua một lần cho lần đầu. Bạn hãy chọn 3 tháng trở lên.";
const trialTaken = (docs: any[], exceptId = "") =>
  docs.some((d: any) => { const x = d.data() || {}; return d.id !== exceptId && x.status === "approved" && x.pkg !== "keysupport"; });
/** v13: gói Hỗ trợ lấy key mua một lần (lưu period "m1" để dùng chung bảng giá và luồng chuyển khoản) */
export const periodLabel = (pkg: unknown, period: unknown) => (pkg === "keysupport" ? "một lần" : PERIOD[period as Period]?.label || "");
const periodFor = (pkg: Pkg, raw: unknown) => (pkg === "keysupport" ? "m1" : String(raw)) as Period;
const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const toMillis = (v: any): number | null => {
  if (v == null) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  return null;
};
/** Giống hệt getEffectiveUserLevel ở ứng dụng (src/types.ts): có hạn mà hạn đã qua HOẶC không đọc được → Level 1. */
const effLevel = (u: any, now = Date.now()) => {
  const lv = Math.min(4, Math.max(1, Math.floor(Number(u?.level ?? 1)) || 1));
  if (lv <= 1) return 1;
  if (u?.levelExpiresAt) {
    const exp = toMillis(u.levelExpiresAt);
    if (exp === null || exp < now) return 1;
  }
  return lv;
};
const adminButton = (tab: string) => [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=${tab}` }];
const vnDayStart = (now = Date.now()) => {
  const d = new Date(now + 7 * 3600_000); d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 7 * 3600_000);
};

/** Nội dung tin Telegram cho một yêu cầu nâng hạng (dùng lúc gửi và lúc sửa tin sau khi duyệt) */
function upgradeMessageHtml(r: any, updated = false, pendingTotal?: number) {
  const mode = r.mode || "transfer";
  const pkg = r.pkg as Pkg, period = r.period as Period;
  const t = toMillis(r.updatedAt) || toMillis(r.createdAt) || r.createdAtMs || Date.now();
  return `${mode === "transfer" ? "💳" : "🙋"} <b>${mode === "transfer" ? "Yêu cầu nâng hạng" : "Yêu cầu nâng cấp (chưa chuyển khoản)"}${updated ? " (cập nhật)" : ""}</b>\n` +
    (mode === "demo" ? `<i>Đang chạy thử: người dùng chưa phải chuyển khoản.</i>\n` : mode === "nobank" ? `<i>Chưa cấu hình số tài khoản nhận tiền.</i>\n` : "") +
    `${tgEsc(r.email)}${r.name ? ` (${tgEsc(r.name)})` : ""}\n` +
    `Level ${r.currentLevel} → <b>${tgEsc(PKG_LABEL[pkg] || pkg)}</b>, ${periodLabel(pkg, period)}\n` +
    `${mode === "transfer" ? "Số tiền" : "Giá gói"}: <b>${vnd(r.amount)}</b>${r.promo ? ` (đã giảm ${r.promo}%${r.promoCode ? ` bằng mã ${tgEsc(r.promoCode)}` : ""}, giá gốc ${vnd(r.listAmount)})` : ""}\n` +
    (r.memo ? `Mã chuyển khoản: <code>${tgEsc(r.memo)}</code>\n` : "") +
    (r.note ? `Ghi chú: ${tgEsc(r.note)}\n` : "") +
    `${vnTime(new Date(t))}${typeof pendingTotal === "number" ? ` · đang chờ: ${pendingTotal}` : ""}`;
}
export const decisionButtons = (id: string): TgCallbackButton[] => [{ text: "✅ Duyệt", data: `ap:${id}` }, { text: "❌ Từ chối", data: `rj:${id}` }];
const REJECT_PRESETS = ["Chưa thấy tiền về", "Sai nội dung chuyển khoản", "Không đủ điều kiện nâng cấp"];
export { upgradeMessageHtml };

/** v19.4: nhớ các tin Telegram có nút Duyệt của một đơn (mọi bot, mọi người nhận) để sửa tin khi đơn đã xử lý */
export async function rememberRequestMessages(db: any, id: string, refs: SentRef[]) {
  const ok = refs.filter(r => r && r.m > 0).map(r => ({ b: String(r.b), c: String(r.c), m: Number(r.m) }));
  if (!ok.length) return;
  await db.collection("upgradeRequests").doc(id).set({ tgMsgs: FieldValue.arrayUnion(...ok) }, { merge: true }).catch(() => {});
}
/** v19.4: đơn đã duyệt / từ chối → sửa mọi tin còn nút Duyệt của đơn đó ở các người nhận khác (bỏ nút, ghi kết quả) */
async function syncRequestMessages(db: any, id: string, html: string, skipKey = "") {
  try {
    const s = await db.collection("upgradeRequests").doc(id).get();
    const refs: any[] = Array.isArray(s.data()?.tgMsgs) ? s.data().tgMsgs.slice(-30) : [];
    if (!refs.length) return;
    const { tokenOf } = await import("./bots.js");
    for (const r of refs) {
      if (!r?.m || `${r.b}:${r.c}` === skipKey) continue;
      const tok = await tokenOf(db, String(r.b));
      if (tok === null) continue;
      await editMessage(String(r.c), Number(r.m), html, [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=upgrade` }], [], tok);
    }
  } catch (e: any) { console.warn("[tg sync]", e?.message || e); }
}

/* ------------------------------ Thông báo riêng cho tài khoản ------------------------------ */
/** users/{uid}/notifications — hiện ở chuông thông báo của chính người đó (chỉ máy chủ tạo; người dùng chỉ đánh dấu đã đọc) */
export function userNoticeData(n: { kind: string; status: string; title: string; body: string; requestId?: string }) {
  return {
    kind: n.kind, status: n.status, title: n.title.slice(0, 120), body: n.body.slice(0, 600),
    ...(n.requestId ? { requestId: n.requestId } : {}), read: false, createdAt: FieldValue.serverTimestamp(),
  };
}

/* ------------------------------ Tài khoản mới ------------------------------ */
export async function signupNotifyHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const db = requireAdminDb();
    const ref = db.collection("users").doc(uid);
    const info = await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      if (!s.exists) return null;
      const u = s.data() || {};
      const created = toMillis(u.createdAt);
      if (u.signupNotifiedAt || created === null || Date.now() - created > 30 * 60_000) return null;
      tx.update(ref, { signupNotifiedAt: FieldValue.serverTimestamp() });
      return { email: String(u.email || decoded.email || ""), name: String(u.displayName || "") };
    });
    if (!info) return res.status(200).json({ ok: true, skipped: true });
    let total = "";
    try { const c = await db.collection("users").count().get(); total = ` · tổng <b>${c.data().count}</b> tài khoản`; } catch { /* */ }
    await notify(db, "signup",
      `🆕 <b>Tài khoản mới</b>\n${tgEsc(info.email)}${info.name ? ` (${tgEsc(info.name)})` : ""}\nLevel 1 · ${vnTime()}${total}`,
      adminButton("users"));
    return res.status(200).json({ ok: true });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Mã chuyển khoản (v12.6) ------------------------------ */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // bỏ 0/O/1/I cho dễ đọc, dễ gõ
// v13: gói Hỗ trợ lấy key có mã riêng "MK…" để tách khỏi thanh toán các gói Level ("MT…")
const newCode = (pkg?: string) => { let c = pkg === "keysupport" ? "MK" : "MT"; for (let i = 0; i < 6; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return c; };
export const CODE_RE = /\bM[TK][A-HJ-NP-Z2-9]{6}\b/;

/**
 * v16: giá cho một gói, có thể kèm mã khuyến mại giảm % (đã kiểm tra hợp lệ). Không cộng dồn với khuyến mãi ra mắt: lấy mức cao hơn.
 * promoCodePercent đã lưu trên đơn (giữ giá) thì dùng luôn, không kiểm tra lại.
 */
function pricingFor(cfg: any, pkg: Pkg, period: Period, codePct = 0, code = "") {
  const listAmount = Number((cfg.pricing as any)[pkg]?.[period] || 0);
  const launchPct = launchPercentFor(cfg, pkg);
  const pr = priceWithPromo(listAmount, launchPct, codePct);
  return {
    amount: pr.amount, listAmount, promo: pr.promo,
    promoCode: pr.codeUsed ? code : "", promoCodePercent: pr.codeUsed ? codePct : 0,
  };
}
async function loadPricingFor(db: any, pkg: Pkg, period: Period, codePct = 0, code = "") {
  const cfgSnap = await db.collection("appConfig").doc("settings").get();
  const cfg = normalizeAppSettings(cfgSnap.exists ? cfgSnap.data() : null);
  return {
    cfg, ...pricingFor(cfg, pkg, period, codePct, code),
    mode: (isDemoActive(cfg) ? "demo" : (cfg.bankTransfer?.accountNumber ? "transfer" : "nobank")) as "transfer" | "demo" | "nobank",
  };
}

/**
 * POST /api/site { type:'upgradeIntent', pkg, period } + Bearer
 * Cấp (hoặc dùng lại) MÃ CHUYỂN KHOẢN ngắn cho đúng gói + thời hạn của tài khoản: "MT" + 6 ký tự, ví dụ MTK7Q2XP.
 * Mã nằm trong yêu cầu trạng thái "awaiting" (chưa báo chuyển khoản) — dùng để đối chiếu thủ công hoặc tự động (webhook ngân hàng).
 */
export async function upgradeIntentHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const pkg = String(req.body?.pkg) as Pkg, period = periodFor(pkg, req.body?.period);
    if (!PKG_LABEL[pkg] || !PERIOD[period]) return res.status(400).json({ error: "Gói hoặc thời hạn không hợp lệ." });
    const db = requireAdminDb();
    // v16: mã khuyến mại giảm % (nếu có) — sai / hết hạn / hết lượt thì báo lỗi, người dùng bỏ mã là về giá thường
    const wantPromo = normCode(req.body?.promoCode);
    const promo = wantPromo ? await checkPercentPromo(db, uid, wantPromo, pkg) : null;
    const [userSnap, pr] = await Promise.all([db.collection("users").doc(uid).get(), loadPricingFor(db, pkg, period, promo?.percent || 0, promo?.code || "")]);
    if (!userSnap.exists) return res.status(400).json({ error: "Chưa có hồ sơ tài khoản." });
    const u = userSnap.data() || {};
    if (u.isBlocked === true) return res.status(403).json({ error: "Tài khoản đang bị khoá." });
    if (pr.mode !== "transfer") return res.status(200).json({ code: "", amount: pr.amount, mode: pr.mode });

    const col = db.collection("upgradeRequests");
    const mine = await col.where("uid", "==", uid).get();
    if (period === "m1" && pkg !== "keysupport" && trialTaken(mine.docs)) return res.status(409).json({ error: TRIAL_USED_MSG, trialUsed: true });
    // v16: đơn "đã đóng" (chưa báo chuyển khoản, đã đóng vì có đơn khác được duyệt) cùng gói + thời hạn → mở lại, giữ mã cũ
    const same = mine.docs.find((d: any) => { const x = d.data() || {}; return x.pkg === pkg && x.period === period && x.status === "pending" && x.code; })
      || mine.docs.find((d: any) => { const x = d.data() || {}; return x.pkg === pkg && x.period === period && (x.status === "awaiting" || x.status === "closed") && x.code; });
    if (same) {
      const x = same.data() || {};
      const reopen = x.status === "closed";
      const changed = Number(x.amount) !== pr.amount || String(x.promoCode || "") !== pr.promoCode;
      // v19.7: khách mở lại đơn chờ tiền đã lâu (trạm chỉ theo dõi đơn chờ tiền cập nhật trong 3 giờ) → làm mới giờ cập nhật
      const stale = x.status === "awaiting" && Date.now() - (toMillis(x.updatedAt) || 0) > 3600_000;
      if (stale && !changed && !reopen) await same.ref.update({ updatedAt: FieldValue.serverTimestamp() });
      if ((changed || reopen) && x.status !== "pending") {
        await same.ref.update({
          amount: pr.amount, listAmount: pr.listAmount, promo: pr.promo, promoCode: pr.promoCode, promoCodePercent: pr.promoCodePercent,
          ...(reopen ? { status: "awaiting", closedAt: FieldValue.delete(), closedBy: FieldValue.delete(), closedReason: FieldValue.delete(), supersededBy: FieldValue.delete() } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      // v19.7: đơn chờ tiền (mới mở lại / đổi số tiền / còn awaiting) → trạm đọc lại danh sách đơn ở lần hỏi kế tiếp
      if (x.status !== "pending" || reopen) await stampStationOrders(db);
      return res.status(200).json({ code: x.code, amount: x.status === "pending" ? x.amount : pr.amount, mode: "transfer", id: same.id, status: x.status === "pending" ? "pending" : "awaiting", promoCode: x.status === "pending" ? String(x.promoCode || "") : pr.promoCode });
    }
    const todayCount = mine.docs.filter((d: any) => (toMillis(d.data()?.createdAt) || 0) >= vnDayStart().getTime()).length;
    if (todayCount >= 20) return res.status(429).json({ error: "Bạn tạo quá nhiều mã hôm nay. Vui lòng thử lại ngày mai." });
    let code = "";
    for (let i = 0; i < 6 && !code; i++) {
      const c = newCode(pkg);
      const clash = await col.where("code", "==", c).get();
      if (clash.empty) code = c;
    }
    if (!code) return res.status(503).json({ error: "Chưa tạo được mã, thử lại sau." });
    const ref = await col.add({
      uid, email: String(u.email || decoded.email || "").toLowerCase(), name: String(u.displayName || ""),
      currentLevel: effLevel(u), pkg, period, months: PERIOD[period].months,
      amount: pr.amount, listAmount: pr.listAmount, promo: pr.promo, promoCode: pr.promoCode, promoCodePercent: pr.promoCodePercent, mode: "transfer",
      code, memo: code, note: "", status: "awaiting", createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    await stampStationOrders(db); // v19.7: trạm đọc lại danh sách đơn ở lần hỏi kế tiếp
    return res.status(200).json({ code, amount: pr.amount, mode: "transfer", id: ref.id, status: "awaiting", promoCode: pr.promoCode });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Yêu cầu nâng hạng ------------------------------ */
export async function upgradeRequestHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const b = req.body || {};
    const pkg = String(b.pkg) as Pkg;
    const period = periodFor(pkg, b.period);
    if (!PKG_LABEL[pkg] || !PERIOD[period]) return res.status(400).json({ error: "Gói hoặc thời hạn không hợp lệ." });
    const note = clean(b.note, 500);
    const memo = clean(b.memo, 80);

    const db = requireAdminDb();
    const [userSnap, cfgSnap] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("appConfig").doc("settings").get()]);
    if (!userSnap.exists) return res.status(400).json({ error: "Chưa có hồ sơ tài khoản. Bạn tải lại trang rồi thử lại." });
    const u = userSnap.data() || {};
    if (u.isBlocked === true) return res.status(403).json({ error: "Tài khoản đang bị khoá." });
    const cfg = normalizeAppSettings(cfgSnap.exists ? cfgSnap.data() : null);
    // v12.5.1: đang chạy thử (chưa nhận chuyển khoản) hoặc chưa có số tài khoản vẫn gửi được yêu cầu — đánh dấu "chưa chuyển khoản"
    const hasBank = !!(cfg.bankTransfer?.accountNumber || cfg.bankTransfer?.qrImageUrl);
    const mode: "transfer" | "demo" | "nobank" = isDemoActive(cfg) ? "demo" : hasBank ? "transfer" : "nobank";
    const col = db.collection("upgradeRequests");
    const mine = await col.where("uid", "==", uid).get();
    if (period === "m1" && pkg !== "keysupport" && trialTaken(mine.docs)) return res.status(409).json({ error: TRIAL_USED_MSG, trialUsed: true });
    const now = Date.now();
    const wantCode = String(b.code || "").toUpperCase();
    // v12.6: có mã chuyển khoản → chuyển đúng yêu cầu đó sang "chờ duyệt" (v16: kể cả đơn đã đóng tự động, người dùng vẫn chuyển theo mã đó)
    const byCode = wantCode ? mine.docs.find((d: any) => d.data()?.code === wantCode && ["awaiting", "pending", "closed"].includes(d.data()?.status)) : null;
    // v16: mã khuyến mại — đơn đã giữ giá theo mã thì dùng lại mức giảm đã lưu; mã mới thì kiểm tra lại
    const held = byCode?.data() || {};
    const wantPromo = normCode(b.promoCode || held.promoCode || "");
    let codePct = 0;
    if (wantPromo) {
      if (wantPromo === String(held.promoCode || "") && Number(held.promoCodePercent) > 0) codePct = Number(held.promoCodePercent);
      else codePct = (await checkPercentPromo(db, uid, wantPromo, pkg)).percent;
    }
    const priced = pricingFor(cfg, pkg, period, codePct, wantPromo);
    const amount = priced.amount, listAmount = priced.listAmount;
    const pending = byCode || mine.docs.find((d: any) => d.data()?.status === "pending" && !d.data()?.code);
    const todayCount = mine.docs.filter((d: any) => (toMillis(d.data()?.createdAt) || 0) >= vnDayStart(now).getTime()).length;
    if (pending && pending.data()?.status === "pending" && now - (toMillis(pending.data()?.updatedAt) || 0) < 60_000) {
      return res.status(429).json({ error: "Bạn vừa gửi yêu cầu. Chờ khoảng một phút rồi gửi lại nhé." });
    }
    if (!pending && todayCount >= 5) return res.status(429).json({ error: "Hôm nay bạn đã gửi nhiều yêu cầu. Vui lòng liên hệ qua trang Liên hệ." });

    const data = {
      uid, email: String(u.email || decoded.email || "").toLowerCase(), name: String(u.displayName || ""),
      currentLevel: effLevel(u, now), pkg, period, months: PERIOD[period].months,
      amount, listAmount, promo: priced.promo, promoCode: priced.promoCode, promoCodePercent: priced.promoCodePercent,
      memo: mode === "transfer" ? (byCode ? String(byCode.data()?.code) : memo) : "", ...(byCode ? { code: String(byCode.data()?.code) } : {}),
      note, mode, status: "pending", reportedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    };
    let id: string;
    const wasPending = !!pending && pending.data()?.status === "pending";
    if (pending) { id = pending.id; await pending.ref.update({ ...data, closedAt: FieldValue.delete(), closedBy: FieldValue.delete(), closedReason: FieldValue.delete(), supersededBy: FieldValue.delete() }); }
    else { const r = await col.add({ ...data, createdAt: FieldValue.serverTimestamp() }); id = r.id; }
    if (mode === "transfer") await stampStationOrders(db); // v19.7: có đơn báo chuyển khoản → trạm đọc lại danh sách đơn

    // Báo cho chính người gửi: đã gửi, đang chờ duyệt
    try {
      await db.collection("users").doc(uid).collection("notifications").add(userNoticeData({
        kind: "upgrade", status: "pending", requestId: id,
        title: wasPending ? "Đã cập nhật yêu cầu nâng cấp" : "Đã gửi yêu cầu nâng cấp",
        body: `Yêu cầu ${PKG_LABEL[pkg]}, ${periodLabel(pkg, period)} đã được gửi tới quản trị viên${mode === "transfer" ? " cùng xác nhận chuyển khoản" : ""}. ` +
          `Yêu cầu đang chờ duyệt, thường trong ngày. Bạn sẽ nhận thông báo tại đây khi có kết quả.`,
      }));
    } catch (e: any) { console.warn("[upgrade] notice:", e?.message || e); }
    const pendingTotal = (await col.where("status", "==", "pending").get().catch(() => null))?.size;
    const sent = await notifyEx(db, pkg === "keysupport" ? "keyorder" : "upgrade", upgradeMessageHtml({ ...data, createdAtMs: now }, wasPending, pendingTotal), adminButton(pkg === "keysupport" ? "keyorders" : "upgrade"), undefined, decisionButtons(id));
    await rememberRequestMessages(db, id, sent);
    return res.status(200).json({ ok: true, id, amount, mode });
  } catch (err: any) { return sendApiError(res, err); }
}

/** v16: loại gói để đóng đơn treo: các Level đi cùng nhau; Lưu trữ và Hỗ trợ lấy key riêng */
export const pkgFamily = (pkg: unknown) => (pkg === "storage" ? "storage" : pkg === "keysupport" ? "keysupport" : "level");
const unpaid = (x: any) => !(Number(x?.paidAmount) > 0);

/** v16: đóng các đơn "chưa báo chuyển khoản" (chưa có tiền về) của cùng tài khoản và cùng loại gói khi một đơn khác vừa được duyệt */
async function closeSiblingIntents(db: any, r: any, approvedId: string, byEmail: string) {
  try {
    const snap = await db.collection("upgradeRequests").where("uid", "==", String(r.uid || "")).get();
    const fam = pkgFamily(r.pkg);
    const docs = snap.docs.filter((d: any) => { const x = d.data() || {}; return d.id !== approvedId && x.status === "awaiting" && pkgFamily(x.pkg) === fam && unpaid(x); });
    if (!docs.length) return 0;
    const batch = db.batch();
    docs.forEach((d: any) => batch.update(d.ref, {
      status: "closed", closedReason: "Đã có đơn khác của tài khoản này được duyệt", closedBy: byEmail, closedAt: FieldValue.serverTimestamp(), supersededBy: approvedId,
    }));
    await batch.commit();
    return docs.length;
  } catch (e: any) { console.warn("[upgrade] đóng đơn treo:", e?.message || e); return 0; }
}

/** Duyệt / từ chối một yêu cầu (dùng chung cho trang Quản trị và nút trên Telegram). Ném { status, error } khi không hợp lệ. */
export async function decideUpgrade(db: any, id: string, decision: "approve" | "reject", reason: string,
  actor: { uid: string; email: string }, opts: { skipKey?: string; extraHtml?: string } = {}) {
  const reqRef = db.collection("upgradeRequests").doc(id);
  const byEmail = actor.email;
  const result = await db.runTransaction(async (tx: any) => {
    const rs = await tx.get(reqRef);
    if (!rs.exists) throw { status: 404, error: "Yêu cầu không còn tồn tại." };
    const r = rs.data() || {};
    if (r.status !== "pending" && r.status !== "awaiting") throw { status: 409, error: "Yêu cầu này đã được xử lý." };
    if (decision === "reject") {
      tx.update(reqRef, { status: "rejected", reason, decidedBy: byEmail, decidedAt: FieldValue.serverTimestamp() });
      tx.create(db.collection("users").doc(String(r.uid)).collection("notifications").doc(), userNoticeData({
        kind: "upgrade", status: "rejected", requestId: id,
        title: "Yêu cầu nâng cấp chưa được duyệt",
        body: `Yêu cầu ${PKG_LABEL[r.pkg as Pkg] || r.pkg}, ${periodLabel(r.pkg, r.period)} chưa được duyệt. Lý do: ${reason}. Bạn có thể gửi lại yêu cầu trong cửa sổ Nâng cấp hoặc liên hệ qua trang Liên hệ.`,
      }));
      return { r, outcome: "Đã từ chối" };
    }
    const userRef = db.collection("users").doc(String(r.uid));
    const us = await tx.get(userRef);
    if (!us.exists) throw { status: 404, error: "Tài khoản không còn tồn tại." };
    // v16: đơn dùng mã khuyến mại → tính một lượt khi duyệt (đọc trước mọi lệnh ghi của transaction)
    const promoUse = r.promoCode ? await readPromoForApproval(tx, db, String(r.promoCode), String(r.uid)) : null;
    // v16: gói thử 1 tháng chỉ một lần đầu cho mỗi tài khoản
    if (r.period === "m1" && r.pkg !== "keysupport") {
      const prev = await tx.get(db.collection("upgradeRequests").where("uid", "==", String(r.uid)).where("status", "==", "approved"));
      if (trialTaken(prev.docs, id)) throw { status: 409, error: "Tài khoản này đã có đơn được duyệt trước đó, nên không mua được gói thử 1 tháng nữa. Hãy từ chối và nhắn người dùng chọn 3 tháng trở lên, hoặc đổi Level trực tiếp trong mục Người dùng." };
    }
    const u = us.data() || {};
    const now = Date.now();
    const days = PERIOD[r.period as Period]?.days || 30;
    const pkg = r.pkg as Pkg;
    let summary = "", patch: any, hist: any, noticeBody = "";
    const dateVN = (t: any) => t.toDate().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
    let supportKeyRef: any = null;
    if (pkg === "keysupport") {
      // v13: gắn MỘT key còn trống trong kho key hỗ trợ cho người mua, vĩnh viễn, không chia cho ai khác
      const k = await pickFreeSupportKey(tx, db);
      if (!k) throw { status: 409, code: "nokey", error: "Kho key cấp đã hết key trống. Thêm key vào kho rồi duyệt lại." };
      supportKeyRef = k.ref;
      patch = { updatedAt: FieldValue.serverTimestamp() };
      summary = `Cấp 1 key hỗ trợ (duyệt gói Hỗ trợ lấy key${r.mode && r.mode !== "transfer" ? ", chưa chuyển khoản" : ""})`;
      hist = { type: "keysupport", supportKeyId: k.id };
      noticeBody = "Key hỗ trợ đã được cấp cho tài khoản của bạn. Key chạy qua máy chủ MedTran, hiện trong Kho API Key với tên Key hỗ trợ, bạn không cần dán key. Nếu chưa thấy, tải lại trang.";
    } else if (pkg === "storage") {
      const exp = u.cloudStorageEnabled ? toMillis(u.cloudStorageExpiresAt) : null;
      if (u.cloudStorageEnabled && !u.cloudStorageExpiresAt) throw { status: 409, error: "Tài khoản đang có gói Lưu trữ vĩnh viễn." };
      const base = exp && exp > now ? exp : now;
      const until = Timestamp.fromMillis(base + days * 86_400_000);
      patch = { cloudStorageEnabled: true, cloudStorageExpiresAt: until, updatedAt: FieldValue.serverTimestamp() };
      summary = `Gói Lưu trữ · cộng ${days} ngày → hết hạn ${until.toDate().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} (duyệt yêu cầu nâng hạng${r.mode && r.mode !== "transfer" ? ", chưa chuyển khoản" : ""})`;
      hist = { type: "storage", to: true, expiresAt: until, days };
      noticeBody = `Gói Lưu trữ bản dịch online đã được kích hoạt đến hết ngày ${dateVN(until)}. Bản dịch của bạn giờ được lưu lên tài khoản và mở lại được trên mọi máy.`;
    } else {
      const target = PKG_LEVEL[pkg];
      const cur = effLevel(u, now);
      const exp = toMillis(u.levelExpiresAt);
      if (cur === target && u.level && !u.levelExpiresAt && target > 1) throw { status: 409, error: `Tài khoản đang dùng Level ${target} vĩnh viễn.` };
      const base = cur === target && exp && exp > now ? exp : now; // cùng gói còn hạn → cộng dồn
      const until = Timestamp.fromMillis(base + days * 86_400_000);
      patch = { level: target, levelExpiresAt: until, updatedAt: FieldValue.serverTimestamp() };
      summary = `${cur !== target ? `Level ${cur} → ${target}` : `Level ${target}`} · cộng ${days} ngày → hết hạn ${until.toDate().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} (duyệt yêu cầu nâng hạng${r.mode && r.mode !== "transfer" ? ", chưa chuyển khoản" : ""})`;
      hist = { type: "level", from: cur, to: target, expiresAt: until, days };
      noticeBody = `Tài khoản của bạn đã được nâng lên ${PKG_LABEL[pkg]} đến hết ngày ${dateVN(until)}. Level mới áp dụng ngay; nếu chưa thấy, tải lại trang. Cảm ơn bạn đã dùng MedTran.`;
    }
    tx.update(userRef, patch);
    if (supportKeyRef) tx.update(supportKeyRef, { status: "assigned", assignedUid: String(r.uid), assignedEmail: String(r.email || u.email || ""), assignedAt: FieldValue.serverTimestamp(), requestId: id });
    tx.create(userRef.collection("history").doc(), { ...hist, summary, by: actor.uid, byEmail, at: FieldValue.serverTimestamp() });
    tx.create(userRef.collection("notifications").doc(), userNoticeData({
      kind: "upgrade", status: "approved", requestId: id, title: pkg === "keysupport" ? "Đã cấp key hỗ trợ" : "Nâng cấp thành công", body: noticeBody,
    }));
    tx.update(reqRef, { status: "approved", decidedBy: byEmail, decidedAt: FieldValue.serverTimestamp(), resultSummary: summary });
    promoUse?.write({ email: String(r.email || u.email || "").toLowerCase(), requestId: id, summary: `${PKG_LABEL[pkg] || pkg}, ${periodLabel(pkg, r.period)} · ${vnd(r.amount)} (giảm ${r.promoCodePercent || r.promo}%)` });
    return { r, outcome: summary };
  }).catch(async (e: any) => {
    if (e?.code === "nokey") await notifySupportStock(db); // v14: báo kho key cấp đã hết
    throw e;
  });
  // v16: duyệt xong (ở trang Quản trị, Telegram hay SePay) → đóng các đơn "chưa báo chuyển khoản" khác của cùng tài khoản, cùng loại gói,
  // để trang Yêu cầu không còn đơn treo nút Duyệt cho việc đã xử lý
  if (decision === "approve") await closeSiblingIntents(db, result.r, id, byEmail);
  await notify(db, "decision",
    `${decision === "approve" ? "✅" : "❌"} <b>${decision === "approve" ? "Đã duyệt" : "Đã từ chối"}</b> yêu cầu của ${tgEsc(result.r.email)}\n` +
    `${tgEsc(PKG_LABEL[result.r.pkg as Pkg] || result.r.pkg)}, ${tgEsc(periodLabel(result.r.pkg, result.r.period))} · ${vnd(result.r.amount)}\n` +
    `${tgEsc(decision === "approve" ? result.outcome : `Lý do: ${reason}`)}\nNgười xử lý: ${tgEsc(byEmail)}` + (opts.extraHtml ? `\n${opts.extraHtml}` : ""), [], opts.skipKey);
  // v19.4: các tin còn nút Duyệt của đơn này (ở mọi người nhận) → ghi kết quả, bỏ nút
  await syncRequestMessages(db, id, `${upgradeMessageHtml(result.r)}\n\n${decision === "approve" ? `✅ <b>Đã duyệt</b> · ${tgEsc(result.outcome)}` : `❌ <b>Đã từ chối</b> · ${tgEsc(reason)}`}\n${tgEsc(byEmail)} · ${vnTime()}`, opts.skipKey);
  // v19.4: báo kho key sau tin "Đã duyệt" (trước đây "Kho key cấp đã hết" tới trước tin duyệt chính đơn vừa lấy key cuối)
  if (decision === "approve" && result.r.pkg === "keysupport") await notifySupportStock(db);
  return result;
}

/** Quản trị duyệt / từ chối yêu cầu (Admin SDK: cập nhật Level/Lưu trữ + nhật ký tài khoản) */
export async function upgradeAdminHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const staff: any = await checkStaff(req);
    const b = req.body || {};
    const db0 = requireAdminDb();
    const by0 = String(staff.user?.email || "");
    // v16: đóng đơn "chưa báo chuyển khoản" (người dùng chỉ mở cửa sổ Nâng cấp, chưa chuyển tiền) — không báo cho người dùng
    if (b.op === "close" || b.op === "cleanup") {
      const col = db0.collection("upgradeRequests");
      let targets: any[] = [];
      if (b.op === "close") {
        const ref = col.doc(clean(b.id, 60));
        const s = await ref.get();
        if (!s.exists) return res.status(404).json({ error: "Yêu cầu không còn tồn tại." });
        const x = s.data() || {};
        if (x.status !== "awaiting") return res.status(409).json({ error: "Chỉ đóng được đơn chưa báo chuyển khoản." });
        if (!unpaid(x)) return res.status(409).json({ error: "Đơn này đã có tiền về, hãy Duyệt hoặc Từ chối." });
        targets = [s];
      } else {
        // đơn chưa báo chuyển khoản, chưa có tiền về, và (đã có đơn cùng loại được duyệt sau đó HOẶC để quá 3 ngày)
        const [aw, ap] = await Promise.all([col.where("status", "==", "awaiting").get(), col.where("status", "==", "approved").get()]);
        const approved = ap.docs.map((d: any) => d.data() || {});
        const now = Date.now();
        targets = aw.docs.filter((d: any) => {
          const x = d.data() || {};
          if (!unpaid(x)) return false;
          const created = toMillis(x.createdAt) || 0;
          const covered = approved.some((a: any) => a.uid === x.uid && pkgFamily(a.pkg) === pkgFamily(x.pkg) && (toMillis(a.decidedAt) || 0) >= created);
          return covered || now - (toMillis(x.updatedAt) || created) > 3 * 86_400_000;
        });
      }
      for (let i = 0; i < targets.length; i += 400) {
        const batch = db0.batch();
        targets.slice(i, i + 400).forEach((d: any) => batch.update(d.ref, {
          status: "closed", closedBy: by0, closedAt: FieldValue.serverTimestamp(),
          closedReason: b.op === "close" ? "Quản trị đóng đơn chưa báo chuyển khoản" : "Dọn đơn chưa báo chuyển khoản (đã có đơn khác được duyệt hoặc quá 3 ngày)",
        }));
        await batch.commit();
      }
      req.auditSummary = b.op === "close"
        ? `Đóng đơn chưa báo chuyển khoản của ${targets[0]?.data()?.email || ""} (${targets[0]?.data()?.code || ""})`
        : `Dọn ${targets.length} đơn chưa báo chuyển khoản`;
      return res.status(200).json({ ok: true, closed: targets.length });
    }
    const id = clean(b.id, 60);
    const decision: "approve" | "reject" | "" = b.decision === "approve" ? "approve" : b.decision === "reject" ? "reject" : "";
    const reason = clean(b.reason, 300);
    if (!id || !decision) return res.status(400).json({ error: "Thiếu yêu cầu hoặc quyết định." });
    if (decision === "reject" && reason.length < 3) return res.status(400).json({ error: "Nhập lý do từ chối để người dùng biết." });

    const db = requireAdminDb();
    const byEmail = String(staff.user?.email || "");
    const result = await decideUpgrade(db, id, decision, reason, { uid: String(staff.user?.uid || ""), email: byEmail });
    req.auditSummary = `${decision === "approve" ? "Duyệt" : "Từ chối"} yêu cầu nâng hạng của ${result.r.email}: ${PKG_LABEL[result.r.pkg as Pkg] || result.r.pkg}, ${periodLabel(result.r.pkg, result.r.period)}, ${vnd(result.r.amount)}${decision === "approve" ? ` → ${result.outcome}` : ` · lý do: ${reason}`}`;
    req.auditTargetUid = String(result.r.uid || ""); req.auditTargetEmail = String(result.r.email || "");
    return res.status(200).json({ ok: true, uid: result.r.uid, summary: result.outcome });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Kết nối Telegram (Level 6) ------------------------------ */
export async function notifyAdminHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    if (!isPrimaryAdminToken(decoded)) return res.status(403).json({ error: "Chỉ Quản trị viên chính cấu hình được Telegram." });
    const db = requireAdminDb();
    const ref = db.collection("notifyConfig").doc("main");
    const status = async () => {
      clearNotifyCache();
      const cfg = await loadNotifyConfig(db);
      const bot = telegramTokenSet() ? await botInfo() : null;
      return {
        tokenSet: telegramTokenSet(), bot, connected: !!cfg.chatId, chatTitle: cfg.chatTitle,
        chatHint: cfg.chatId ? `…${cfg.chatId.slice(-4)}` : "", events: cfg.events, connectedAt: cfg.connectedAt || null, webhook: cfg.webhook,
        cronSet: !!process.env.CRON_SECRET,
        ...(await (await import("./bots.js")).botsStatus(db).catch(() => ({ secretOk: false, bots: [] }))),
      };
    };
    if (req.method === "GET") return res.status(200).json(await status());
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const op = String(req.body?.op || "");

    req.auditSummary = op === "connect" ? "Kết nối Telegram" : op === "disconnect" ? "Ngắt kết nối Telegram" : op === "test" ? "Gửi tin thử Telegram" : op === "events" ? `Đổi loại thông báo Telegram: ${Object.entries(req.body?.events || {}).map(([k, v]) => `${k}=${v ? "bật" : "tắt"}`).join(", ")}` : "";
    // v19.4: 4 bot riêng (MeT Tiền về, Duyệt đơn, Hệ thống, Chuyên môn)
    if (op === "bot") {
      const B = await import("./bots.js");
      const bot = String(req.body?.bot || ""), act = String(req.body?.act || ""), chatId = String(req.body?.chatId || "");
      if (!B.isBotId(bot)) return res.status(400).json({ error: "Bot không hợp lệ." });
      const nm = B.BOT_META[bot].name, by = String(decoded.email || "");
      const LABEL: Record<string, string> = { save: "lưu mã bot", clear: "xoá mã bot", accept: "chấp nhận người nhận", dismiss: "bỏ qua yêu cầu nhận tin", remove: "bỏ người nhận",
        approve: req.body?.approve ? "cho quyền bấm nút" : "bỏ quyền bấm nút", test: "gửi tin thử", webhook: "bật lại webhook", code: "đổi mã liên kết", brand: "đặt tên hiển thị" };
      if (!LABEL[act]) return res.status(400).json({ error: "Thao tác không hợp lệ." });
      req.auditSummary = `Telegram ${nm}: ${LABEL[act]}${chatId ? ` (…${chatId.slice(-4)})` : ""}`;
      try {
        let extra: any = {};
        if (act === "save") extra = await B.saveBotToken(db, bot, String(req.body?.token || ""), by);
        else if (act === "clear") await B.clearBotToken(db, bot);
        else if (act === "accept") await B.acceptRecipient(db, bot, chatId, req.body?.approve === true, by);
        else if (act === "dismiss") await B.dismissPending(db, bot, chatId);
        else if (act === "remove") await B.removeRecipient(db, bot, chatId);
        else if (act === "approve") await B.setRecipientApprove(db, bot, chatId, req.body?.approve === true);
        else if (act === "test") extra = await B.testBot(db, bot);
        else if (act === "webhook") await B.resetBotWebhook(db, bot);
        else if (act === "code") await B.newBotCode(db, bot);
        else if (act === "brand") await B.brandBot(db, bot);
        return res.status(200).json({ ...(await status()), result: extra });
      } catch (e: any) {
        if (e?.status) return res.status(e.status).json({ error: e.error });
        throw e;
      }
    }
    if (op === "events") {
      const ev = req.body?.events || {};
      const events: Record<string, boolean> = {};
      (Object.keys(DEFAULT_EVENTS) as NotifyEvent[]).forEach(k => { events[k] = ev[k] !== false; });
      await ref.set({ events }, { merge: true });
      return res.status(200).json(await status());
    }
    if (op === "disconnect") {
      try { await deleteWebhook(); } catch { /* */ }
      await ref.set({ chatId: "", chatTitle: "", connectedAt: null, webhook: false, approverIds: [] }, { merge: true });
      return res.status(200).json(await status());
    }
    if (!telegramTokenSet()) return res.status(400).json({ error: "Máy chủ chưa có TELEGRAM_BOT_TOKEN (hoặc mã sai định dạng). Thêm vào Vercel → Settings → Environment Variables rồi Redeploy." });

    if (op === "connect") {
      let chat: any = null;
      const cur = await loadNotifyConfig(db);
      const raw = (await ref.get()).data() || {};
      // Khi webhook đang bật, tin mới đi thẳng vào webhook → dùng cuộc trò chuyện webhook đã ghi nhận
      if (raw.lastSeen?.id && Date.now() - Number(raw.lastSeen.at || 0) < 30 * 60_000) chat = raw.lastSeen;
      if (!chat) {
        try { if (cur.webhook) await deleteWebhook(); chat = await findLatestChat(); }
        catch (e: any) { return res.status(502).json({ error: `Telegram báo lỗi: ${String(e?.message || e).slice(0, 200)}` }); }
      }
      if (!chat) return res.status(404).json({ error: "Bot chưa nhận được tin nào. Mở Telegram, tìm bot của bạn, bấm Start (hoặc gửi một tin bất kỳ), rồi bấm Kết nối lại." });
      let webhook = false;
      try { await setWebhook(); webhook = true; } catch (e: any) { console.warn("[tg] setWebhook:", String(e?.message || e).slice(0, 200)); }
      await ref.set({
        chatId: chat.id, chatTitle: chat.title, events: cur.events, approverIds: chat.fromId ? [String(chat.fromId)] : [],
        webhook, connectedAt: new Date().toISOString(), connectedBy: String(decoded.email || ""),
      }, { merge: true });
      clearNotifyCache();
      try {
        await sendTo(chat.id, `✅ <b>MedTran đã kết nối</b>\nTừ giờ cuộc trò chuyện này nhận thông báo: tài khoản mới, yêu cầu nâng hạng, liên hệ, góp ý và tổng kết cuối ngày.` +
          (webhook ? `\n\nYêu cầu nâng hạng có nút <b>✅ Duyệt</b> / <b>❌ Từ chối</b> bấm ngay tại đây, không cần mở trang quản trị.` : ""));
      } catch (e: any) { return res.status(502).json({ error: `Đã lưu nhưng gửi tin thử lỗi: ${String(e?.message || e).slice(0, 200)}` }); }
      return res.status(200).json(await status());
    }
    if (op === "test") {
      const cfg = await loadNotifyConfig(db);
      if (!cfg.chatId) return res.status(400).json({ error: "Chưa kết nối cuộc trò chuyện nào." });
      try { await sendTo(cfg.chatId, `🔔 Tin thử từ MedTran · ${vnTime()}`, adminButton("notify")); }
      catch (e: any) { return res.status(502).json({ error: `Telegram báo lỗi: ${String(e?.message || e).slice(0, 200)}` }); }
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Tổng kết cuối ngày (Vercel Cron) ------------------------------ */
export async function dailySummaryHandler(req: any, res: any) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret || String(req.headers?.authorization || "") !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });
  try {
    const db = requireAdminDb();
    const start = Timestamp.fromDate(vnDayStart());
    const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const count = async (q: any) => { try { return (await q.count().get()).data().count as number; } catch { return null; } };
    const [newUsers, totalUsers, newReq, pendingReq, newFb] = await Promise.all([
      count(db.collection("users").where("createdAt", ">=", start)),
      count(db.collection("users")),
      count(db.collection("upgradeRequests").where("createdAt", ">=", start)),
      count(db.collection("upgradeRequests").where("status", "==", "pending")),
      count(db.collection("feedback").where("createdAt", ">=", start)),
    ]);
    const soonTo = Timestamp.fromMillis(Date.now() + 3 * 86400_000), nowTs = Timestamp.fromMillis(Date.now());
    const [soonLv, soonSt] = await Promise.all([
      count(db.collection("users").where("levelExpiresAt", ">=", nowTs).where("levelExpiresAt", "<", soonTo)),
      count(db.collection("users").where("cloudStorageExpiresAt", ">=", nowTs).where("cloudStorageExpiresAt", "<", soonTo)),
    ]);
    let asked: number | null = null;
    try { const s = await db.collection("assistantUsage").doc(`${day}_all`).get(); asked = s.exists ? Number(s.data()?.n || 0) : 0; } catch { /* */ }
    const n = (v: number | null) => (v === null ? "—" : String(v));
    // Nhật ký quản trị trong ngày, gom theo người thao tác
    let adminLines = "";
    try {
      const logs = await db.collection("adminLogs").where("at", ">=", start).get();
      const by = new Map<string, Map<string, number>>();
      logs.docs.forEach((d: any) => {
        const x = d.data() || {};
        const who = String(x.actorEmail || x.actorUid || "?");
        const m = by.get(who) || new Map<string, number>();
        const label = ADMIN_ACTION_SHORT[String(x.action)] || String(x.action);
        m.set(label, (m.get(label) || 0) + 1); by.set(who, m);
      });
      const total = logs.docs.length;
      adminLines = `\n• Thao tác quản trị: <b>${total}</b>` + [...by.entries()]
        .sort((a, b) => [...b[1].values()].reduce((s, v) => s + v, 0) - [...a[1].values()].reduce((s, v) => s + v, 0))
        .slice(0, 8)
        .map(([who, m]) => `\n   – ${tgEsc(who)}: ${[...m.entries()].sort((a, b) => b[1] - a[1]).map(([l, c]) => `${tgEsc(l)} ${c}`).join(", ")}`)
        .join("");
    } catch { /* */ }
    const sent = await notify(db, "daily",
      `📊 <b>MedTran hôm nay</b> (${day.split("-").reverse().join("/")})\n` +
      `• Tài khoản mới: <b>${n(newUsers)}</b> (tổng ${n(totalUsers)})\n` +
      `• Yêu cầu nâng hạng mới: <b>${n(newReq)}</b> · đang chờ duyệt: <b>${n(pendingReq)}</b>\n` +
      `• Câu hỏi trợ lý MedTran: ${n(asked)}\n` +
      `• Góp ý & chấm câu trả lời: ${n(newFb)}\n` +
      `• Sắp hết hạn trong 3 ngày: Level ${n(soonLv)}, gói Lưu trữ ${n(soonSt)}` + adminLines,
      adminButton("upgrade"));
    return res.status(200).json({ ok: true, sent });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Webhook Telegram: duyệt bằng nút bấm ------------------------------ */
/**
 * v19.4: một địa chỉ cho mọi bot. Không có ?bot= → bot chính (TELEGRAM_BOT_TOKEN, như trước).
 * ?bot=money|approve|system|pro → bot riêng: kiểm tra chuỗi bí mật riêng của bot đó; nút bấm chỉ người nhận có quyền bấm mới dùng được.
 */
export async function telegramWebhookHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const botParam = String(req.query?.bot || "");
  const B = botParam ? await import("./bots.js") : null;
  if (B && !B.isBotId(botParam)) return res.status(401).json({ error: "Unauthorized" });
  let bot: any = null;
  let db: any;
  try { db = requireAdminDb(); } catch { return res.status(500).json({ error: "Server" }); }
  if (B) {
    bot = (await B.loadBots(db).catch(() => null))?.[botParam as "money"];
    if (!bot?.token || !B.sameSecretHeader(String(req.headers?.["x-telegram-bot-api-secret-token"] || ""), B.botWebhookSecret(botParam as any, bot.token))) return res.status(401).json({ error: "Unauthorized" });
  } else if (!telegramTokenSet() || String(req.headers?.["x-telegram-bot-api-secret-token"] || "") !== webhookSecret()) return res.status(401).json({ error: "Unauthorized" });
  const tok: string = bot?.token || "";          // "" = bot chính
  const key = bot ? botParam : "main";           // nhãn bot trong tgMsgs / skipKey
  const u = req.body || {};
  try {
    const ref = db.collection("notifyConfig").doc("main");
    const cfg = await loadNotifyConfig(db);
    const m = u.message;
    if (m?.chat?.id !== undefined) {
      const cid = String(m.chat.id), fid = String(m.from?.id ?? "");
      const isTram = /^\/(tram|trạm)(@\w+)?\b/i.test(String(m.text || "").trim());
      // v19.6: trả lời tin "Nhập số trang" (xin thêm trang dịch thử) — chỉ bot chính hoặc bot Duyệt đơn
      if (m.reply_to_message && (!bot || botParam === "approve")) {
        const canAct = bot ? (!!B!.botRecipient(bot, cid) && B!.botAllows(bot, cid, fid, String(m.chat.type || "")))
          : (!!cfg.chatId && cid === cfg.chatId && (cfg.approverIds.includes(fid) || (m.chat.type === "private" && cid === fid)));
        const { handleTrialReply } = await import("../trial/trialRequests.js");
        if (await handleTrialReply(db, tok, key, m, canAct).catch((e: any) => { console.warn("[tg trial reply]", e?.message || e); return false; })) return res.status(200).json({ ok: true });
      }
      if (bot) {
        // bot riêng: người lạ nhắn /start → chờ quản trị chấp nhận; /tram chỉ ở bot Hệ thống, cho người nhận đã được chấp nhận
        if (isTram && botParam === "system" && B!.botRecipient(bot, cid)) {
          const { loadStation, stationSummaryHtml, stationTelegramButtons } = await import("../pay/mbbank/station.js");
          const { loadMbConfig } = await import("../pay/mbbank/poll.js");
          const [st, mc] = await Promise.all([loadStation(db), loadMbConfig(db)]);
          const can = B!.botAllows(bot, cid, fid, String(m.chat.type || ""));
          await sendTo(cid, stationSummaryHtml(st, mc.mode, mc.enabled), [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }], can ? stationTelegramButtons(st) : [], tok).catch(() => {});
        } else await B!.onBotMessage(db, botParam as any, m, bot);
        return res.status(200).json({ ok: true });
      }
      // bot chính: ghi nhận cuộc trò chuyện (để "Kết nối lại" khi webhook đang bật)
      const title = m.chat.title || [m.chat.first_name, m.chat.last_name].filter(Boolean).join(" ") || m.chat.username || "Telegram";
      await ref.set({ lastSeen: { id: cid, title: String(title).slice(0, 120), type: String(m.chat.type || ""), fromId: fid, at: Date.now() } }, { merge: true });
      // v19.3: lệnh /tram — xem trạng thái các máy trạm MB ở nhà (chỉ trả lời đúng cuộc trò chuyện đã kết nối, người có quyền duyệt)
      if (isTram) {
        const ok = !!cfg.chatId && cid === cfg.chatId && (cfg.approverIds.includes(fid) || (m.chat.type === "private" && cid === fid));
        if (ok) {
          const { loadStation, stationSummaryHtml, stationTelegramButtons } = await import("../pay/mbbank/station.js");
          const { loadMbConfig } = await import("../pay/mbbank/poll.js");
          const [st, mc] = await Promise.all([loadStation(db), loadMbConfig(db)]);
          await sendTo(cid, stationSummaryHtml(st, mc.mode, mc.enabled), [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }], stationTelegramButtons(st)).catch(() => {});
        }
      }
      return res.status(200).json({ ok: true });
    }
    const cq = u.callback_query;
    if (!cq?.id) return res.status(200).json({ ok: true });
    const chatId = String(cq.message?.chat?.id ?? "");
    const fromId = String(cq.from?.id ?? "");
    const msgId = Number(cq.message?.message_id || 0);
    const chatType = String(cq.message?.chat?.type || "");
    const ans = (text: string, alert = false) => answerCallback(cq.id, text, alert, tok);
    const edit = (html: string, buttons: any[] = [], callbacks: any[] = []) => editMessage(chatId, msgId, html, buttons, callbacks, tok);
    if (bot) {
      if (!B!.botRecipient(bot, chatId)) { await ans("Cuộc trò chuyện này chưa được quản trị chấp nhận nhận tin.", true); return res.status(200).json({ ok: true }); }
      if (!B!.botAllows(bot, chatId, fromId, chatType)) { await ans("Bạn chưa được quản trị cho quyền bấm nút này.", true); return res.status(200).json({ ok: true }); }
    } else {
      if (!cfg.chatId || chatId !== cfg.chatId) { await ans("Cuộc trò chuyện này không còn kết nối với MedTran.", true); return res.status(200).json({ ok: true }); }
      const allowed = cfg.approverIds.includes(fromId) || (chatType === "private" && chatId === fromId);
      if (!allowed) { await ans("Bạn không có quyền duyệt trên MedTran.", true); return res.status(200).json({ ok: true }); }
    }
    const actorBase = bot ? `${B!.BOT_META[botParam as "money"].name}` : (cfg.connectedBy || "telegram");

    const [op, id, extra] = String(cq.data || "").split(":");
    // v19.3: nút của tin /tram (máy trạm MB ở nhà) — bot chính hoặc bot Hệ thống
    if (["tsw", "tsp", "tsr", "tst"].includes(op)) {
      if (bot && botParam !== "system") { await ans("Nút không hợp lệ."); return res.status(200).json({ ok: true }); }
      const S = await import("../pay/mbbank/station.js");
      const { loadMbConfig } = await import("../pay/mbbank/poll.js");
      const who = [cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(" ") || cq.from?.username || fromId;
      let err = "", done = "Đã cập nhật.";
      if (op !== "tst" && !/^[A-Za-z0-9]{2,40}$/.test(String(id || ""))) err = "Nút không hợp lệ.";
      else if (op === "tsw") { err = await S.makeStationActive(db, id); done = "Đã giao máy này đọc MB."; }
      else if (op === "tsp") { err = await S.setStationPaused(db, id, true); done = "Đã tạm dừng máy này."; }
      else if (op === "tsr") { err = await S.setStationPaused(db, id, false); done = "Đã cho máy này chạy lại."; }
      if (!err && op !== "tst") await writeAdminLog({ actorUid: `telegram:${fromId}`, actorEmail: actorBase, action: "payments",
        summary: `Trạm MB ở nhà (Telegram: ${who}): ${op === "tsw" ? "giao máy đọc MB" : op === "tsp" ? "tạm dừng máy" : "chạy lại máy"} ${id}` }).catch(() => {});
      await ans(err || done, !!err);
      const [st, mc] = await Promise.all([S.loadStation(db), loadMbConfig(db)]);
      await edit(S.stationSummaryHtml(st, mc.mode, mc.enabled), [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }], S.stationTelegramButtons(st)).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    if (bot && botParam !== "approve") { await ans("Nút không hợp lệ."); return res.status(200).json({ ok: true }); }
    // v19.6: nút trên tin xin thêm trang dịch thử (+5/+10/+20/+50, Số khác, Từ chối)
    {
      const T = await import("../trial/trialRequests.js");
      if (T.TRIAL_OPS.includes(op)) {
        const parts = String(cq.data || "").split(":");
        const who = [cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(" ") || cq.from?.username || fromId;
        await T.handleTrialCallback({
          db, tok, key, chatId, msgId, fromId, who, actorBase, ans, edit,
          log: (summary, uid, email) => writeAdminLog({ actorUid: `telegram:${fromId}`, actorEmail: actorBase, action: "trial-requests", summary, targetUid: uid, targetEmail: email }).then(() => undefined, () => undefined),
        }, op, String(parts[1] || ""), String(parts[2] || ""), String(parts[3] || ""));
        return res.status(200).json({ ok: true });
      }
    }
    if (!id || !/^[A-Za-z0-9]{3,40}$/.test(id)) { await ans("Nút không hợp lệ."); return res.status(200).json({ ok: true }); }
    const snap = await db.collection("upgradeRequests").doc(id).get();
    if (!snap.exists) { await ans("Yêu cầu không còn tồn tại.", true); await edit(`${tgEsc(cq.message?.text || "")}\n\n<i>Yêu cầu đã bị xoá.</i>`); return res.status(200).json({ ok: true }); }
    const r = snap.data() || {};
    const base = upgradeMessageHtml(r);
    const button = [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=upgrade` }];
    if (r.status !== "pending" && r.status !== "awaiting") {
      await ans("Yêu cầu này đã được xử lý.", true);
      await edit(`${base}\n\n${r.status === "approved" ? "✅ <b>Đã duyệt</b>" : r.status === "closed" ? "📁 <b>Đã đóng</b>" : "❌ <b>Đã từ chối</b>"}${r.decidedBy || r.closedBy ? ` · ${tgEsc(r.decidedBy || r.closedBy)}` : ""}`);
      return res.status(200).json({ ok: true });
    }
    if (op === "ap") {
      await ans("Bấm Xác nhận để duyệt.");
      await edit(`${base}\n\n<b>Duyệt yêu cầu này?</b>${r.mode && r.mode !== "transfer" ? " (chưa chuyển khoản)" : " Kiểm tra tiền đã về tài khoản."}`, [],
        [[{ text: "✅ Xác nhận duyệt", data: `ac:${id}` }, { text: "↩ Huỷ", data: `cx:${id}` }]]);
    } else if (op === "rj") {
      await ans("Chọn lý do từ chối.");
      await edit(`${base}\n\n<b>Chọn lý do từ chối</b> (người dùng sẽ thấy lý do này):`, button,
        [...REJECT_PRESETS.map((t, n) => [{ text: t, data: `rr:${id}:${n}` }]), [{ text: "↩ Huỷ", data: `cx:${id}` }]]);
    } else if (op === "cx") {
      await ans("Đã huỷ.");
      await edit(base, button, decisionButtons(id));
    } else if (op === "ac" || op === "rr") {
      const decision = op === "ac" ? "approve" : "reject";
      const reason = op === "rr" ? (REJECT_PRESETS[Number(extra)] || REJECT_PRESETS[0]) : "";
      const who = [cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(" ") || cq.from?.username || fromId;
      const actorEmail = `${actorBase} (Telegram: ${who})`;
      try {
        const result = await decideUpgrade(db, id, decision, reason, { uid: `telegram:${fromId}`, email: actorEmail }, { skipKey: `${key}:${chatId}` });
        await writeAdminLog({
          actorUid: `telegram:${fromId}`, actorEmail: actorBase, action: "upgrade-requests",
          summary: `${decision === "approve" ? "Duyệt" : "Từ chối"} trên Telegram (${who}) yêu cầu của ${r.email}: ${PKG_LABEL[r.pkg as Pkg] || r.pkg}, ${periodLabel(r.pkg, r.period)}${decision === "approve" ? ` → ${result.outcome}` : ` · lý do: ${reason}`}`,
          targetUid: String(r.uid || ""), targetEmail: String(r.email || ""),
        });
        await ans(decision === "approve" ? "Đã duyệt. Người dùng đã được thông báo." : "Đã từ chối. Người dùng đã được thông báo.");
        await edit(`${base}\n\n${decision === "approve" ? `✅ <b>Đã duyệt</b> · ${tgEsc(result.outcome)}` : `❌ <b>Đã từ chối</b> · ${tgEsc(reason)}`}\n${tgEsc(who)} · ${vnTime()}`);
      } catch (e: any) {
        await ans(String(e?.error || e?.message || "Không xử lý được."), true);
        await edit(base, button, decisionButtons(id));
      }
    } else {
      await ans("Nút không hợp lệ.");
    }
    return res.status(200).json({ ok: true });
  } catch (e: any) {
    console.error("[tg webhook]", e?.message || e);
    return res.status(200).json({ ok: true }); // luôn 200 để Telegram không gửi lại liên tục
  }
}

/* ------------------------------ Nhắc hết hạn (Vercel Cron ~8:00 sáng mỗi ngày) ------------------------------ */
/**
 * Nhắc từng tài khoản: còn 3, 2, 1 ngày (mỗi ngày một tin) và tin "đã hết hạn" khi vừa hết hạn.
 * Áp dụng cho Level 2–4 (levelExpiresAt) và gói Lưu trữ (cloudStorageExpiresAt).
 * Mã thông báo cố định theo ngày → chạy lại trong ngày không gửi trùng.
 */
export async function expiryReminderHandler(req: any, res: any) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret || String(req.headers?.authorization || "") !== `Bearer ${secret}`) return res.status(401).json({ error: "Unauthorized" });
  try {
    const db = requireAdminDb();
    const now = Date.now();
    const dayStart = vnDayStart(now).getTime();
    const dayKey = new Date(now + 7 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
    const from = Timestamp.fromMillis(now - 26 * 3600_000);  // vừa hết hạn trong ~1 ngày qua
    const to = Timestamp.fromMillis(dayStart + 4 * 86400_000); // hết hạn trước hết ngày thứ 3 tính từ hôm nay
    const dateVN = (ms: number) => new Date(ms).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
    const daysLeft = (ms: number) => Math.max(0, Math.round((vnDayStart(ms).getTime() - dayStart) / 86400_000));
    let sent = 0, expiring = 0, expired = 0;

    const push = async (uid: string, id: string, n: { status: string; title: string; body: string }) => {
      const ref = db.collection("users").doc(uid).collection("notifications").doc(id);
      const snap = await ref.get();
      if (snap.exists) return;
      await ref.set(userNoticeData({ kind: "expiry", ...n }));
      sent++;
    };

    // Level
    const lv = await db.collection("users").where("levelExpiresAt", ">=", from).where("levelExpiresAt", "<", to).get();
    for (const d of lv.docs) {
      const u = d.data() || {};
      const level = Math.min(4, Math.max(1, Math.floor(Number(u.level ?? 1)) || 1));
      if (level <= 1 || u.role === "admin" || u.role === "deputy" || u.isBlocked === true) continue;
      const exp = toMillis(u.levelExpiresAt); if (exp === null) continue;
      const name = PKG_LABEL[`level${level}` as Pkg] || `Level ${level}`;
      if (exp <= now) {
        expired++;
        await push(d.id, `exp-level-${dayKey}`, { status: "expired", title: `${name} đã hết hạn`,
          body: `${name} của bạn đã hết hạn ngày ${dateVN(exp)}; tài khoản về Level 1 (miễn phí, có giới hạn trang mỗi ngày). Dữ liệu không mất. Gia hạn trong cửa sổ Nâng cấp & Lưu trữ.` });
      } else {
        expiring++;
        const left = daysLeft(exp);
        await push(d.id, `exp-level-${dayKey}`, { status: "expiring", title: left <= 0 ? `${name} hết hạn hôm nay` : `${name} còn ${left} ngày`,
          body: `${name} của bạn hết hạn ${left <= 0 ? "hôm nay" : `sau ${left} ngày`} (${dateVN(exp)}). Gia hạn sớm trong cửa sổ Nâng cấp & Lưu trữ để không gián đoạn; thời hạn được cộng dồn.` });
      }
    }
    // Gói Lưu trữ
    const st = await db.collection("users").where("cloudStorageExpiresAt", ">=", from).where("cloudStorageExpiresAt", "<", to).get();
    for (const d of st.docs) {
      const u = d.data() || {};
      if (!u.cloudStorageEnabled || u.role === "admin" || u.role === "deputy" || u.isBlocked === true) continue;
      const exp = toMillis(u.cloudStorageExpiresAt); if (exp === null) continue;
      if (exp <= now) {
        expired++;
        await push(d.id, `exp-storage-${dayKey}`, { status: "expired", title: "Gói Lưu trữ đã hết hạn",
          body: `Gói Lưu trữ bản dịch online đã hết hạn ngày ${dateVN(exp)}. Bản dịch đã lưu vẫn còn; bản dịch mới chỉ lưu trên máy (dùng thử 5 trang online). Gia hạn trong cửa sổ Nâng cấp & Lưu trữ.` });
      } else {
        expiring++;
        const left = daysLeft(exp);
        await push(d.id, `exp-storage-${dayKey}`, { status: "expiring", title: left <= 0 ? "Gói Lưu trữ hết hạn hôm nay" : `Gói Lưu trữ còn ${left} ngày`,
          body: `Gói Lưu trữ bản dịch online hết hạn ${left <= 0 ? "hôm nay" : `sau ${left} ngày`} (${dateVN(exp)}). Gia hạn sớm để bản dịch mới vẫn được lưu lên tài khoản.` });
      }
    }
    return res.status(200).json({ ok: true, sent, expiring, expired });
  } catch (err: any) { return sendApiError(res, err); }
}
