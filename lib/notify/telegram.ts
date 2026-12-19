/**
 * v12.5: Thông báo cho quản trị qua bot Telegram.
 *
 * - Mã bot: biến môi trường TELEGRAM_BOT_TOKEN (chỉ ở máy chủ; không bao giờ trả về trình duyệt, không ghi log).
 * - Cuộc trò chuyện nhận tin + bật/tắt từng loại: Firestore notifyConfig/main (chỉ máy chủ đọc/ghi; quy tắc chặn trình duyệt).
 * - Mọi lỗi gửi Telegram đều nuốt (không làm hỏng việc chính như đăng ký, gửi liên hệ…), chờ tối đa 5 giây.
 */
// v16: thêm "promo" (có người dùng mã khuyến mại cấp quyền)
// v14: tách nút riêng cho đơn Hỗ trợ lấy key, xin thêm trang dịch thử, tiền về SePay, kết quả duyệt; thêm kho key cấp, thu hồi key, tài khoản
// v19.4: thêm "station" (trạm MB ở nhà, lỗi đọc MB) — trước đây đi chung "payment"
export type NotifyEvent = "signup" | "upgrade" | "contact" | "feedback" | "daily" | "pagereport"
  | "keyorder" | "trial" | "payment" | "decision" | "keystock" | "keyrevoke" | "account" | "promo" | "station";
export interface NotifyConfig {
  chatId: string;
  chatTitle: string;
  events: Record<NotifyEvent, boolean>;
  connectedAt?: string;
  connectedBy?: string;
  /** Telegram user id được bấm Duyệt / Từ chối (người đã nhắn để kết nối) */
  approverIds: string[];
  webhook: boolean;
}
export const DEFAULT_EVENTS: Record<NotifyEvent, boolean> = {
  signup: true, upgrade: true, contact: true, feedback: true, daily: true, pagereport: true,
  keyorder: true, trial: true, payment: true, decision: true, keystock: true, keyrevoke: true, account: true, promo: true, station: true,
};
export const APP_URL = (process.env.APP_BASE_URL || "https://www.medtran.top").replace(/\/+$/, "");

const token = () => String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
export const telegramTokenSet = () => /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token());

/** Ẩn mã bot (bot chính và bot riêng đang dùng) trong mọi chuỗi lỗi trước khi ghi log / trả về */
export const hideToken = (s: string, extra = "") => { let out = s; for (const t of [token(), extra]) if (t) out = out.split(t).join("[bot-token]"); return out; };

export const tgEsc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function normalizeNotify(raw: any): NotifyConfig {
  const ev = raw?.events || {};
  const events = { ...DEFAULT_EVENTS };
  (Object.keys(DEFAULT_EVENTS) as NotifyEvent[]).forEach(k => { if (typeof ev[k] === "boolean") events[k] = ev[k]; });
  return {
    chatId: /^-?\d{3,20}$/.test(String(raw?.chatId || "")) ? String(raw.chatId) : "",
    chatTitle: String(raw?.chatTitle || "").slice(0, 120),
    events,
    connectedAt: raw?.connectedAt ? String(raw.connectedAt) : undefined,
    connectedBy: raw?.connectedBy ? String(raw.connectedBy) : undefined,
    approverIds: Array.isArray(raw?.approverIds) ? raw.approverIds.map(String).filter((x: string) => /^\d{3,20}$/.test(x)).slice(0, 10) : [],
    webhook: raw?.webhook === true,
  };
}

let cfgCache: { at: number; cfg: NotifyConfig } | null = null;
export const clearNotifyCache = () => { cfgCache = null; };
export async function loadNotifyConfig(db: any): Promise<NotifyConfig> {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache.cfg;
  const snap = await db.collection("notifyConfig").doc("main").get();
  const cfg = normalizeNotify(snap.exists ? snap.data() : null);
  cfgCache = { at: Date.now(), cfg };
  return cfg;
}

/** v19.4: tok = mã của một bot riêng (4 bot MedTran); bỏ trống = bot chính TELEGRAM_BOT_TOKEN */
export async function tgCall(method: string, body: any, timeoutMs = 5000, tok = ""): Promise<any> {
  const t = tok || token();
  if (!t) throw new Error("Chưa đặt TELEGRAM_BOT_TOKEN trên máy chủ.");
  const hide = (x: string) => hideToken(x, t);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal,
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j?.ok) throw new Error(hide(String(j?.description || `Telegram HTTP ${r.status}`)));
    return j.result;
  } catch (e: any) {
    throw new Error(hide(e?.name === "AbortError" ? "Telegram không phản hồi (quá 5 giây)." : String(e?.message || e)));
  } finally { clearTimeout(timer); }
}

