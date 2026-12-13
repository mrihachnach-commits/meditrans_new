/**
 * v10.4: giới hạn dùng AI hệ thống theo người dùng, CHIA SẺ giữa mọi instance serverless (Firestore).
 *
 * Tài liệu aiUsage/{uid}:
 *   minuteStart, minuteCount         — số yêu cầu trong cửa sổ 60 giây
 *   day, dayRequests                 — ngày (giờ Việt Nam) và số yêu cầu trong ngày
 *   dayTokens                        — token trong ngày (vào + ra). Lúc bắt đầu cộng TẠM bằng ước tính tối đa (đặt chỗ),
 *                                      lúc xong trừ phần thừa theo số token thật → nhiều yêu cầu song song không vượt hạn mức
 *   dayInputTokens, dayOutputTokens  — token thật (khi nhà cung cấp trả usage; không có thì theo ước tính)
 *   inflight, inflightAt             — số yêu cầu đang chạy (giới hạn đồng thời); tự xoá khi treo quá 3 phút
 *
 * Cấp phép: runTransaction (đọc–kiểm tra–ghi nguyên tử, Firestore tự thử lại khi tranh chấp) → các yêu cầu đồng thời không
 * thể cùng lọt qua ngưỡng. Kết thúc: FieldValue.increment (nguyên tử, không cần transaction).
 *
 * Firestore lỗi / hết hạn mức Firestore: KHÔNG chặn người dùng, chuyển sang bộ đếm trong bộ nhớ của instance (như v10.3)
 * và ghi cảnh báo vào log.
 *
 * v11.18: khi đã bật API MySQL (hosting), bộ đếm nằm ở bảng mt_ai_usage (hosting-api/lib/aiquota.php) → mỗi lần gọi AI
 * không còn tốn lượt ghi Firestore. Hosting không phản hồi → dùng Firestore như trước; cả hai lỗi → từ chối 503 (fail-closed).
 *
 * Biến môi trường (tuỳ chọn):
 *   SYSTEM_AI_RATE_PER_MIN       (mặc định 120)      yêu cầu / phút / người
 *   SYSTEM_AI_MAX_CONCURRENT     (mặc định 6)        yêu cầu đồng thời / người
 *   SYSTEM_AI_DAILY_TOKENS       (mặc định 5000000)  token / ngày / người (0 = không giới hạn). Admin chính không bị giới hạn ngày.
 */
import { FieldValue } from "firebase-admin/firestore";
import { callTranslationServer } from "./_translationApi.js";

const RATE_WINDOW_MS = 60_000;
const RATE_PER_MIN = Number(process.env.SYSTEM_AI_RATE_PER_MIN || 120);
const MAX_CONCURRENT = Number(process.env.SYSTEM_AI_MAX_CONCURRENT || 6);
const DAILY_TOKENS = Number(process.env.SYSTEM_AI_DAILY_TOKENS ?? 5_000_000);
const INFLIGHT_STALE_MS = 3 * 60_000;
/** v10.6: giới hạn đồng thời gửi kèm mỗi phản hồi (header X-AI-Concurrency-Limit) để trình duyệt đặt đúng mức. */
export const AI_MAX_CONCURRENT = MAX_CONCURRENT;

export interface QuotaTicket {
  uid: string;
  reserved: number;
  mode: "firestore" | "memory" | "mysql";
}
export interface QuotaDenied {
  status: 429 | 503;
  retryAfter: number;
  error: string;
  reason: "rate" | "concurrency" | "daily" | "monthly" | "busy" | "unavailable";
}

/** Ngày theo giờ Việt Nam (UTC+7) — hạn mức ngày đặt lại lúc 0 giờ Việt Nam. */
export const vnDay = (now: number) => new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
/** Tháng theo giờ Việt Nam, dạng YYYY-MM. */
export const vnMonth = (now: number) => vnDay(now).slice(0, 7);
const secondsToVnMidnight = (now: number) => {
  const vn = now + 7 * 3600_000;
  const next = Math.floor(vn / 86_400_000 + 1) * 86_400_000;
  return Math.max(1, Math.ceil((next - vn) / 1000));
};

