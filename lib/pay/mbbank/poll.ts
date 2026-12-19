import { FieldValue } from "firebase-admin/firestore";
import { notify, tgEsc, vnd, APP_URL } from "../../notify/telegram.js";
import { extractCodes, processBankTx, type Outcome } from "../bankCore.js";
import { getMbCreds, credsTag, cronKey, secretOk, type MbCreds } from "./cred.js";
import { serverRegion, regionNearVn, NET_CODES } from "./net.js";
import { memo, forget } from "../../cache/memo.js";
import { closeStaleAwaiting } from "../expireAwaiting.js";

/**
 * v18: tự đọc giao dịch tiền vào tài khoản MB Bank rồi đối soát đơn nâng hạng (miễn phí, không qua cổng thanh toán).
 *
 * v19: tài khoản MB nhập ở Quản trị → Ngân hàng tự động, lưu mã hoá bằng BANK_SECRET (xem cred.ts).
 * Biến môi trường MBBANK_USERNAME / MBBANK_PASSWORD / MBBANK_ACCOUNT_NO của v18 vẫn dùng được khi chưa lưu trên web.
 * Không bao giờ gửi mật khẩu về trình duyệt. Số tài khoản bỏ trống thì dùng số ở Gói & bảng giá.
 *
 * Bật/tắt và "Tự duyệt" lưu ở payConfig/mbbank (chỉ máy chủ đọc/ghi). Trạng thái lần đọc gần nhất: payConfig/mbbankRun.
 * Khi nào đọc: khách đang mở màn chuyển khoản có mã (v19: trang gọi /api/bank mỗi 60 giây, tối đa 30 phút, không cần bấm nút),
 * quản trị bấm "Kiểm tra ngay", hoặc dịch vụ hẹn giờ. Không có đơn nào đang chờ thì KHÔNG đăng nhập MB.
 * Mỗi lần đọc cách nhau ít nhất 20 giây (khoá chung), để MB không thấy đăng nhập dồn dập.
 * MB từ chối đăng nhập (sai mật khẩu…) → dừng hẳn, báo Telegram, chờ quản trị bấm "Thử lại" (tránh MB khoá tài khoản).
 * Riêng tư: tài khoản cá nhân có nhiều giao dịch khác; chỉ giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ
 * mới được ghi nhật ký và báo Telegram. Giao dịch khác bỏ qua, không lưu.
 */

export interface MbConfig {
  enabled: boolean; autoApprove: boolean; enabledAt: number | null;
  /** v19.2: "vercel" = máy chủ Vercel tự đăng nhập MB (như v18–v19.1); "station" = trạm ở nhà đọc MB rồi gửi về (xem station.ts) */
  mode: "vercel" | "station";
  authBlock: { at: string; code: string; message: string } | null;
  updatedAt?: string; updatedBy?: string;
}
export async function loadMbConfig(db: any): Promise<MbConfig> {
  const s = await db.collection("payConfig").doc("mbbank").get();
  const d = s.exists ? (s.data() || {}) : {};
  const b = d.authBlock && typeof d.authBlock === "object" ? d.authBlock : null;
  return {
    enabled: d.enabled === true, autoApprove: d.autoApprove !== false,
    enabledAt: typeof d.enabledAt === "number" ? d.enabledAt : null,
    mode: d.mode === "station" ? "station" : "vercel",
    authBlock: b ? { at: String(b.at || ""), code: String(b.code || ""), message: String(b.message || "") } : null,
    updatedAt: d.updatedAt ? String(d.updatedAt) : undefined, updatedBy: d.updatedBy ? String(d.updatedBy) : undefined,
  };
}

/** v19.7: bản đọc qua bộ nhớ đệm 60 giây (trạm hỏi việc, trang khách hỏi trạng thái) — đỡ 1 lượt đọc mỗi lần gọi */
export const loadMbConfigCached = (db: any) => memo("mb:cfg", 60_000, () => loadMbConfig(db));

/** Số tài khoản nhận: số đi kèm tài khoản MB đã lưu (hoặc MBBANK_ACCOUNT_NO), nếu trống thì lấy ở Gói & bảng giá */
export async function receivingAccount(db: any, creds: MbCreds): Promise<string> {
  if (creds.accountNo) return creds.accountNo;
  // v19.7: số tài khoản ở Gói & bảng giá ít khi đổi → giữ 5 phút
  return memo("mb:acct", 5 * 60_000, async () => {
    const s = await db.collection("appConfig").doc("settings").get().catch(() => null);
    return String(s?.data?.()?.bankTransfer?.accountNumber || "").replace(/\D/g, "");
  });
}

