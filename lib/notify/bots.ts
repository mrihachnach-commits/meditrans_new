import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { bankSecret, secretOk, seal, unseal, fingerprint } from "../pay/mbbank/cred.js";
import { tgCall, sendTo, hideToken, tgEsc, vnTime, APP_URL, type NotifyEvent } from "./telegram.js";

/**
 * v19.4: tách Telegram thành 4 bot riêng theo loại việc, mỗi bot nhiều người nhận.
 *
 *  - MeT Tiền về    (money):   từng khoản tiền vào và kết quả khớp đơn
 *  - MeT Duyệt đơn  (approve): đơn chờ duyệt có nút Duyệt / Từ chối, kết quả duyệt, xin thêm trang dịch thử
 *  - MeT Hệ thống   (system):  trạm MB ở nhà, lệnh /tram, lỗi đọc MB, kho key cấp sắp hết, tổng kết cuối ngày
 *  - MeT Chuyên môn (pro):    tài khoản mới, xoá/khôi phục tài khoản, mã khuyến mại, thu hồi key, liên hệ, góp ý, báo lỗi trang dịch
 *
 * Mã bot do quản trị dán ở Quản trị → Thông báo Telegram; máy chủ mã hoá AES-256-GCM bằng khoá suy ra từ BANK_SECRET
 * (giống tài khoản MB) rồi lưu ở notifyConfig/bots — bộ sưu tập chỉ máy chủ đọc/ghi. Mã không bao giờ trả về trình duyệt.
 * Người nhận: ai muốn nhận tin nhắn /start (kèm mã liên kết ngắn) cho bot → hiện ở mục "Chờ chấp nhận" → quản trị bấm Chấp nhận.
 * Bot nào chưa có mã hoặc chưa có người nhận → tin loại đó vẫn đi qua bot chính (TELEGRAM_BOT_TOKEN) như trước.
 * Webhook của mỗi bot: /api/site?tg=webhook&bot=<id>, kiểm tra chuỗi bí mật riêng (suy ra từ mã của chính bot đó).
 */

export type BotId = "money" | "approve" | "system" | "pro";
export const BOT_IDS: BotId[] = ["money", "approve", "system", "pro"];
export const isBotId = (v: unknown): v is BotId => BOT_IDS.includes(v as BotId);

export const BOT_META: Record<BotId, { name: string; username: string; about: string; short: string; control: string }> = {
  money: {
    name: "MeT Tiền về", username: "MedTranTienVeBot",
    short: "Báo tiền vào tài khoản nhận tiền MedTran.",
    about: "Bot nội bộ của MedTran: báo từng khoản tiền vào tài khoản nhận tiền nâng cấp và kết quả khớp đơn. Chỉ người được quản trị chấp nhận mới nhận tin.",
    control: "",
  },
  approve: {
    name: "MeT Duyệt đơn", username: "MedTranDuyetDonBot",
    short: "Duyệt đơn nâng cấp MedTran.",
    about: "Bot nội bộ của MedTran: đơn chờ duyệt có nút Duyệt / Từ chối, xin thêm trang dịch thử có nút chọn số trang, và kết quả duyệt. Chỉ người được quản trị chấp nhận mới nhận tin.",
    control: "Được bấm Duyệt / Từ chối",
  },
  system: {
    name: "MeT Hệ thống", username: "MedTranHeThongBot",
    short: "Trạng thái hệ thống MedTran.",
    about: "Bot nội bộ của MedTran: trạm MB ở nhà (lệnh /tram), lỗi đọc ngân hàng, kho key cấp, tổng kết cuối ngày. Chỉ người được quản trị chấp nhận mới nhận tin.",
    control: "Được bấm nút điều khiển trạm",
  },
  pro: {
    name: "MeT Chuyên môn", username: "MedTranChuyenMonBot",
    short: "Tài khoản và dịch thuật MedTran.",
    about: "Bot nội bộ của MedTran: tài khoản mới, xoá hay khôi phục tài khoản, mã khuyến mại, liên hệ, góp ý và báo lỗi trang dịch. Chỉ người được quản trị chấp nhận mới nhận tin.",
    control: "",
  },
};

export const EVENT_BOT: Record<NotifyEvent, BotId> = {
  payment: "money",
  upgrade: "approve", keyorder: "approve", decision: "approve", trial: "approve",
  station: "system", keystock: "system", daily: "system",
  signup: "pro", account: "pro", promo: "pro", keyrevoke: "pro", contact: "pro", feedback: "pro", pagereport: "pro",
};