export type TgButton = { text: string; url: string };
/** Một tin đã gửi: bot ("main" = bot chính, hoặc money/approve/system/pro), cuộc trò chuyện, mã tin — để sửa tin sau khi duyệt */
export type SentRef = { b: string; c: string; m: number };

/** Gửi một tin vào cuộc trò chuyện đã kết nối. Trả true nếu gửi được. Không bao giờ ném lỗi. */
export async function notify(db: any, event: NotifyEvent, html: string, buttons: TgButton[] = [], skipKey?: string, callbacks?: TgCallbackButton[]): Promise<boolean> {
  return (await notifyEx(db, event, html, buttons, skipKey, callbacks)).length > 0;
}

/**
 * v19.4: gửi theo loại việc. Bot riêng của loại đó (Tiền về, Duyệt đơn, Hệ thống, Chuyên môn) đã có mã và có người nhận → gửi tới
 * từng người nhận của bot đó; chưa có → gửi qua bot chính như trước. Bật/tắt từng loại vẫn dùng chung (notifyConfig/main.events).
 * skipKey "<bot>:<chatId>" = bỏ qua cuộc trò chuyện vừa bấm nút. Trả danh sách tin đã gửi. Không bao giờ ném lỗi.
 */
export async function notifyEx(db: any, event: NotifyEvent, html: string, buttons: TgButton[] = [], skipKey?: string, callbacks?: TgCallbackButton[]): Promise<SentRef[]> {
  const out: SentRef[] = [];
  try {
    const cfg = await loadNotifyConfig(db);
    if (!cfg.events[event]) return out;
    const { routeFor } = await import("./bots.js");
    const route = await routeFor(db, event).catch(() => null);
    if (route) {
      for (const r of route.recipients) {
        if (skipKey && skipKey === `${route.bot}:${r.chatId}`) continue;
        try {
          const msg = await sendTo(r.chatId, html, buttons, route.webhook && r.approve ? (callbacks || []) : [], route.token);
          out.push({ b: route.bot, c: r.chatId, m: Number(msg?.message_id || 0) });
        } catch (e: any) { console.warn(`[notify:${event}:${route.bot}]`, hideToken(String(e?.message || e), route.token)); }
      }
      return out;
    }
    if (!telegramTokenSet()) return out;
    if (!cfg.chatId || (skipKey && (skipKey === `main:${cfg.chatId}` || skipKey === cfg.chatId))) return out;
    const msg = await sendTo(cfg.chatId, html, buttons, cfg.webhook ? (callbacks || []) : []); // nút Duyệt chỉ hiện khi webhook đã bật
    out.push({ b: "main", c: cfg.chatId, m: Number(msg?.message_id || 0) });
  } catch (e: any) {
    console.warn(`[notify:${event}]`, hideToken(String(e?.message || e)));
  }
  return out;
}

export type TgCallbackButton = { text: string; data: string };
type CbRows = TgCallbackButton[] | TgCallbackButton[][];
const keyboard = (buttons: TgButton[] = [], callbacks: CbRows = []) => {
  const rows: any[] = [];
  const cbRows: TgCallbackButton[][] = callbacks.length && Array.isArray(callbacks[0]) ? (callbacks as TgCallbackButton[][]) : callbacks.length ? [callbacks as TgCallbackButton[]] : [];
  cbRows.forEach(r => rows.push(r.map(c => ({ text: c.text, callback_data: c.data.slice(0, 64) }))));
  if (buttons.length) rows.push(buttons.map(b => ({ text: b.text, url: b.url })));
  return rows.length ? { reply_markup: { inline_keyboard: rows } } : {};
};

export async function sendTo(chatId: string, html: string, buttons: TgButton[] = [], callbacks: CbRows = [], tok = "") {
  return tgCall("sendMessage", {
    chat_id: chatId,
    text: html.slice(0, 4000),
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...keyboard(buttons, callbacks),
  }, 5000, tok);
}

