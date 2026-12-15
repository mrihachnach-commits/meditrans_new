/**
 * v12.2: trợ lý hướng dẫn sử dụng "MedTran".
 *   GET  /api/assistant            → cấu hình công khai (bật/tắt, lời chào, câu hỏi gợi ý) — không có key hay ghi chú nội bộ
 *   POST /api/assistant { messages:[{role:'user'|'model', text}], where:'landing'|'app' } (+ Bearer token nếu đã đăng nhập)
 *        → luồng SSE: data: {"text": "..."} … data: [DONE]
 * Key: các key Google Gemini trong tài khoản Quản trị viên chính (hoanghiep1296@gmail.com) — chỉ đọc trên máy chủ, không bao giờ trả về.
 * Chống lạm dụng: giới hạn tin/ngày theo tài khoản hoặc theo địa chỉ mạng (băm), giới hạn tổng/ngày, giới hạn mỗi phút, độ dài câu hỏi,
 * số lượt gửi kèm, độ dài trả lời; lời nhắc hệ thống chỉ cho trả lời về cách dùng MedTran.
 * v12.3:
 *   - Lưu hội thoại vào assistantChats/{người hỏi}_{cid} (câu hỏi, câu trả lời, trang, thời điểm) cho Quản trị xem để tối ưu.
 *   - POST { type:'feedback', kind:'rate'|'idea', rating?, text?, contact?, cid?, turn?, page?, where } → lưu vào feedback.
 */
import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, PRIMARY_ADMIN_EMAILS } from "./_utils.js";
import { getAdminApp } from "../lib/firebaseAdmin.js";
import { normalizeAppSettings } from "../src/services/appSettings.js";
import { normalizeAssistant, type AssistantConfig } from "../lib/assistant/config.js";
import { notify, tgEsc } from "../lib/notify/telegram.js";
import { buildSystemPrompt } from "../lib/assistant/knowledge.js";

const KEY_OWNER_EMAIL = (process.env.ASSISTANT_KEY_OWNER_EMAIL || PRIMARY_ADMIN_EMAILS[0] || "hoanghiep1296@gmail.com").toLowerCase();

let cfgCache: { at: number; cfg: AssistantConfig; app: any } | null = null;
async function loadConfig(db: any) {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache;
  const [a, s] = await Promise.all([db.collection("assistantConfig").doc("main").get(), db.collection("appConfig").doc("settings").get()]);
  cfgCache = { at: Date.now(), cfg: normalizeAssistant(a.exists ? a.data() : null), app: normalizeAppSettings(s.exists ? s.data() : null) };
  return cfgCache;
}

let keyCache: { at: number; keys: { id: string; value: string }[] } | null = null;
async function loadKeys(db: any, cfg: AssistantConfig) {
  if (keyCache && Date.now() - keyCache.at < 300_000) return keyCache.keys;
  const owner = await getAuth(getAdminApp()!).getUserByEmail(KEY_OWNER_EMAIL);
  const snap = await db.collection("apiKeys").where("ownerId", "==", owner.uid).get();
  let keys = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }))
    .filter((k: any) => k.engine === "gemini" && k.status !== "disabled" && k.status !== "error" && typeof k.value === "string" && /^(AIza|AQ\.)\S{16,}$/.test(k.value.trim()))
    .map((k: any) => ({ id: k.id, value: k.value.trim() }));
  if (cfg.keyIds.length) keys = keys.filter((k: any) => cfg.keyIds.includes(k.id));
  keyCache = { at: Date.now(), keys };
  return keys;
}

const burst = new Map<string, number[]>();
const burstOk = (id: string) => {
  const now = Date.now();
  if (burst.size > 5000) burst.clear();
  const arr = (burst.get(id) || []).filter((t) => now - t < 60_000);
  arr.push(now); burst.set(id, arr);
  return arr.length <= 6;
};

const vnDay = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const clientIp = (req: any) => String(req.headers?.["x-forwarded-for"] || req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "").split(",")[0].trim();
const hashId = (s: string) => crypto.createHash("sha256").update(`${process.env.ASSISTANT_SALT || process.env.FIREBASE_PROJECT_ID || "medtran"}|${s}`).digest("hex").slice(0, 24);
const scrub = (t: string) => t.replace(/AIza[0-9A-Za-z_\-]{10,}/g, "[đã ẩn]").replace(/AQ\.[0-9A-Za-z_\-.]{10,}/g, "[đã ẩn]").replace(/\b(sk|gsk|sk-or)-[A-Za-z0-9_\-]{10,}/g, "[đã ẩn]");

function sse(res: any) {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  return (obj: any) => res.write(`data: ${obj === "[DONE]" ? "[DONE]" : JSON.stringify(obj)}\n\n`);
}
const quick = (res: any, text: string) => { const w = sse(res); w({ text }); w("[DONE]"); res.end(); };