export interface BotRecipient { chatId: string; title: string; type: string; userId: string; approve: boolean; addedAt: string; addedBy: string }
export interface BotPending { chatId: string; title: string; type: string; userId: string; username: string; at: number; codeOk: boolean }
export interface BotCfg {
  id: BotId; tokenSet: boolean; token: string; issue: "" | "nosecret" | "badsecret";
  username: string; botName: string; savedAt: string; savedBy: string;
  webhook: boolean; webhookError: string; code: string;
  recipients: BotRecipient[]; pending: BotPending[];
}

const MAX_RECIPIENTS = 10, MAX_PENDING = 10;
const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const aad = (id: BotId) => Buffer.from(`medtran:notifyConfig/bots:${id}:v1`);
const ref = (db: any) => db.collection("notifyConfig").doc("bots");
const clip = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
const chatOk = (v: unknown) => /^-?\d{3,20}$/.test(String(v ?? ""));
const newCode = () => `MT${randomInt(1000, 10000)}`;

function normRec(x: any): BotRecipient | null {
  if (!chatOk(x?.chatId)) return null;
  return { chatId: String(x.chatId), title: clip(x.title, 80), type: clip(x.type, 20), userId: /^\d{3,20}$/.test(String(x.userId || "")) ? String(x.userId) : "",
    approve: x.approve === true, addedAt: clip(x.addedAt, 40), addedBy: clip(x.addedBy, 120) };
}
function normPend(x: any): BotPending | null {
  if (!chatOk(x?.chatId)) return null;
  return { chatId: String(x.chatId), title: clip(x.title, 80), type: clip(x.type, 20), userId: /^\d{3,20}$/.test(String(x.userId || "")) ? String(x.userId) : "",
    username: clip(x.username, 40), at: Number(x.at) || 0, codeOk: x.codeOk === true };
}

function normBot(id: BotId, raw: any): BotCfg {
  let token = "", issue: BotCfg["issue"] = "";
  if (raw?.box) {
    if (!secretOk()) issue = "nosecret";
    else {
      const secret = bankSecret();
      const v = raw.fp && raw.fp !== fingerprint(secret) ? null : unseal<{ t: string }>(raw.box, secret, aad(id));
      if (v && TOKEN_RE.test(String(v.t || ""))) token = String(v.t); else issue = "badsecret";
    }
  }
  const recipients = (Array.isArray(raw?.recipients) ? raw.recipients : []).map(normRec).filter(Boolean).slice(0, MAX_RECIPIENTS) as BotRecipient[];
  const pending = (Array.isArray(raw?.pending) ? raw.pending : []).map(normPend).filter(Boolean).slice(0, MAX_PENDING) as BotPending[];
  return {
    id, tokenSet: !!token, token, issue, username: clip(raw?.username, 40), botName: clip(raw?.botName, 80),
    savedAt: clip(raw?.savedAt, 40), savedBy: clip(raw?.savedBy, 120), webhook: raw?.webhook === true, webhookError: clip(raw?.webhookError, 200),
    code: /^MT\d{4}$/.test(String(raw?.code || "")) ? String(raw.code) : "", recipients, pending,
  };
}

let cache: { at: number; bots: Record<BotId, BotCfg> } | null = null;
export const clearBotsCache = () => { cache = null; };
export async function loadBots(db: any, fresh = false): Promise<Record<BotId, BotCfg>> {
  if (!fresh && cache && Date.now() - cache.at < 60_000) return cache.bots;
  const snap = await ref(db).get().catch(() => null);
  const d = snap?.exists ? (snap.data() || {}) : {};
  const bots = Object.fromEntries(BOT_IDS.map(id => [id, normBot(id, d[id])])) as Record<BotId, BotCfg>;
  cache = { at: Date.now(), bots };
  return bots;
}

/** Bot riêng sẽ chở loại tin này (đã có mã và người nhận) — null = đi qua bot chính */
export async function routeFor(db: any, event: NotifyEvent) {
  const id = EVENT_BOT[event];
  if (!id) return null;
  const b = (await loadBots(db))[id];
  if (!b?.token || !b.recipients.length) return null;
  return { bot: id, token: b.token, webhook: b.webhook, recipients: b.recipients };
}
/** "main" hoặc mã bot riêng — hai loại tin cùng đích thì gộp được thành một tin */
export async function routeKey(db: any, event: NotifyEvent): Promise<string> {
  return (await routeFor(db, event).catch(() => null))?.bot || "main";
}
/** Mã bot dùng để sửa / trả lời một tin đã gửi ("main" → bỏ trống = bot chính) */
export async function tokenOf(db: any, b: string): Promise<string | null> {
  if (b === "main") return "";
  if (!isBotId(b)) return null;
  return (await loadBots(db))[b].token || null;
}

