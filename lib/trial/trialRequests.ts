/**
 * v13: Xin thêm trang dịch thử — cho RIÊNG tài khoản gửi yêu cầu, không đổi số trang dịch thử chung trong cài đặt.
 *
 *  POST /api/site { type:'trialRequest', reason, note? } + Bearer
 *      → tạo / gửi lại yêu cầu ở trialRequests/{uid} (mỗi tài khoản một yêu cầu đang chờ), báo người gửi và báo Telegram.
 *  POST /api/admin/trial-requests { uid, decision:'approve', pages } | { uid, decision:'reject', reason }
 *      (quyền "Tài khoản" hoặc "Duyệt nâng hạng"; Level 6 luôn được)
 *      → duyệt: cộng pages vào trialUsage/{uid}.bonusPages, ghi người duyệt vào yêu cầu và nhật ký tài khoản, báo người dùng.
 *      → từ chối: ghi lý do, người xử lý, báo người dùng.
 *  trialRequests/{uid}: chỉ máy chủ ghi; chủ tài khoản và quản trị có quyền đọc (firestore.rules).
 */
import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { notify, notifyEx, sendTo, editMessage, answerCallback, tgCall, tgEsc, vnTime, APP_URL, type SentRef, type TgCallbackButton } from "../notify/telegram.js";
import { userNoticeData } from "../notify/events.js";
import { hasOwnKey, readTrialUsage, trialConfigFrom, bonusOf, MAX_BONUS_PAGES } from "./trial.js";