/** Ước tính token TỐI ĐA của một yêu cầu (đặt chỗ): chữ vào ÷ 3 + 1.500/ảnh + max_tokens ra. */
export function estimateTokens(messages: any[], maxTokens: number): { input: number; total: number } {
  let chars = 0, images = 0;
  for (const m of messages || []) {
    if (typeof m?.content === "string") chars += m.content.length;
    else if (Array.isArray(m?.content)) for (const p of m.content) {
      if (p?.type === "text") chars += String(p.text || "").length;
      else if (p?.type === "image_url") images++;
    }
  }
  const input = Math.ceil(chars / 3) + images * 1500;
  return { input, total: input + Math.max(0, maxTokens) };
}

/* ---------------- dự phòng trong bộ nhớ ---------------- */
const mem = new Map<string, { start: number; count: number; inflight: number }>();
function memAcquire(uid: string, now: number, maxConc = MAX_CONCURRENT, ratePerMin = RATE_PER_MIN): QuotaDenied | null {
  if (mem.size > 5000) for (const [k, v] of mem) if (now - v.start > RATE_WINDOW_MS && v.inflight <= 0) mem.delete(k);
  let b = mem.get(uid);
  if (!b) { b = { start: now, count: 0, inflight: 0 }; mem.set(uid, b); }
  if (now - b.start > RATE_WINDOW_MS) { b.start = now; b.count = 0; }
  if (b.count >= ratePerMin) return deny("rate", Math.ceil((b.start + RATE_WINDOW_MS - now) / 1000));
  if (b.inflight >= maxConc) return deny("concurrency", 3);
  b.count++; b.inflight++;
  return null;
}
function memRelease(uid: string) { const b = mem.get(uid); if (b) b.inflight = Math.max(0, b.inflight - 1); }

function deny(reason: QuotaDenied["reason"], retryAfter: number, extra = ""): QuotaDenied {
  const msg = reason === "rate" ? "Bạn gửi quá nhiều yêu cầu trong một phút. Vui lòng thử lại sau ít giây."
    : reason === "concurrency" ? "Đang có quá nhiều yêu cầu dịch chạy cùng lúc. Vui lòng chờ vài giây."
    : reason === "busy" ? "Máy chủ đang bận ghi nhận lượt dùng, thử lại sau 1 giây."
    : reason === "monthly" ? `Bạn đã dùng hết hạn mức AI hệ thống của gói trong tháng này${extra}. Hạn mức đặt lại vào đầu tháng sau hoặc hãy nâng cấp gói.`
    : `Bạn đã dùng hết hạn mức AI hệ thống hôm nay${extra}. Hạn mức đặt lại lúc 0 giờ (giờ Việt Nam).`;
  return { status: 429, retryAfter: Math.max(1, retryAfter), error: msg, reason };
}

/**
 * Xin phép gửi một yêu cầu AI. Trả ticket (nhớ gọi releaseQuota khi xong, kể cả khi lỗi) hoặc lý do từ chối.
 */
/** v11.18: xin hạn mức trên MySQL. null = hosting chưa cấu hình / không phản hồi → dùng Firestore. */
async function acquireMysql(uid: string, estTotal: number, opts: { unlimitedDaily?: boolean; maxConcurrent?: number; ratePerMin?: number; monthlyLimit?: number }):
  Promise<QuotaTicket | QuotaDenied | null> {
  const r = await callTranslationServer("site.aiAcquire", {
    uid, est: estTotal,
    maxConcurrent: Math.max(1, opts.maxConcurrent ?? MAX_CONCURRENT),
    ratePerMin: Math.max(1, opts.ratePerMin ?? RATE_PER_MIN),
    dailyLimit: opts.unlimitedDaily ? 0 : Math.max(0, DAILY_TOKENS),
    monthlyLimit: Math.max(0, Number(opts.monthlyLimit) || 0),
  }, 8000);
  if (!r.configured) return null;
  if (!r.ok || !r.data) {
    console.warn(`[aiQuota] MySQL không dùng được (HTTP ${r.status} ${r.error || r.data?.error || ""}) → dùng Firestore.`);
    return null;
  }
  if (r.data.ok === true) return { uid, reserved: estTotal, mode: "mysql" };
  const reason = r.data.deny as QuotaDenied["reason"];
  const extra = (reason === "daily" || reason === "monthly") && r.data.limit
    ? ` (${Math.round(Number(r.data.used || 0) / 1000)}k/${Math.round(Number(r.data.limit) / 1000)}k token)` : "";
  return deny(["rate", "concurrency", "daily", "monthly"].includes(reason) ? reason : "busy", Number(r.data.retryAfter) || 1, extra);
}