/** Đơn đang chờ tiền: đã báo chuyển khoản (pending, trong 7 ngày) hoặc vừa lấy mã chuyển khoản (awaiting, trong 3 giờ) */
export async function openOrders(db: any) {
  const now = Date.now(), ms = (v: any) => (v?.toMillis ? v.toMillis() : typeof v === "number" ? v : 0);
  const [p, a] = await Promise.all([
    db.collection("upgradeRequests").where("status", "==", "pending").limit(200).get(),
    db.collection("upgradeRequests").where("status", "==", "awaiting").limit(400).get(),
  ]);
  const out: Array<{ id: string; code: string; amount: number; status: string; at: number }> = [];
  for (const d of p.docs) { const r = d.data() || {}; if (r.code && now - ms(r.updatedAt || r.createdAt) < 7 * 86400_000) out.push({ id: d.id, code: String(r.code), amount: Number(r.amount || 0), status: "pending", at: ms(r.updatedAt || r.createdAt) }); }
  // v19.7: đơn chưa báo chuyển khoản để quá 24 giờ → đóng luôn, các lần sau khỏi đọc lại
  const closed = await closeStaleAwaiting(db, a.docs, now);
  for (const d of a.docs) { if (closed.has(d.id)) continue; const r = d.data() || {}; if (r.code && now - ms(r.updatedAt || r.createdAt) < 3 * 3600_000) out.push({ id: d.id, code: String(r.code), amount: Number(r.amount || 0), status: "awaiting", at: ms(r.updatedAt || r.createdAt) }); }
  return out;
}