const CID_RE = /^[A-Za-z0-9]{8,40}$/;
const cleanText = (v: any, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "");
const cleanPage = (v: any) => { const p = cleanText(v, 200); return p.startsWith("/") ? p : ""; };
const chatDocId = (idKey: string, cid: string) => `${crypto.createHash("sha256").update(idKey).digest("hex").slice(0, 10)}_${cid}`;
const MAX_LOG_TURNS = 80;

async function logTurn(db: any, o: { idKey: string; cid: string; uid: string; email: string; where: string; page: string; q: string; a: string; flag?: string }) {
  if (!CID_RE.test(o.cid)) return;
  const ref = db.collection("assistantChats").doc(chatDocId(o.idKey, o.cid));
  const turn: any = { q: scrub(o.q).slice(0, 2000), a: scrub(o.a).slice(0, 6000), at: Date.now(), ...(o.page ? { page: o.page } : {}), ...(o.flag ? { flag: o.flag } : {}) };
  await db.runTransaction(async (tx: any) => {
    const d = await tx.get(ref);
    if (!d.exists) {
      tx.set(ref, {
        cid: o.cid, where: o.where, uid: o.uid || null, email: o.email || null, guest: !o.uid,
        startedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        day: vnDay(), n: 1, firstQ: turn.q.slice(0, 200), lastQ: turn.q.slice(0, 200), turns: [turn], reviewed: false, adminNote: "",
      });
    } else {
      const n = Number(d.data()?.n || 0) + 1;
      tx.update(ref, {
        n, updatedAt: FieldValue.serverTimestamp(), lastQ: turn.q.slice(0, 200),
        ...(n <= MAX_LOG_TURNS ? { turns: FieldValue.arrayUnion(turn) } : {}),
        ...(o.uid && !d.data()?.uid ? { uid: o.uid, email: o.email || null, guest: false } : {}),
      });
    }
  });
}