export const TRIAL_REQUEST_REASONS: Record<string, string> = {
  evaluate: "Cần dịch thêm để đánh giá trước khi cài key",
  key_trouble: "Chưa cài được key Gemini",
  urgent: "Cần dịch gấp cho công việc hoặc học tập",
  other: "Lý do khác",
};
/** Số trang quản trị chọn được mỗi lần duyệt */
export const GRANT_MIN = 1, GRANT_MAX = 100;

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const toMillis = (v: any): number => {
  if (!v) return 0;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  const t = Date.parse(String(v)); return Number.isFinite(t) ? t : 0;
};
const adminButton = [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=trial` }];

/* ------------------------------ Người dùng gửi yêu cầu ------------------------------ */
export async function trialRequestSubmitHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const b = req.body || {};
    const reason = String(b.reason || "");
    if (!TRIAL_REQUEST_REASONS[reason]) return res.status(400).json({ error: "Bạn chọn một lý do giúp MedTran nhé." });
    const note = clean(b.note, 500);
    if (reason === "other" && note.length < 3) return res.status(400).json({ error: "Bạn ghi ngắn lý do vào ô ghi chú giúp MedTran nhé." });

    const db = requireAdminDb();
    const [userSnap, cfgSnap] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("appConfig").doc("settings").get()]);
    if (!userSnap.exists) return res.status(400).json({ error: "Chưa có hồ sơ tài khoản. Bạn tải lại trang rồi thử lại." });
    const u = userSnap.data() || {};
    if (u.isBlocked === true) return res.status(403).json({ error: "Tài khoản đang bị khoá." });
    const cfg = trialConfigFrom(cfgSnap.exists ? cfgSnap.data() : null);
    if (!cfg.enabled) return res.status(400).json({ error: "Chức năng dịch thử đang tắt nên chưa nhận yêu cầu thêm trang." });
    if (await hasOwnKey(db, uid)) return res.status(400).json({ error: "Tài khoản đã có key riêng nên không cần trang dịch thử nữa." });

    const usage = await readTrialUsage(db, uid);
    const total = cfg.pages + usage.bonus;
    const ref = db.collection("trialRequests").doc(uid);
    const now = Date.now();
    const email = String(u.email || decoded.email || "").toLowerCase();
    const name = String(u.displayName || "");
    const out = await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const r: any = s.exists ? s.data() : null;
      if (r?.status === "pending") throw { status: 409, error: "Bạn đã có một yêu cầu đang chờ duyệt. MedTran sẽ báo khi có kết quả." };
      if (r && now - toMillis(r.decidedAt || r.updatedAt) < 10 * 60_000) throw { status: 429, error: "Yêu cầu trước vừa được xử lý. Chờ khoảng mười phút rồi gửi lại nhé." };
      const count = (Number(r?.count) || 0) + 1;
      const data = {
        uid, email, name, reason, reasonLabel: TRIAL_REQUEST_REASONS[reason], note,
        usedPages: usage.pages.length, totalPages: total, bonusBefore: usage.bonus, count,
        status: "pending", grantedPages: FieldValue.delete(), rejectReason: FieldValue.delete(),
        decidedBy: FieldValue.delete(), decidedByUid: FieldValue.delete(), decidedAt: FieldValue.delete(), tgMsgs: FieldValue.delete(),
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(ref, data, { merge: true });
      tx.create(db.collection("users").doc(uid).collection("notifications").doc(), userNoticeData({
        kind: "trial", status: "pending", requestId: uid,
        title: "Đã gửi yêu cầu thêm trang dịch thử",
        body: "Yêu cầu của bạn đã tới quản trị viên MedTran và đang chờ duyệt. Bạn sẽ nhận thông báo tại đây khi có kết quả.",
      }));
      return { count };
    });

    const pendingTotal = (await db.collection("trialRequests").where("status", "==", "pending").count().get().catch(() => null))?.data?.().count;
    const msgData = { email, name, usedPages: usage.pages.length, totalPages: total, bonusBefore: usage.bonus, reasonLabel: TRIAL_REQUEST_REASONS[reason], note, count: out.count, createdAtMs: now };
    // v19.6: tin có nút thêm trang / từ chối ngay trên Telegram (chỉ người nhận có quyền duyệt thấy nút)
    const sent = await notifyEx(db, "trial", trialMessageHtml(msgData, pendingTotal), adminButton, undefined, trialButtons(uid, out.count, usage.bonus));
    await rememberTrialMessages(db, uid, sent);
    return res.status(200).json({ ok: true, status: "pending" });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Tin Telegram của một yêu cầu ------------------------------ */
/** v19.6: số trang chọn nhanh trên Telegram (giống trang quản trị) và lý do từ chối có sẵn */
export const TG_PAGE_PRESETS = [5, 10, 20, 50];
export const TG_REJECT_PRESETS = ["Mời bạn thêm key Gemini miễn phí để dịch tiếp", "Tài khoản đã được thêm trang trước đó", "Chưa rõ nhu cầu, bạn ghi thêm ghi chú rồi gửi lại"];
const UID_RE = /^[A-Za-z0-9]{3,40}$/;
const PROMPT_TTL = 15 * 60_000;

export function trialMessageHtml(r: any, pendingTotal?: number | null) {
  const used = Number(r.usedPages) || 0, total = Number(r.totalPages) || 0, bonus = Number(r.bonusBefore) || 0, count = Number(r.count) || 1;
  const at = Number(r.createdAtMs) || toMillis(r.createdAt) || Date.now();
  return `🧪 <b>Xin thêm trang dịch thử</b>\n${tgEsc(String(r.email || r.uid || ""))}${r.name ? ` (${tgEsc(String(r.name))})` : ""}\n` +
    `Đã dùng <b>${used}/${total}</b> trang${bonus ? ` (đã được thêm ${bonus})` : ""}\n` +
    `Lý do: ${tgEsc(String(r.reasonLabel || TRIAL_REQUEST_REASONS[r.reason] || ""))}\n` + (r.note ? `Ghi chú: ${tgEsc(String(r.note))}\n` : "") +
    `${vnTime(new Date(at))}${count > 1 ? ` · lần gửi thứ ${count}` : ""}${typeof pendingTotal === "number" ? ` · đang chờ: ${pendingTotal}` : ""}`;
}
/** Nút trên tin: +5 +10 +20 +50 (bỏ mức vượt tổng tối đa), Số khác, Từ chối. Dữ liệu nút: <op>:<uid>:<lần gửi>[:<số>] */
export function trialButtons(uid: string, count: number, bonusBefore = 0): TgCallbackButton[][] {
  const room = Math.min(GRANT_MAX, MAX_BONUS_PAGES - (Number(bonusBefore) || 0));
  const quick = TG_PAGE_PRESETS.filter(n => n <= room).map(n => ({ text: `+${n} trang`, data: `tp:${uid}:${count}:${n}` }));
  return [...(quick.length ? [quick] : []),
    [...(room >= GRANT_MIN ? [{ text: "✏️ Số khác", data: `tn:${uid}:${count}` }] : []), { text: "❌ Từ chối", data: `tj:${uid}:${count}` }]];
}
const resultHtml = (r: any, decision: "approve" | "reject", pages: number, after: number, reason: string, who: string) =>
  `${trialMessageHtml(r)}\n\n${decision === "approve" ? `✅ <b>Đã thêm ${pages} trang</b> (tổng trang được thêm ${after})` : `❌ <b>Đã từ chối</b> · ${tgEsc(reason)}`}\n${tgEsc(who)} · ${vnTime()}`;
const doneHtml = (r: any) =>
  `${trialMessageHtml(r)}\n\n${r.status === "approved" ? `✅ <b>Đã thêm ${Number(r.grantedPages) || 0} trang</b>` : "❌ <b>Đã từ chối</b>"}${r.decidedBy ? ` · ${tgEsc(String(r.decidedBy))}` : ""}`;

/** Nhớ các tin có nút của yêu cầu (mọi bot, mọi người nhận) để sửa khi đã xử lý */
export async function rememberTrialMessages(db: any, uid: string, refs: SentRef[]) {
  const ok = refs.filter(r => r && r.m > 0).map(r => ({ b: String(r.b), c: String(r.c), m: Number(r.m) }));
  if (!ok.length) return;
  await db.collection("trialRequests").doc(uid).set({ tgMsgs: FieldValue.arrayUnion(...ok) }, { merge: true }).catch(() => {});
}
async function syncTrialMessages(db: any, refs: any[], html: string, skipKey = "") {
  try {
    if (!refs.length) return;
    const { tokenOf } = await import("../notify/bots.js");
    for (const r of refs.slice(-30)) {
      if (!r?.m || `${r.b}:${r.c}:${r.m}` === skipKey || `${r.b}:${r.c}` === skipKey) continue;
      const tok = await tokenOf(db, String(r.b));
      if (tok === null) continue;
      await editMessage(String(r.c), Number(r.m), html, adminButton, [], tok);
    }
  } catch (e: any) { console.warn("[tg trial sync]", e?.message || e); }
}

/* ------------------------------ Duyệt / từ chối (web và Telegram dùng chung) ------------------------------ */
/**
 * Một giao dịch Firestore: chỉ yêu cầu đang chờ (và đúng lần gửi nếu có) mới được xử lý → bấm hai lần hay hai người cùng bấm thì người sau nhận "đã được xử lý".
 * Sau đó: báo người dùng (chuông), ghi lịch sử tài khoản, báo Telegram kết quả, sửa mọi tin còn nút ở các người nhận khác.
 */
export async function decideTrial(db: any, uid: string, decision: "approve" | "reject", pages: number, reason: string,
  actor: { uid: string; email: string }, opts: { count?: number; skipKey?: string; who?: string } = {}) {
  if (decision === "approve" && !(Number.isInteger(pages) && pages >= GRANT_MIN && pages <= GRANT_MAX)) throw { status: 400, error: `Chọn số trang thêm từ ${GRANT_MIN} đến ${GRANT_MAX}.` };
  if (decision === "reject" && reason.length < 3) throw { status: 400, error: "Nhập lý do từ chối để người dùng biết." };
  const reqRef = db.collection("trialRequests").doc(uid);
  const useRef = db.collection("trialUsage").doc(uid);
  const userRef = db.collection("users").doc(uid);
  const result = await db.runTransaction(async (tx: any) => {
    const [rs, us, ps] = await Promise.all([tx.get(reqRef), tx.get(useRef), tx.get(userRef)]); // đọc hết trước khi ghi
    if (!rs.exists) throw { status: 404, error: "Yêu cầu không còn tồn tại." };
    const r: any = rs.data() || {};
    if (r.status !== "pending") throw { status: 409, error: "Yêu cầu này đã được xử lý.", done: r };
    if (opts.count !== undefined && (Number(r.count) || 1) !== opts.count) throw { status: 409, error: "Tin này thuộc một lần xin trước đó. Dùng tin mới nhất của tài khoản này.", stale: true };
    const decided = { decidedBy: actor.email, decidedByUid: actor.uid, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    if (decision === "reject") {
      tx.update(reqRef, { status: "rejected", rejectReason: reason, ...decided });
      tx.create(userRef.collection("notifications").doc(), userNoticeData({
        kind: "trial", status: "rejected", requestId: uid,
        title: "Yêu cầu thêm trang dịch thử chưa được duyệt",
        body: `Lý do: ${reason}. Bạn có thể thêm key Gemini miễn phí của mình (khoảng 2 phút, xem Hướng dẫn sử dụng) để dịch tiếp mỗi ngày.`,
      }));
      return { r, after: bonusOf(us.exists ? us.data() : null), summary: `Từ chối · lý do: ${reason}` };
    }
    const before = bonusOf(us.exists ? us.data() : null);
    if (before + pages > MAX_BONUS_PAGES) throw { status: 400, error: `Tài khoản này đã được thêm ${before} trang; tổng trang thêm tối đa ${MAX_BONUS_PAGES}.` };
    const after = before + pages;
    tx.set(useRef, { bonusPages: after, bonusUpdatedAt: new Date().toISOString(), bonusUpdatedBy: actor.email }, { merge: true });
    tx.update(reqRef, { status: "approved", grantedPages: pages, bonusAfter: after, ...decided });
    const summary = `Dịch thử: thêm ${pages} trang riêng cho tài khoản (tổng trang được thêm ${after}) · duyệt yêu cầu xin thêm trang`;
    if (ps.exists) {
      tx.create(userRef.collection("history").doc(), { type: "trial", pages, bonusAfter: after, summary, by: actor.uid, byEmail: actor.email, at: FieldValue.serverTimestamp() });
      tx.create(userRef.collection("notifications").doc(), userNoticeData({
        kind: "trial", status: "approved", requestId: uid,
        title: `Bạn được thêm ${pages} trang dịch thử`,
        body: `Quản trị viên đã duyệt yêu cầu: tài khoản của bạn có thêm ${pages} trang dịch thử. Mở tài liệu và bấm dịch như bình thường; nếu chưa thấy số trang mới, tải lại trang.`,
      }));
    }
    return { r, after, summary };
  });
  const r = result.r;
  await notify(db, "trial",
    `${decision === "approve" ? "✅" : "❌"} <b>${decision === "approve" ? `Đã thêm ${pages} trang dịch thử` : "Đã từ chối xin thêm trang dịch thử"}</b>\n` +
    `${tgEsc(String(r.email || uid))}\n${decision === "reject" ? `Lý do: ${tgEsc(reason)}\n` : ""}Người xử lý: ${tgEsc(actor.email)}`, [], opts.skipKey ? opts.skipKey.split(":").slice(0, 2).join(":") : undefined);
  await syncTrialMessages(db, Array.isArray(r.tgMsgs) ? r.tgMsgs : [], resultHtml(r, decision, pages, result.after, reason, opts.who || actor.email), opts.skipKey);
  return result;
}

/* ------------------------------ Quản trị duyệt / từ chối trên web ------------------------------ */
export default async function trialRequestsAdminHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const staff: any = (req as any).staff; // đã kiểm tra quyền ở api/admin/[action].ts
    const actorUid = String(staff?.uid || staff?.user?.uid || "");
    const actorEmail = String(staff?.user?.email || "").toLowerCase();
    if (!actorUid) return res.status(403).json({ error: "Bạn không có quyền quản trị." });
    const b = req.body || {};
    const uid = clean(b.uid, 128);
    const decision: "approve" | "reject" | "" = b.decision === "approve" ? "approve" : b.decision === "reject" ? "reject" : "";
    if (!uid || !decision) return res.status(400).json({ error: "Thiếu yêu cầu hoặc quyết định." });
    const pages = Math.floor(Number(b.pages));
    const reason = clean(b.reason, 300);
    const db = requireAdminDb();
    const result = await decideTrial(db, uid, decision, pages, reason, { uid: actorUid, email: actorEmail });
    req.auditSummary = `${decision === "approve" ? `Duyệt thêm ${pages} trang dịch thử` : "Từ chối xin thêm trang dịch thử"} cho ${result.r.email || uid}${decision === "reject" ? ` · lý do: ${reason}` : ""}`;
    req.auditTargetUid = uid; req.auditTargetEmail = String(result.r.email || "");
    return res.status(200).json({ ok: true, summary: result.summary });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Telegram: nút bấm và trả lời số trang ------------------------------ */
export const TRIAL_OPS = ["tp", "ta", "tn", "tj", "tq", "tx"];
type TgCtx = {
  db: any; tok: string; key: string; chatId: string; msgId: number; fromId: string; who: string; actorBase: string;
  ans: (text: string, alert?: boolean) => Promise<void>; edit: (html: string, buttons?: any[], callbacks?: any[]) => Promise<any>;
  log: (summary: string, uid: string, email: string) => Promise<void>;
};
const confirmRows = (uid: string, count: number, n: number): TgCallbackButton[][] =>
  [[{ text: `✅ Xác nhận thêm ${n} trang`, data: `ta:${uid}:${count}:${n}` }], [{ text: "↩ Huỷ", data: `tx:${uid}:${count}` }]];
const confirmHtml = (r: any, n: number) =>
  `${trialMessageHtml(r)}\n\n<b>Thêm ${n} trang dịch thử cho tài khoản này?</b> Người dùng sẽ nhận thông báo ở chuông.`;

/** Nút trên tin xin thêm trang. Quyền bấm đã được kiểm tra ở webhook. */
export async function handleTrialCallback(c: TgCtx, op: string, uid: string, countRaw: string, nRaw: string) {
  const count = Math.floor(Number(countRaw)) || 0;
  if (!UID_RE.test(uid) || count < 1) { await c.ans("Nút không hợp lệ."); return; }
  const snap = await c.db.collection("trialRequests").doc(uid).get();
  if (!snap.exists) { await c.ans("Yêu cầu không còn tồn tại.", true); await c.edit("🧪 <b>Xin thêm trang dịch thử</b>\n<i>Yêu cầu đã bị xoá.</i>", adminButton); return; }
  const r = snap.data() || {};
  if (r.status !== "pending" || (Number(r.count) || 1) !== count) {
    await c.ans(r.status !== "pending" ? "Yêu cầu này đã được xử lý." : "Tin này thuộc một lần xin trước đó.", true);
    await c.edit(r.status !== "pending" ? doneHtml(r) : `${trialMessageHtml(r)}\n\n<i>Có tin mới hơn cho tài khoản này.</i>`, adminButton);
    return;
  }
  const base = trialMessageHtml(r);
  const n = Math.floor(Number(nRaw));
  if (op === "tp") {
    if (!TG_PAGE_PRESETS.includes(n)) { await c.ans("Nút không hợp lệ."); return; }
    await c.ans("Bấm Xác nhận để thêm trang.");
    await c.edit(confirmHtml(r, n), adminButton, confirmRows(uid, count, n));
  } else if (op === "tx") {
    await c.ans("Đã huỷ.");
    await c.edit(base, adminButton, trialButtons(uid, count, r.bonusBefore));
  } else if (op === "tj") {
    await c.ans("Chọn lý do từ chối.");
    await c.edit(`${base}\n\n<b>Chọn lý do từ chối</b> (người dùng sẽ thấy lý do này):`, adminButton,
      [...TG_REJECT_PRESETS.map((t, i) => [{ text: t, data: `tq:${uid}:${count}:${i}` }]), [{ text: "↩ Huỷ", data: `tx:${uid}:${count}` }]]);
  } else if (op === "tn") {
    // gửi một tin "trả lời bằng số trang"; tin trả lời của chính người bấm sẽ hiện bước xác nhận
    const msg = await tgCall("sendMessage", {
      chat_id: c.chatId, parse_mode: "HTML", disable_web_page_preview: true,
      text: `✏️ <b>Nhập số trang thêm cho ${tgEsc(String(r.email || uid))}</b>\nTrả lời tin này bằng một số từ ${GRANT_MIN} đến ${Math.min(GRANT_MAX, MAX_BONUS_PAGES - (Number(r.bonusBefore) || 0))}, ví dụ 15.`,
      reply_markup: { force_reply: true, input_field_placeholder: "Số trang, ví dụ 15" },
    }, 8000, c.tok).catch(() => null);
    const pm = Number(msg?.message_id || 0);
    if (!pm) { await c.ans("Không gửi được tin nhập số. Bạn thử lại.", true); return; }
    await c.db.collection("tgPrompts").doc(`${c.key}_${c.chatId}_${pm}`).set({ kind: "trialPages", uid, count, fromId: c.fromId, at: Date.now() });
    await c.ans("Trả lời tin vừa hiện bằng số trang.");
  } else if (op === "ta" || op === "tq") {
    const decision = op === "ta" ? "approve" : "reject";
    const reason = op === "tq" ? (TG_REJECT_PRESETS[n] || TG_REJECT_PRESETS[0]) : "";
    const pages = op === "ta" ? n : 0;
    try {
      const result = await decideTrial(c.db, uid, decision, pages, reason,
        { uid: `telegram:${c.fromId}`, email: `${c.actorBase} (Telegram: ${c.who})` },
        { count, skipKey: `${c.key}:${c.chatId}:${c.msgId}`, who: c.who });
      await c.log(`${decision === "approve" ? `Duyệt thêm ${pages} trang dịch thử` : "Từ chối xin thêm trang dịch thử"} trên Telegram (${c.who}) cho ${r.email || uid}${decision === "reject" ? ` · lý do: ${reason}` : ""}`, uid, String(r.email || ""));
      await c.ans(decision === "approve" ? `Đã thêm ${pages} trang. Người dùng đã được thông báo.` : "Đã từ chối. Người dùng đã được thông báo.");
      await c.edit(resultHtml(r, decision, pages, result.after, reason, c.who), adminButton);
    } catch (e: any) {
      await c.ans(String(e?.error || e?.message || "Không xử lý được."), true);
      if (e?.done) await c.edit(doneHtml(e.done), adminButton);
      else await c.edit(base, adminButton, trialButtons(uid, count, r.bonusBefore));
    }
  } else await c.ans("Nút không hợp lệ.");
}

/**
 * Tin nhắn trả lời tin "Nhập số trang". Trả true nếu đã xử lý (là câu trả lời cho một tin nhập số của MedTran).
 * canAct: người gửi có quyền duyệt ở cuộc trò chuyện này không (webhook tính sẵn).
 */
export async function handleTrialReply(db: any, tok: string, key: string, m: any, canAct: boolean): Promise<boolean> {
  const rt = m?.reply_to_message;
  if (!rt?.message_id || rt?.from?.is_bot !== true) return false;
  const chatId = String(m.chat?.id ?? ""), fromId = String(m.from?.id ?? "");
  const pref = db.collection("tgPrompts").doc(`${key}_${chatId}_${Number(rt.message_id)}`);
  const ps = await pref.get();
  if (!ps.exists) return false;
  const p = ps.data() || {};
  if (p.kind !== "trialPages") return false;
  if (Date.now() - (Number(p.at) || 0) > PROMPT_TTL) {
    await pref.delete().catch(() => {});
    await sendTo(chatId, "Tin nhập số đã quá 15 phút. Bấm lại ✏️ Số khác trên tin xin thêm trang.", [], [], tok).catch(() => {});
    return true;
  }
  if (!canAct || String(p.fromId) !== fromId) return true; // chỉ người đã bấm Số khác (và còn quyền) mới nhập được; người khác: im lặng
  const text = String(m.text || "").trim();
  const n = /^\+?\d{1,4}$/.test(text) ? Number(text.replace("+", "")) : NaN;
  const snap = await db.collection("trialRequests").doc(String(p.uid)).get();
  const r = snap.exists ? snap.data() || {} : null;
  if (!r || r.status !== "pending" || (Number(r.count) || 1) !== Number(p.count)) {
    await pref.delete().catch(() => {});
    await sendTo(chatId, r ? (r.status !== "pending" ? "Yêu cầu này đã được xử lý." : "Có tin mới hơn cho tài khoản này.") : "Yêu cầu không còn tồn tại.", [], [], tok).catch(() => {});
    return true;
  }
  const room = Math.min(GRANT_MAX, MAX_BONUS_PAGES - (Number(r.bonusBefore) || 0));
  if (!(Number.isInteger(n) && n >= GRANT_MIN && n <= room)) {
    await sendTo(chatId, `Chưa hiểu số trang. Trả lời lại tin nhập số bằng một số từ ${GRANT_MIN} đến ${room}.`, [], [], tok).catch(() => {});
    return true;
  }
  await pref.delete().catch(() => {});
  const msg = await sendTo(chatId, confirmHtml(r, n), adminButton, confirmRows(String(p.uid), Number(p.count), n), tok).catch(() => null);
  if (msg?.message_id) await rememberTrialMessages(db, String(p.uid), [{ b: key, c: chatId, m: Number(msg.message_id) }]);
  return true;
}