/* ---------- v12.5.3: duyệt ngay trên Telegram (webhook + nút bấm) ---------- */
import { createHash } from "node:crypto";
/** Chuỗi bí mật Telegram gửi kèm mỗi webhook (header X-Telegram-Bot-Api-Secret-Token) — suy ra từ mã bot, không cần biến môi trường thêm */
export const webhookSecret = () => createHash("sha256").update(`medtran-webhook|${token()}`).digest("hex").slice(0, 48);
export const webhookUrl = () => `${APP_URL}/api/site?tg=webhook`;
export async function setWebhook() {
  return tgCall("setWebhook", { url: webhookUrl(), secret_token: webhookSecret(), allowed_updates: ["callback_query", "message"], drop_pending_updates: true }, 8000);
}
export async function deleteWebhook() { return tgCall("deleteWebhook", { drop_pending_updates: false }, 8000); }
export async function answerCallback(id: string, text: string, alert = false, tok = "") {
  try { await tgCall("answerCallbackQuery", { callback_query_id: id, text: text.slice(0, 190), show_alert: alert }, 5000, tok); } catch { /* */ }
}
export async function editMessage(chatId: string | number, messageId: number, html: string, buttons: TgButton[] = [], callbacks: CbRows = [], tok = "") {
  try {
    await tgCall("editMessageText", { chat_id: chatId, message_id: messageId, text: html.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true, ...keyboard(buttons, callbacks) }, 5000, tok);
  } catch (e: any) { console.warn("[tg edit]", hideToken(String(e?.message || e), tok)); }
}

/** Tìm cuộc trò chuyện gần nhất đã nhắn cho bot (riêng hoặc nhóm có bot). */
export async function findLatestChat(): Promise<{ id: string; title: string; type: string; fromId: string } | null> {
  const updates: any[] = await tgCall("getUpdates", { limit: 50, allowed_updates: ["message", "my_chat_member", "channel_post"] }, 8000);
  for (let i = updates.length - 1; i >= 0; i--) {
    const u = updates[i];
    const chat = u?.message?.chat || u?.my_chat_member?.chat || u?.channel_post?.chat;
    const from = u?.message?.from || u?.my_chat_member?.from;
    if (chat?.id !== undefined) {
      const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "Telegram";
      return { id: String(chat.id), title: String(title).slice(0, 120), type: String(chat.type || ""), fromId: from?.id !== undefined ? String(from.id) : "" };
    }
  }
  return null;
}

export async function botInfo(): Promise<{ username: string; name: string } | null> {
  try { const me = await tgCall("getMe", {}); return { username: String(me?.username || ""), name: String(me?.first_name || "") }; }
  catch { return null; }
}

export const vnTime = (d: Date = new Date()) =>
  d.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });
export const vnd = (n: number) => `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString("vi-VN")}đ`;

/* ---------- v12.18: gửi ảnh (báo lỗi trang) ---------- */
/** Gửi 1–10 ảnh JPEG (Buffer) thành 1 album, chú thích HTML ở ảnh đầu. Không bao giờ ném lỗi; trả true nếu gửi được. */
export async function notifyPhotos(db: any, event: NotifyEvent, photos: Buffer[], captionHtml: string, buttons: TgButton[] = []): Promise<boolean> {
  try {
    if (!photos.length) return false;
    const cfg = await loadNotifyConfig(db);
    if (!cfg.events[event]) return false;
    const { routeFor } = await import("./bots.js");
    const route = await routeFor(db, event).catch(() => null);
    const targets: Array<{ chatId: string; tok: string }> = route
      ? route.recipients.map(r => ({ chatId: r.chatId, tok: route.token }))
      : (telegramTokenSet() && cfg.chatId ? [{ chatId: cfg.chatId, tok: token() }] : []);
    let sent = false;
    for (const tgt of targets) {
      try {
        const fd = new FormData();
        fd.append("chat_id", tgt.chatId);
        const media = photos.slice(0, 10).map((_, i) => ({ type: "photo", media: `attach://p${i}`, ...(i === 0 ? { caption: captionHtml.slice(0, 1000), parse_mode: "HTML" } : {}) }));
        fd.append("media", JSON.stringify(media));
        photos.slice(0, 10).forEach((b, i) => fd.append(`p${i}`, new Blob([new Uint8Array(b)], { type: "image/jpeg" }), `p${i}.jpg`));
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(`https://api.telegram.org/bot${tgt.tok}/sendMediaGroup`, { method: "POST", body: fd, signal: ctl.signal });
          const j: any = await r.json().catch(() => ({}));
          if (!r.ok || !j?.ok) throw new Error(String(j?.description || `Telegram HTTP ${r.status}`));
        } finally { clearTimeout(timer); }
        if (buttons.length) await sendTo(tgt.chatId, captionHtml.split("\n")[0] || "Báo lỗi trang", buttons, [], tgt.tok).catch(() => undefined);
        sent = true;
      } catch (e: any) { console.warn(`[notify:${event}:photos]`, hideToken(String(e?.message || e), tgt.tok)); }
    }
    return sent;
  } catch (e: any) {
    console.warn(`[notify:${event}:photos]`, hideToken(String(e?.message || e)));
    return false;
  }
}