export async function acquireQuota(
  db: any,
  uid: string,
  estTotal: number,
  opts: { unlimitedDaily?: boolean; maxConcurrent?: number; ratePerMin?: number; monthlyLimit?: number } = {}
): Promise<QuotaTicket | QuotaDenied> {
  const viaMysql = await acquireMysql(uid, estTotal, opts);
  if (viaMysql) return viaMysql;
  const now = Date.now();
  const today = vnDay(now);
  const thisMonth = vnMonth(now);
  const monthlyLimit = Math.max(0, Number(opts.monthlyLimit) || 0);
  const ref = db.collection("aiUsage").doc(uid);
  const maxConc = Math.max(1, opts.maxConcurrent ?? MAX_CONCURRENT);
  const rateLimit = Math.max(1, opts.ratePerMin ?? RATE_PER_MIN);
  // Tranh chấp (nhiều yêu cầu cùng người dùng một lúc) → Firestore trả ABORTED: thử lại vài lần, vẫn tranh chấp thì từ chối
  // tạm (429) chứ KHÔNG chuyển sang bộ đếm trong bộ nhớ (nếu không, các yêu cầu tranh chấp sẽ lọt qua giới hạn).
  for (let attempt = 0; ; attempt++) {
  try {
    const result: QuotaDenied | null = await db.runTransaction(async (tx: any) => {
      const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() || {} : {};
      let minuteStart = Number(d.minuteStart) || 0;
      let minuteCount = Number(d.minuteCount) || 0;
      if (now - minuteStart >= RATE_WINDOW_MS) { minuteStart = now; minuteCount = 0; }
      const sameDay = d.day === today;
      const dayTokens = sameDay ? Number(d.dayTokens) || 0 : 0;
      const sameMonth = d.month === thisMonth;
      const monthTokens = sameMonth ? Number(d.monthTokens) || 0 : 0;
      let inflight = Number(d.inflight) || 0;
      if (inflight > 0 && now - (Number(d.inflightAt) || 0) > INFLIGHT_STALE_MS) inflight = 0; // yêu cầu treo / instance chết
      if (minuteCount >= rateLimit) return deny("rate", Math.ceil((minuteStart + RATE_WINDOW_MS - now) / 1000));
      if (inflight >= maxConc) return deny("concurrency", 3);
      if (!opts.unlimitedDaily && DAILY_TOKENS > 0 && dayTokens + estTotal > DAILY_TOKENS) {
        return deny("daily", secondsToVnMidnight(now), ` (${Math.round(dayTokens / 1000)}k/${Math.round(DAILY_TOKENS / 1000)}k token)`);
      }
      if (monthlyLimit > 0 && monthTokens + estTotal > monthlyLimit) {
        return deny("monthly", 3600, ` (${Math.round(monthTokens / 1000)}k/${Math.round(monthlyLimit / 1000)}k token)`);
      }
      const update: any = {
        minuteStart, minuteCount: minuteCount + 1,
        inflight: inflight + 1, inflightAt: now,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (sameDay) {
        update.dayRequests = FieldValue.increment(1);
        update.dayTokens = FieldValue.increment(estTotal);
      } else {
        Object.assign(update, { day: today, dayRequests: 1, dayTokens: estTotal, dayInputTokens: 0, dayOutputTokens: 0 });
      }
      if (sameMonth) update.monthTokens = FieldValue.increment(estTotal);
      else Object.assign(update, { month: thisMonth, monthTokens: estTotal });
      tx.set(ref, update, { merge: true });
      return null;
    });
    if (result) return result;
    return { uid, reserved: estTotal, mode: "firestore" };
  } catch (e: any) {
    const code = String(e?.code ?? "");
    if (code === "10" || /ABORTED|contention|lock timeout/i.test(String(e?.message || ""))) {
      // v10.6: thử nhiều lần hơn; vẫn tranh chấp thì trả lý do "busy" (trình duyệt chỉ chờ ngắn, KHÔNG hạ số luồng)
      if (attempt < 10) { await new Promise(r => setTimeout(r, 40 + Math.random() * 120 * (attempt + 1))); continue; }
      return deny("busy", 1);
    }
    // v11.8: mặc định FAIL-CLOSED — không ghi nhận được hạn mức thì từ chối (503) thay vì để key hệ thống chạy không giới hạn.
    // Bộ đếm trong bộ nhớ (mỗi instance serverless một bản, không chặn được hạn mức ngày/tháng) chỉ bật khi đặt AI_QUOTA_FAIL_OPEN=1.
    if (process.env.AI_QUOTA_FAIL_OPEN !== "1") {
      console.error(`[aiQuota] Firestore không dùng được (${e?.code || ""} ${String(e?.message || e).slice(0, 120)}) → từ chối (fail-closed).`);
      return { status: 503, retryAfter: 30, reason: "unavailable", error: "Hệ thống tạm thời không kiểm tra được hạn mức dùng key hệ thống. Vui lòng thử lại sau ít phút hoặc dùng key cá nhân." };
    }
    console.warn(`[aiQuota] Firestore không dùng được (${e?.code || ""} ${String(e?.message || e).slice(0, 120)}) → AI_QUOTA_FAIL_OPEN=1, dùng bộ đếm trong bộ nhớ.`);
    const d = memAcquire(uid, now, maxConc, rateLimit);
    if (d) return d;
    return { uid, reserved: 0, mode: "memory" };
  }
  }
}

/**
 * Kết thúc yêu cầu: giảm số yêu cầu đang chạy, thay token đặt chỗ bằng token thật (nếu biết).
 * usage = null → không biết số thật (lỗi giữa chừng): trả lại phần ra chưa dùng, giữ phần vào ước tính.
 */
export async function releaseQuota(db: any, ticket: QuotaTicket, usage: { input: number; output: number } | null, estInput: number): Promise<void> {
  if (ticket.mode === "memory") { memRelease(ticket.uid); return; }
  const used = usage ? usage.input + usage.output : estInput;
  if (ticket.mode === "mysql") {
    const r = await callTranslationServer("site.aiRelease", {
      uid: ticket.uid, reserved: ticket.reserved, used, input: usage ? usage.input : estInput, output: usage ? usage.output : 0,
    }, 8000);
    // Không trả được slot: tự hết sau 3 phút (inflight treo được bỏ qua); token đặt chỗ giữ nguyên (tính dư, an toàn)
    if (!r.ok) console.warn("[aiQuota] MySQL: không cập nhật được lượng dùng:", r.status, r.error || "");
    return;
  }
  const update: any = {
    inflight: FieldValue.increment(-1),
    dayTokens: FieldValue.increment(used - ticket.reserved),
    monthTokens: FieldValue.increment(used - ticket.reserved),
    dayInputTokens: FieldValue.increment(usage ? usage.input : estInput),
    dayOutputTokens: FieldValue.increment(usage ? usage.output : 0),
  };
  try {
    await db.collection("aiUsage").doc(ticket.uid).set(update, { merge: true });
  } catch (e: any) {
    console.warn("[aiQuota] Không cập nhật được lượng dùng:", String(e?.message || e).slice(0, 120));
  }
}

/**
 * v11.17: MỌI phản hồi có mã trạng thái đều là từ chối — 429 (vượt hạn mức) VÀ 503 (không kiểm tra được hạn mức,
 * fail-closed). Trước đây chỉ coi 429 là từ chối → khi Firestore lỗi / hết lượt ghi, acquireQuota trả 503 nhưng
 * api/ai/chat.ts vẫn gọi AI bằng key hệ thống, không giới hạn.
 */
export function isDenied(x: QuotaTicket | QuotaDenied): x is QuotaDenied {
  return typeof (x as QuotaDenied)?.status === "number";
}

/**
 * v11.17: lượng token tính vào hạn mức khi người dùng huỷ giữa chừng (đóng trang, mất mạng, bấm dừng).
 * Nhà cung cấp AI thường vẫn sinh hết câu trả lời và vẫn tính tiền dù trình duyệt đã ngắt → giữ NGUYÊN phần đã đặt chỗ
 * (đầu vào ước tính + max_tokens đầu ra), không lấy con số đếm được trên phần đã nhận (thường nhỏ hơn thực tế).
 */
export function usageOnAbort(est: { input: number; total: number }, partial?: { input: number; output: number } | null): { input: number; output: number } {
  const reservedOutput = Math.max(0, est.total - est.input);
  return { input: Math.max(est.input, partial?.input || 0), output: Math.max(reservedOutput, partial?.output || 0) };
}

/** Đọc usage từ phản hồi OpenAI-compatible (không stream). */
export function usageFromJson(json: any): { input: number; output: number } | null {
  const u = json?.usage;
  if (!u) return null;
  const input = Number(u.prompt_tokens ?? u.input_tokens);
  const output = Number(u.completion_tokens ?? u.output_tokens);
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  return { input, output };
}