export const botWebhookUrl = (id: BotId) => `${APP_URL}/api/site?tg=webhook&bot=${id}`;
export const botWebhookSecret = (id: BotId, token: string) => createHash("sha256").update(`medtran-webhook|${id}|${token}`).digest("hex").slice(0, 48);
export function sameSecretHeader(got: string, want: string) {
  const a = Buffer.from(String(got || "")), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Trạng thái cho trang Quản trị — không có mã bot */
export async function botsStatus(db: any) {
  const bots = await loadBots(db, true);
  return {
    secretOk: secretOk(),
    bots: BOT_IDS.map(id => {
      const b = bots[id];
      return {
        id, name: BOT_META[id].name, suggestedUsername: BOT_META[id].username, about: BOT_META[id].about, control: BOT_META[id].control,
        events: (Object.keys(EVENT_BOT) as NotifyEvent[]).filter(e => EVENT_BOT[e] === id),
        tokenSet: b.tokenSet, issue: b.issue, username: b.username, botName: b.botName, savedAt: b.savedAt, webhook: b.webhook, webhookError: b.webhookError,
        code: b.code, recipients: b.recipients, pending: b.pending.slice().sort((x, y) => Number(y.codeOk) - Number(x.codeOk) || y.at - x.at),
        active: b.tokenSet && b.recipients.length > 0,
      };
    }),
  };
}

async function patchBot(db: any, id: BotId, fn: (raw: any) => any) {
  await db.runTransaction(async (tx: any) => {
    const s = await tx.get(ref(db));
    const d = s.exists ? (s.data() || {}) : {};
    const next = fn({ ...(d[id] || {}) });
    tx.set(ref(db), { [id]: next }, { merge: true });
  });
  clearBotsCache();
}

type Err = { status: number; error: string };
const fail = (status: number, error: string): never => { throw { status, error } as Err; };

/** Lưu mã bot: kiểm tra với Telegram (getMe), mã hoá, bật webhook riêng. */
export async function saveBotToken(db: any, id: BotId, rawToken: string, by: string) {
  const token = String(rawToken || "").trim();
  if (!TOKEN_RE.test(token)) fail(400, "Mã bot không đúng dạng. Mã BotFather gửi có dạng 123456789:AA… (dán nguyên dòng).");
  if (!secretOk()) fail(400, "Máy chủ chưa có BANK_SECRET (ít nhất 24 ký tự) để mã hoá mã bot. Thêm ở Vercel → Settings → Environment Variables rồi Redeploy.");
  if (token === String(process.env.TELEGRAM_BOT_TOKEN || "").trim()) fail(400, "Đây là mã của bot chính đang dùng. Mỗi bot riêng cần một bot mới tạo ở @BotFather.");
  const bots = await loadBots(db, true);
  const dup = BOT_IDS.find(o => o !== id && bots[o].token === token);
  if (dup) fail(400, `Mã này đang dùng cho bot "${BOT_META[dup].name}". Mỗi loại việc cần một bot riêng.`);
  let me: any;
  try { me = await tgCall("getMe", {}, 8000, token); }
  catch (e: any) { fail(400, `Telegram không nhận mã này: ${hideToken(String(e?.message || e), token).slice(0, 160)}`); }
  let webhook = false, webhookError = "";
  try {
    await tgCall("setWebhook", { url: botWebhookUrl(id), secret_token: botWebhookSecret(id, token), allowed_updates: ["callback_query", "message"], drop_pending_updates: true }, 8000, token);
    webhook = true;
  } catch (e: any) { webhookError = hideToken(String(e?.message || e), token).slice(0, 200); }
  const secret = bankSecret();
  await patchBot(db, id, raw => ({
    ...raw, box: seal({ t: token }, secret, aad(id)), fp: fingerprint(secret),
    username: clip(me?.username, 40), botName: clip(me?.first_name, 80), savedAt: new Date().toISOString(), savedBy: by,
    webhook, webhookError, code: /^MT\d{4}$/.test(String(raw.code || "")) ? raw.code : newCode(),
    recipients: Array.isArray(raw.recipients) ? raw.recipients : [], pending: [],
  }));
  return { username: clip(me?.username, 40), webhook, webhookError };
}

export async function clearBotToken(db: any, id: BotId) {
  const b = (await loadBots(db, true))[id];
  if (b.token) { try { await tgCall("deleteWebhook", { drop_pending_updates: true }, 8000, b.token); } catch { /* */ } }
  await patchBot(db, id, () => ({ box: FieldValue.delete(), fp: FieldValue.delete(), username: "", botName: "", webhook: false, webhookError: "", savedAt: "", savedBy: "", pending: [], recipients: [], code: "" }));
}

/** Bật lại webhook (khi lưu mã mà Telegram chưa nhận địa chỉ, hoặc sau khi đổi tên miền) */
export async function resetBotWebhook(db: any, id: BotId) {
  const b = (await loadBots(db, true))[id];
  if (!b.token) fail(400, "Bot này chưa có mã.");
  let webhook = false, webhookError = "";
  try {
    await tgCall("setWebhook", { url: botWebhookUrl(id), secret_token: botWebhookSecret(id, b.token), allowed_updates: ["callback_query", "message"], drop_pending_updates: true }, 8000, b.token);
    webhook = true;
  } catch (e: any) { webhookError = hideToken(String(e?.message || e), b.token).slice(0, 200); }
  await patchBot(db, id, raw => ({ ...raw, webhook, webhookError }));
  if (!webhook) fail(502, `Telegram chưa nhận địa chỉ webhook: ${webhookError}`);
}

export async function newBotCode(db: any, id: BotId) {
  const code = newCode();
  await patchBot(db, id, raw => ({ ...raw, code }));
  return code;
}

export async function acceptRecipient(db: any, id: BotId, chatId: string, approve: boolean, by: string) {
  if (!chatOk(chatId)) fail(400, "Cuộc trò chuyện không hợp lệ.");
  const b = (await loadBots(db, true))[id];
  if (!b.token) fail(400, "Bot này chưa có mã.");
  const p = b.pending.find(x => x.chatId === chatId);
  if (!p) fail(404, "Không còn yêu cầu này. Nhờ người đó nhắn /start cho bot lần nữa.");
  if (b.recipients.length >= MAX_RECIPIENTS && !b.recipients.some(r => r.chatId === chatId)) fail(400, `Mỗi bot nhận tối đa ${MAX_RECIPIENTS} người hoặc nhóm.`);
  const rec: BotRecipient = { chatId, title: p!.title, type: p!.type, userId: p!.userId, approve: !!(approve && BOT_META[id].control), addedAt: new Date().toISOString(), addedBy: by };
  await patchBot(db, id, raw => ({
    ...raw,
    recipients: [...(Array.isArray(raw.recipients) ? raw.recipients : []).filter((r: any) => String(r?.chatId) !== chatId), rec],
    pending: (Array.isArray(raw.pending) ? raw.pending : []).filter((x: any) => String(x?.chatId) !== chatId),
  }));
  try {
    await sendTo(chatId, `✅ <b>Đã kết nối ${tgEsc(BOT_META[id].name)}</b>\nTừ giờ cuộc trò chuyện này nhận tin ${tgEsc(BOT_META[id].short.replace(/\.$/, "").toLowerCase())}.` +
      (rec.approve ? `\nBạn được quyền: ${tgEsc(BOT_META[id].control.toLowerCase())}.` : ""), [], [], b.token);
  } catch { /* người nhận chặn bot: vẫn lưu */ }
  return rec;
}
export async function dismissPending(db: any, id: BotId, chatId: string) {
  await patchBot(db, id, raw => ({ ...raw, pending: (Array.isArray(raw.pending) ? raw.pending : []).filter((x: any) => String(x?.chatId) !== chatId) }));
}
export async function removeRecipient(db: any, id: BotId, chatId: string) {
  const b = (await loadBots(db, true))[id];
  await patchBot(db, id, raw => ({ ...raw, recipients: (Array.isArray(raw.recipients) ? raw.recipients : []).filter((x: any) => String(x?.chatId) !== chatId) }));
  if (b.token) { try { await sendTo(chatId, `Cuộc trò chuyện này đã ngừng nhận tin từ ${tgEsc(BOT_META[id].name)}.`, [], [], b.token); } catch { /* */ } }
}
export async function setRecipientApprove(db: any, id: BotId, chatId: string, approve: boolean) {
  if (approve && !BOT_META[id].control) fail(400, "Bot này không có nút bấm.");
  await patchBot(db, id, raw => ({ ...raw, recipients: (Array.isArray(raw.recipients) ? raw.recipients : []).map((x: any) => String(x?.chatId) === chatId ? { ...x, approve } : x) }));
}

/** Gửi tin thử tới mọi người nhận của bot. Trả số tin đã gửi. */
export async function testBot(db: any, id: BotId) {
  const b = (await loadBots(db, true))[id];
  if (!b.token) fail(400, "Bot này chưa có mã.");
  if (!b.recipients.length) fail(400, "Bot này chưa có người nhận. Nhờ người cần nhận tin nhắn /start cho bot rồi bấm Chấp nhận.");
  let n = 0; const errs: string[] = [];
  for (const r of b.recipients) {
    try { await sendTo(r.chatId, `🔔 Tin thử từ <b>${tgEsc(BOT_META[id].name)}</b> · ${vnTime()}`, [], [], b.token); n++; }
    catch (e: any) { errs.push(`${r.title || r.chatId}: ${hideToken(String(e?.message || e), b.token).slice(0, 80)}`); }
  }
  if (!n) fail(502, `Không gửi được: ${errs.join("; ")}`);
  return { sent: n, failed: errs.length };
}

/** Đặt tên hiển thị và lời giới thiệu chuẩn cho bot (chỉ khi quản trị bấm nút) */
export async function brandBot(db: any, id: BotId) {
  const b = (await loadBots(db, true))[id];
  if (!b.token) fail(400, "Bot này chưa có mã.");
  const m = BOT_META[id];
  try {
    await tgCall("setMyName", { name: m.name }, 8000, b.token);
    await tgCall("setMyDescription", { description: m.about }, 8000, b.token);
    await tgCall("setMyShortDescription", { short_description: m.short }, 8000, b.token);
    if (id === "system") await tgCall("setMyCommands", { commands: [{ command: "tram", description: "Xem trạng thái các máy trạm MB ở nhà" }] }, 8000, b.token).catch(() => undefined);
  } catch (e: any) { fail(502, `Telegram báo lỗi: ${hideToken(String(e?.message || e), b.token).slice(0, 160)}`); }
  await patchBot(db, id, raw => ({ ...raw, botName: m.name }));
}

/** Tin nhắn tới một bot riêng (qua webhook): người lạ → ghi vào "Chờ chấp nhận" và trả lời hướng dẫn. */
export async function onBotMessage(db: any, id: BotId, m: any, b: BotCfg) {
  const chat = m?.chat || {};
  if (!chatOk(chat.id)) return;
  const chatId = String(chat.id);
  const text = String(m.text || "").trim();
  const isStart = /^\/start(@\w+)?\b/i.test(text);
  const hasCode = !!b.code && text.toUpperCase().includes(b.code);
  const known = b.recipients.find(r => r.chatId === chatId);
  if (known) {
    if (isStart) await sendTo(chatId, `Cuộc trò chuyện này đang nhận tin từ ${tgEsc(BOT_META[id].name)}.`, [], [], b.token).catch(() => undefined);
    return;
  }
  if (!isStart && !hasCode) return; // trong nhóm chỉ để ý lệnh /start hoặc mã liên kết
  const title = clip(chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "Telegram", 80);
  const p: BotPending = { chatId, title, type: clip(chat.type, 20), userId: m.from?.id !== undefined ? String(m.from.id) : "", username: clip(m.from?.username || chat.username, 40), at: Date.now(), codeOk: hasCode };
  await patchBot(db, id, raw => {
    const cur = (Array.isArray(raw.pending) ? raw.pending : []).filter((x: any) => String(x?.chatId) !== chatId);
    return { ...raw, pending: [p, ...cur].slice(0, MAX_PENDING) };
  });
  await sendTo(chatId, `👋 Đã nhận yêu cầu nhận tin từ <b>${tgEsc(BOT_META[id].name)}</b>.\nNhờ quản trị viên MedTran mở Quản trị → Thông báo Telegram và bấm <b>Chấp nhận</b> cho "${tgEsc(title)}".` +
    (b.code && !hasCode ? `\nNếu quản trị đưa bạn mã liên kết, gửi mã đó vào đây để dễ nhận ra.` : ""), [], [], b.token).catch(() => undefined);
}

/** Người bấm nút trên một bot riêng có được phép không (đã được chấp nhận và có quyền bấm) */
export function botAllows(b: BotCfg, chatId: string, fromId: string, chatType: string) {
  const r = b.recipients.find(x => x.chatId === chatId);
  if (!r || !r.approve) return false;
  if (chatType === "private") return chatId === fromId;
  return !!r.userId && r.userId === fromId;
}
export const botRecipient = (b: BotCfg, chatId: string) => b.recipients.find(x => x.chatId === chatId) || null;