/** "18/12/2026 23:50:01" (giờ Việt Nam) → mili giây; không đọc được → null */
export function parseMbDate(s: string): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || "").trim());
  if (!m) return null;
  return Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0) - 7, +(m[5] || 0), +(m[6] || 0));
}
const vnDate = (t: number) => { const d = new Date(t + 7 * 3600_000); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`; };

export type PollReason = "user" | "admin" | "cron" | "station";
export interface PollResult {
  ran: boolean; why?: "off" | "nocreds" | "noaccount" | "blocked" | "noorders" | "recent" | "error" | "station";
  message?: string; code?: string; credits?: number; candidates?: number; approved?: number; unmatched?: number; others?: number; at?: string;
}

// phiên MB giữ trong bộ nhớ khi hàm còn "ấm" (không lưu ở đâu khác)
let client: any = null;
let clientUser = "";

/** Chạy một lượt đọc MB và đối soát. Không ném lỗi: trả kết quả để hiển thị. */
export async function runMbPoll(db: any, reason: PollReason, deps: { makeClient?: (u: string, p: string) => any } = {}): Promise<PollResult> {
  const cfg = await loadMbConfig(db);
  if (!cfg.enabled) return { ran: false, why: "off", message: "MB Bank tự động đang tắt." };
  const env = await getMbCreds(db);
  if (!env.hasCreds) return { ran: false, why: "nocreds", message: env.issue === "nosecret" ? "Thiếu BANK_SECRET trên Vercel nên chưa mở được tài khoản MB đã lưu." : env.issue === "badsecret" ? "BANK_SECRET đã đổi, tài khoản MB đã lưu không mở được. Nhập lại tài khoản MB." : "Chưa lưu tài khoản MB ở Quản trị → Ngân hàng tự động." };
  if (cfg.authBlock) return { ran: false, why: "blocked", message: `Đang tạm dừng vì MB từ chối đăng nhập (${cfg.authBlock.code}): ${cfg.authBlock.message}` };
  // v19.2: MB chặn địa chỉ máy chủ → đọc bằng trạm ở nhà; máy chủ không tự đăng nhập MB nữa
  if (cfg.mode === "station") return { ran: false, why: "station", message: "Đang đọc MB bằng trạm ở nhà, máy chủ không tự đăng nhập MB." };
  const account = await receivingAccount(db, env);
  if (!account) return { ran: false, why: "noaccount", message: "Chưa có số tài khoản nhận (nhập cùng tài khoản MB, hoặc ở Gói & bảng giá)." };

  const orders = await openOrders(db);
  if (!orders.length && reason !== "admin") return { ran: false, why: "noorders", message: "Không có đơn nào đang chờ tiền." };

  // khoá chung: mỗi lượt cách nhau ≥ 20 giây (quản trị bấm tay: 5 giây), không chạy chồng
  const runRef = db.collection("payConfig").doc("mbbankRun");
  const now = Date.now(), gap = reason === "admin" ? 5_000 : 20_000;
  const got = await db.runTransaction(async (tx: any) => {
    const s = await tx.get(runRef); const r = s.exists ? (s.data() || {}) : {};
    if (Number(r.runningUntil || 0) > now || now - Number(r.lastStartAt || 0) < gap) return false;
    tx.set(runRef, { runningUntil: now + 55_000, lastStartAt: now }, { merge: true });
    return true;
  });
  if (!got) return { ran: false, why: "recent", message: "Vừa kiểm tra xong, thử lại sau ít giây." };

  const res: PollResult = { ran: true, credits: 0, candidates: 0, approved: 0, unmatched: 0, others: 0, at: new Date().toISOString() };
  try {
    if (!client || clientUser !== credsTag(env)) {
      const make = deps.makeClient || (async (u: string, p: string) => { const { MbClient } = await import("./client.js"); return new MbClient(u, p); });
      client = await make(env.username, env.password); clientUser = credsTag(env);
    }
    // v19.1: cả lượt (đăng nhập + đọc lịch sử) phải xong trước giới hạn 60 giây của hàm Vercel, chừa chỗ ghi kết quả
    client.setDeadline?.(now + 48_000);
    const txs = await client.history(account, vnDate(now - 86400_000), vnDate(now));
    await processMbTxs(db, cfg, orders, txs, now, res);
    await recordMbOk(db, reason, res);
    return res;
  } catch (e: any) {
    const isAuth = e?.name === "MbAuthError";
    const code = String(e?.code || "");
    // v19.1: MB không trả lời máy chủ Vercel → gợi ý chuyển vùng máy chủ về gần Việt Nam
    const hint = NET_CODES.includes(code) && !regionNearVn() ? " Thường do MB chặn địa chỉ máy chủ: dùng trạm ở nhà (xem thẻ MB Bank)." : "";
    const msg = (String(e?.message || e).slice(0, 200) + hint).slice(0, 320);
    client = null; // phiên hỏng: lần sau đăng nhập lại
    await recordMbError(db, reason, { isAuth, code, message: msg });
    return { ran: true, why: "error", code, message: isAuth ? `MB từ chối đăng nhập: ${msg}. Đã tạm dừng.` : msg, at: new Date().toISOString() };
  }
}

export interface RawMbTx { refNo: string; creditAmount: number; description: string; transactionDate: string; postDate: string; accountNumber: string }

/** Thời điểm sớm nhất được xét: sau lúc bật (lần bật đầu không báo lại giao dịch cũ), tối đa 2 ngày, lùi 10 phút cho lệch giờ */
export const mbCutoff = (cfg: MbConfig, now: number) => Math.max(cfg.enabledAt || 0, now - 2 * 86400_000) - 10 * 60_000;

/**
 * Đối soát một loạt giao dịch MB (dùng chung cho máy chủ tự đọc và trạm ở nhà gửi về).
 * Chỉ giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ mới đi tiếp; còn lại chỉ đếm, không lưu.
 */
/** v19.4: via = tên máy trạm đã gửi giao dịch về (hiện trong tin Telegram "Tiền về") */
export async function processMbTxs(db: any, cfg: MbConfig, orders: Array<{ amount: number }>, txs: RawMbTx[], now: number, res: PollResult, via = "") {
  const cutoff = mbCutoff(cfg, now);
  const amounts = new Set(orders.map(o => o.amount).filter(a => a > 0));
  for (const t of txs) {
    if (!(t.creditAmount > 0) || !t.refNo) continue;
    const when = parseMbDate(t.transactionDate) ?? parseMbDate(t.postDate);
    if (when !== null && when < cutoff) continue;
    res.credits = (res.credits || 0) + 1;
    const hasCode = extractCodes("", t.description).length > 0;
    if (!hasCode && !amounts.has(t.creditAmount)) { res.others = (res.others || 0) + 1; continue; } // giao dịch riêng của anh: không lưu, không báo
    res.candidates = (res.candidates || 0) + 1;
    const out = await processBankTx(db, "mbbank", { enabled: true, autoApprove: cfg.autoApprove, accountNumber: "" }, {
      txId: t.refNo, amount: t.creditAmount, content: t.description, transferType: "in", accountNumber: t.accountNumber,
      gateway: via ? `MB Bank · trạm ${via}`.slice(0, 40) : "MB Bank", referenceCode: t.refNo, transactionDate: t.transactionDate,
    });
    if (out.outcome === "approved") res.approved = (res.approved || 0) + 1;
    else if (out.outcome !== "duplicate" && (["unmatched", "already", "underpaid", "error"] as Outcome[]).includes(out.outcome as Outcome)) res.unmatched = (res.unmatched || 0) + 1;
  }
}

/** Ghi lượt đọc thành công vào payConfig/mbbankRun */
export async function recordMbOk(db: any, reason: PollReason, res: PollResult) {
  await db.collection("payConfig").doc("mbbankRun").set({ runningUntil: 0, lastRunAt: Date.now(), lastOk: true, lastReason: reason, lastError: "", lastErrorCode: "", errorStreak: 0,
    lastCounts: { credits: res.credits || 0, candidates: res.candidates || 0, approved: res.approved || 0, unmatched: res.unmatched || 0, others: res.others || 0 } }, { merge: true });
}

/**
 * Ghi lượt đọc lỗi. MB từ chối đăng nhập → tạm dừng hẳn (authBlock) và báo Telegram, tránh MB khoá tài khoản.
 * Lỗi khác: báo Telegram ở lần lỗi liền thứ 3 rồi cứ 50 lần một.
 */
export async function recordMbError(db: any, reason: PollReason, e: { isAuth: boolean; code: string; message: string }) {
  const runRef = db.collection("payConfig").doc("mbbankRun");
  const msg = String(e.message || "").slice(0, 320), code = String(e.code || "").slice(0, 40);
  const prev = await runRef.get().then((s: any) => s.data() || {}).catch(() => ({}));
  const streak = Number(prev.errorStreak || 0) + 1;
  await runRef.set({ runningUntil: 0, lastRunAt: Date.now(), lastOk: false, lastReason: reason, lastError: msg, lastErrorCode: code, errorStreak: streak }, { merge: true });
  if (e.isAuth) {
    forget("mb:");
    await db.collection("payConfig").doc("mbbank").set({ authBlock: { at: new Date().toISOString(), code, message: msg } }, { merge: true });
    await notify(db, "station",
      `⚠️ <b>MB Bank từ chối đăng nhập</b> (${tgEsc(code)}): ${tgEsc(msg)}\n` +
      `Đã tạm dừng tự đọc giao dịch để tránh MB khoá tài khoản. Đơn vẫn duyệt tay như cũ.\n` +
      `Kiểm tra tên đăng nhập và mật khẩu MB ở Quản trị → Ngân hàng tự động (lưu lại tài khoản là tự bỏ tạm dừng), hoặc bấm <b>Thử lại</b>.`,
      [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }]).catch(() => {});
  } else if (streak === 3 || (streak > 3 && streak % 50 === 0)) {
    await notify(db, "station", `⚠️ <b>MB Bank</b>: ${streak} lần đọc giao dịch liền không được. Lỗi gần nhất: ${tgEsc(msg)}\nĐơn vẫn duyệt tay như cũ.`,
      [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }]).catch(() => {});
  }
  return streak;
}

/** Bật/tắt (ghi enabledAt lúc bật để không đối soát lại giao dịch cũ) */
export async function saveMbConfig(db: any, patch: { enabled: boolean; autoApprove: boolean }, by: string) {
  const cur = await loadMbConfig(db);
  const data: any = { enabled: patch.enabled, autoApprove: patch.autoApprove, updatedAt: new Date().toISOString(), updatedBy: by };
  if (patch.enabled && !cur.enabled) data.enabledAt = Date.now();
  await db.collection("payConfig").doc("mbbank").set(data, { merge: true });
  forget("mb:");
}
export async function clearMbBlock(db: any, by: string) {
  await db.collection("payConfig").doc("mbbank").set({ authBlock: FieldValue.delete(), updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true });
  await db.collection("payConfig").doc("mbbankRun").set({ errorStreak: 0 }, { merge: true });
  forget("mb:");
}

/** Trạng thái hiển thị ở Quản trị (không có mật khẩu, tên đăng nhập chỉ 2 ký tự cuối, tài khoản chỉ 4 số cuối) */
export async function mbAdminState(db: any) {
  const cfg = await loadMbConfig(db);
  const creds = await getMbCreds(db);
  const account = await receivingAccount(db, creds);
  const run = await db.collection("payConfig").doc("mbbankRun").get().then((s: any) => s.data() || {}).catch(() => ({}));
  const ck = cronKey();
  return {
    enabled: cfg.enabled, autoApprove: cfg.autoApprove, updatedAt: cfg.updatedAt, updatedBy: cfg.updatedBy, authBlock: cfg.authBlock,
    mode: cfg.mode,
    region: serverRegion(), regionNearVn: regionNearVn(),
    hasSecret: secretOk(), credSource: creds.source, credIssue: creds.issue, stored: creds.stored, hasCreds: creds.hasCreds,
    accountTail: account ? account.slice(-4) : "", accountFromCreds: !!creds.accountNo,
    hasCronSecret: !!ck || !!process.env.BANK_CRON_SECRET,
    // địa chỉ cho dịch vụ hẹn giờ (khoá suy ra từ BANK_SECRET, chỉ Quản trị viên chính thấy)
    cronUrl: ck ? `${APP_URL}/api/bank?cron=1&key=${ck}` : `${APP_URL}/api/bank?cron=1`,
    lastRunAt: run.lastRunAt ? new Date(Number(run.lastRunAt)).toISOString() : null, lastOk: run.lastOk !== false && !!run.lastRunAt,
    lastError: String(run.lastError || ""), lastErrorCode: String(run.lastErrorCode || ""), lastReason: String(run.lastReason || ""), lastCounts: run.lastCounts || null,
  };
}

export const mbAmountLabel = vnd;