async function handleFeedback(db: any, req: any, res: any, body: any, cfg: AssistantConfig, ctx: { uid: string; email: string; idKey: string }) {
  if (!cfg.feedback) return res.status(403).json({ error: "Chức năng góp ý đang tắt." });
  const kind = body.kind === "rate" ? "rate" : "idea";
  const rating = body.rating === "up" || body.rating === "down" ? body.rating : "";
  const text = cleanText(body.text, 2000);
  const contact = cleanText(body.contact, 120);
  if (kind === "rate" && !rating) return res.status(400).json({ error: "Thiếu đánh giá." });
  if (kind === "idea" && text.length < 5) return res.status(400).json({ error: "Bạn viết góp ý dài hơn một chút nhé." });
  if (!burstOk(`fb_${ctx.idKey}`)) return res.status(429).json({ error: "Bạn gửi hơi nhanh. Chờ khoảng một phút nhé." });
  const day = vnDay();
  const meRef = db.collection("assistantUsage").doc(`${day}_${ctx.idKey}`);
  const ok = await db.runTransaction(async (tx: any) => {
    const me = await tx.get(meRef);
    const fb = Number(me.data()?.fb || 0);
    if (fb >= cfg.feedbackDailyLimit) return false;
    tx.set(meRef, { fb: fb + 1, day, kind: ctx.uid ? "user" : "guest", at: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  });
  if (!ok) return res.status(429).json({ error: "Hôm nay bạn đã gửi đủ số góp ý. Cảm ơn bạn rất nhiều." });

  const cid = CID_RE.test(String(body.cid || "")) ? String(body.cid) : "";
  const chatId = cid ? chatDocId(ctx.idKey, cid) : "";
  let turnIdx = Number.isInteger(body.turn) && body.turn >= 0 && body.turn < 200 ? body.turn : -1;
  let q = "", a = "";
  if (kind === "rate" && chatId && turnIdx >= 0) {
    try {
      const chat = await db.collection("assistantChats").doc(chatId).get();
      const turns: any[] = chat.exists ? (chat.data()?.turns || []) : [];
      // khớp theo câu hỏi (phòng khi số thứ tự ở trình duyệt lệch với bản lưu)
      const wantQ = cleanText(body.q, 300);
      let idx = turnIdx;
      if (wantQ && !(turns[idx] && String(turns[idx].q || "").startsWith(wantQ.slice(0, 120)))) {
        idx = -1;
        for (let i = turns.length - 1; i >= 0; i--) if (String(turns[i]?.q || "").startsWith(wantQ.slice(0, 120))) { idx = i; break; }
      }
      const t = idx >= 0 ? turns[idx] : null;
      if (t) {
        q = String(t.q || "").slice(0, 500); a = String(t.a || "").slice(0, 1500);
        await chat.ref.update({ [`ratings.${idx}`]: rating, updatedAt: FieldValue.serverTimestamp() });
      }
      turnIdx = idx;
    } catch { /* */ }
  }
  await db.collection("feedback").add({
    kind, rating: rating || null, text: scrub(text), contact, where: body.where === "app" ? "app" : "landing", page: cleanPage(body.page),
    uid: ctx.uid || null, email: ctx.email || null, chatId: chatId || null, turn: turnIdx >= 0 ? turnIdx : null, q, a,
    status: "new", adminNote: "", createdAt: FieldValue.serverTimestamp(),
  });
  if (kind === "idea" || rating === "down") {
    await notify(db, "feedback", kind === "idea"
      ? `💬 <b>Góp ý mới</b> (${body.where === "app" ? "ứng dụng" : "trang web"})\n${tgEsc(ctx.email || "Khách")}${contact ? ` · liên hệ: ${tgEsc(contact)}` : ""}\n\n${tgEsc(scrub(text).slice(0, 1200))}`
      : `👎 <b>Câu trả lời bị chấm "Chưa đúng"</b>\nHỏi: ${tgEsc(q.slice(0, 300))}\nMedTran: ${tgEsc(a.slice(0, 500))}`,
      [{ text: "Xem trong quản trị", url: "https://www.medtran.top/app/?admin=inbox" }]);
  }
  return res.status(200).json({ ok: true });
}

export default async function handler(req: any, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  let db: any;
  try { db = requireAdminDb(); } catch { return res.status(503).json({ error: "Trợ lý tạm thời chưa sẵn sàng." }); }

  if (req.method === "GET") {
    try {
      const { cfg } = await loadConfig(db);
      return res.status(200).json({ name: "MedTran", enabled: cfg.enabled, landing: cfg.enabled && cfg.landing, app: cfg.enabled && cfg.app, feedback: cfg.feedback, logChats: cfg.logChats, welcome: cfg.welcome, suggestions: cfg.suggestions, maxInputChars: cfg.maxInputChars });
    } catch { return res.status(200).json({ enabled: false }); }
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = req.body && typeof req.body === "object" ? req.body : (() => { try { return JSON.parse(String(req.body || "{}")); } catch { return {}; } })();
  const where: "landing" | "app" = body.where === "app" ? "app" : "landing";

  let uid = "", email = "";
  if (String(req.headers?.authorization || "").startsWith("Bearer ")) {
    try { const t: any = await verifyUserToken(req); uid = String(t?.uid || ""); email = String(t?.email || "").toLowerCase().slice(0, 200); } catch { /* coi như khách */ }
  }
  const idKey = uid ? `u_${uid}` : `g_${hashId(clientIp(req) || "unknown")}`;

  let cfg: AssistantConfig, appCfg: any;
  try { ({ cfg, app: appCfg } = await loadConfig(db)); } catch { return res.status(503).json({ error: "Trợ lý tạm thời chưa sẵn sàng." }); }
  if (body.type === "feedback") {
    try { return await handleFeedback(db, req, res, body, cfg, { uid, email, idKey }); }
    catch (e: any) { console.error("[assistant] feedback:", e?.message || e); return res.status(503).json({ error: "Chưa gửi được góp ý, bạn thử lại sau ít phút." }); }
  }
  if (!cfg.enabled || (where === "landing" ? !cfg.landing : !cfg.app)) return res.status(403).json({ error: "Trợ lý MedTran đang tắt." });

  // --- kiểm tra nội dung ---
  const raw = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
  const msgs = raw
    .filter((m: any) => m && (m.role === "user" || m.role === "model") && typeof m.text === "string" && m.text.trim())
    .map((m: any) => ({ role: m.role as "user" | "model", text: String(m.text).trim() }));
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== "user") return res.status(400).json({ error: "Thiếu câu hỏi." });
  if (last.text.length > cfg.maxInputChars) return res.status(400).json({ error: `Câu hỏi dài quá ${cfg.maxInputChars} ký tự. Bạn hỏi ngắn gọn hơn giúp MedTran nhé.` });

  const cid = CID_RE.test(String(body.cid || "")) ? String(body.cid) : "";
  const page = cleanPage(body.page);
  const log = async (q: string, a: string, flag?: string) => {
    if (!cfg.logChats || !cid) return;
    try { await logTurn(db, { idKey, cid, uid, email, where, page, q, a, flag }); } catch (e: any) { console.error("[assistant] log:", e?.message || e); }
  };
  if (!burstOk(idKey)) return res.status(429).json({ error: "Bạn gửi hơi nhanh. Chờ khoảng một phút rồi hỏi tiếp nhé." });

  // người dùng dán key vào khung chat → không gửi lên AI
  if (/AIza[0-9A-Za-z_\-]{20,}|AQ\.[0-9A-Za-z_\-.]{20,}|\bsk-[A-Za-z0-9_\-]{20,}/.test(last.text)) {
    await log(last.text, "(Trả lời tự động: cảnh báo người dùng vừa dán key)", "key");
    return quick(res, "Bạn vừa dán một chuỗi trông giống **key API**. Đừng chia sẻ key ở bất kỳ đâu, kể cả với MedTran. Nên vào Google AI Studio **xoá key đó và tạo key mới**, rồi thêm key mới trong **Quản lý API Keys** của ứng dụng.");
  }

  // --- hạn mức theo ngày (Firestore, dùng chung mọi máy chủ) ---
  const day = vnDay();
  const limit = uid ? cfg.userDailyLimit : cfg.guestDailyLimit;
  try {
    const meRef = db.collection("assistantUsage").doc(`${day}_${idKey}`);
    const allRef = db.collection("assistantUsage").doc(`${day}_all`);
    const verdict = await db.runTransaction(async (tx: any) => {
      const [me, all] = await Promise.all([tx.get(meRef), tx.get(allRef)]);
      const n = Number(me.data()?.n || 0), total = Number(all.data()?.n || 0);
      if (n >= limit) return "me";
      if (total >= cfg.globalDailyLimit) return "all";
      tx.set(meRef, { n: n + 1, day, kind: uid ? "user" : "guest", at: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(allRef, { n: total + 1, day, [where]: FieldValue.increment(1), at: FieldValue.serverTimestamp() }, { merge: true });
      return "ok";
    });
    if (verdict === "me") return res.status(429).json({ error: uid ? "Hôm nay bạn đã hỏi MedTran đủ số lượt. Xem thêm tại trang Hướng dẫn: /huong-dan/ ." : "Hôm nay bạn đã hỏi đủ số lượt dành cho khách. Đăng nhập ứng dụng để hỏi thêm, hoặc xem trang Hướng dẫn: /huong-dan/ ." });
    if (verdict === "all") return res.status(429).json({ error: "Trợ lý MedTran tạm nghỉ vì hôm nay đã quá nhiều câu hỏi. Bạn xem trang Hướng dẫn: /huong-dan/ ." });
  } catch (e: any) {
    console.error("[assistant] usage:", e?.message || e);
    return res.status(503).json({ error: "Trợ lý tạm thời bận, bạn thử lại sau ít phút." });
  }

  // --- gọi AI ---
  let keys: { id: string; value: string }[] = [];
  try { keys = await loadKeys(db, cfg); } catch (e: any) { console.error("[assistant] keys:", e?.message || e); }
  if (!keys.length) return res.status(503).json({ error: "Trợ lý MedTran chưa được cấu hình key. Bạn xem trang Hướng dẫn: /huong-dan/ ." });

  const turns = msgs.slice(-(cfg.maxTurns * 2)).map((m) => ({ role: m.role, parts: [{ text: m.role === "model" ? m.text.slice(0, 2000) : m.text.slice(0, cfg.maxInputChars) }] }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  const systemInstruction = buildSystemPrompt(appCfg, cfg.adminNotes, where);

  const abort = new AbortController();
  res.on?.("close", () => { if (!res.writableEnded) abort.abort(); });
  const start = Math.floor(Math.random() * keys.length);
  let lastErr: any = null;
  for (let i = 0; i < Math.min(keys.length, 3); i++) {
    const k = keys[(start + i) % keys.length];
    try {
      const ai = new GoogleGenAI({ apiKey: k.value });
      const stream = await ai.models.generateContentStream({
        model: cfg.model,
        contents: turns,
        config: { systemInstruction, maxOutputTokens: cfg.maxOutputTokens, temperature: 0.3, abortSignal: abort.signal },
      });
      const write = sse(res);
      let any = false, full = "";
      for await (const chunk of stream) {
        const t = scrub(chunk?.text || "");
        if (t) { any = true; full += t; write({ text: t }); }
      }
      if (!any) { full = "Xin lỗi, MedTran chưa trả lời được câu này. Bạn hỏi lại ngắn gọn hơn, hoặc xem trang Hướng dẫn: /huong-dan/ ."; write({ text: full }); }
      await log(last.text, full, any ? undefined : "empty");
      write("[DONE]");
      return res.end();
    } catch (e: any) {
      lastErr = e;
      if (res.headersSent) { try { res.write(`data: ${JSON.stringify({ error: "Kết nối bị gián đoạn." })}\n\ndata: [DONE]\n\n`); } catch { /* */ } return res.end(); }
      if (abort.signal.aborted) return;
      // key lỗi / hết lượt → thử key khác
    }
  }
  console.error("[assistant] AI:", scrub(String(lastErr?.message || lastErr)).slice(0, 300));
  keyCache = null;
  return res.status(502).json({ error: "Trợ lý MedTran đang quá tải, bạn thử lại sau ít phút." });
}
