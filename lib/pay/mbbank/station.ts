import { randomBytes, timingSafeEqual } from "node:crypto";
import { notify, tgEsc, APP_URL } from "../../notify/telegram.js";
import { loadMbConfig, openOrders, receivingAccount, processMbTxs, recordMbOk, recordMbError, mbCutoff, type PollResult, type RawMbTx } from "./poll.js";
import { getMbCreds, credsTag } from "./cred.js";
import { wrapForStation, stationKeyHash, versionAtLeast } from "./stationWrap.js";

/**
 * v19.2: "trạm ở nhà" — MB Bank chặn địa chỉ máy chủ (Vercel ở nước ngoài lẫn hosting trong nước đều bị MB bỏ qua),
 * nên một máy Windows ở nhà (mạng gia đình) đăng nhập MB thay cho máy chủ rồi gửi giao dịch về đây để đối soát như v19.
 *
 * Trạm chỉ gọi ra ngoài (HTTPS tới /api/bank), không mở cổng, không cần IP tĩnh.
 *  POST /api/bank { op: "stationPull", version, host }  header "Authorization: Station <mã trạm>"   (mỗi 60 giây)
 *       → có cần đọc MB không (đơn đang chờ: chỉ số lượng và số tiền, không có email), mốc thời gian, và khi cần đọc thì kèm
 *         tài khoản MB đã mã hoá bằng khoá suy ra từ mã trạm (trạm giải mã trong bộ nhớ, không ghi ra ổ đĩa)
 *  POST /api/bank { op: "stationReport", txs, credits, others, error, force, version, host }
 *       → giao dịch tiền vào có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ; máy chủ lọc lại rồi duyệt như v19.
 *         error.auth = MB từ chối đăng nhập → tạm dừng hẳn như v19 (trạm thấy "blocked" và thôi đăng nhập).
 *
 * Mã trạm: tạo ở Quản trị → Ngân hàng tự động, hiện MỘT lần; máy chủ chỉ lưu mã băm (payConfig/mbbankStation).
 * Trạm im lặng quá STATION_OFFLINE_MS → coi như mất kết nối: khách thấy lại nút "Tôi đã chuyển khoản" và đơn duyệt tay
 * trên Telegram; báo Telegram một lần, kết nối lại thì báo lại.
 */

export const STATION_MIN_VERSION = "19.2.0";
export const STATION_PULL_MS = 60_000;
export const STATION_OFFLINE_MS = 210_000; // trễ hơn 3 lần hỏi liền (3,5 phút)

const stRef = (db: any) => db.collection("payConfig").doc("mbbankStation");

export interface StationDoc {
  keyHash?: string; keyTail?: string; createdAt?: string; createdBy?: string;
  lastSeenAt?: number; lastReportAt?: number; version?: string; host?: string;
  lastOk?: boolean; lastError?: string; lastErrorCode?: string;
  checkRequestedAt?: number; checkDoneAt?: number; offlineNotifiedAt?: number;
}

export async function loadStation(db: any): Promise<StationDoc | null> {
  const s = await stRef(db).get().catch(() => null);
  return s?.exists ? ((s.data() || {}) as StationDoc) : null;
}
export const stationOnline = (st: StationDoc | null, now = Date.now()) => !!(st?.keyHash && st.lastSeenAt && now - st.lastSeenAt < STATION_OFFLINE_MS);

/** Tạo mã trạm mới (mã cũ hết hiệu lực ngay). Trả mã MỘT lần để dán vào chương trình trạm. */
export async function newStationKey(db: any, by: string): Promise<string> {
  const key = `tram_${randomBytes(24).toString("base64url")}`;
  await stRef(db).set({ keyHash: stationKeyHash(key), keyTail: key.slice(-4), createdAt: new Date().toISOString(), createdBy: by, lastSeenAt: 0, lastReportAt: 0, offlineNotifiedAt: 0, checkRequestedAt: 0, checkDoneAt: 0, lastOk: true, lastError: "", lastErrorCode: "", version: "", host: "" });
  return key;
}
export async function revokeStation(db: any) { await stRef(db).delete(); }

/** Quản trị bấm "Kiểm tra ngay" khi đang dùng trạm: trạm đọc MB ở lần hỏi kế tiếp (≤ 60 giây) */
export async function requestStationCheck(db: any) { await stRef(db).set({ checkRequestedAt: Date.now() }, { merge: true }); }

async function authStation(db: any, req: any): Promise<{ key: string; st: StationDoc } | null> {
  const key = /^Station\s+(\S{10,200})$/i.exec(String(req.headers?.authorization || "").trim())?.[1] || "";
  if (!key) return null;
  const st = await loadStation(db);
  if (!st?.keyHash) return null;
  const a = Buffer.from(stationKeyHash(key)), b = Buffer.from(String(st.keyHash));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { key, st };
}

const clip = (v: any, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);

/** Ghi "trạm vừa liên lạc"; nếu trước đó đã báo mất kết nối thì báo đã kết nối lại */
async function touch(db: any, st: StationDoc, b: any, extra: Record<string, any> = {}) {
  const now = Date.now();
  const wasDown = !!(st.offlineNotifiedAt && st.offlineNotifiedAt >= Number(st.lastSeenAt || 0));
  await stRef(db).set({ lastSeenAt: now, version: clip(b.version, 20), host: clip(b.host, 60), ...(wasDown ? { offlineNotifiedAt: 0 } : {}), ...extra }, { merge: true });
  if (wasDown) await notify(db, "payment", `✅ <b>Trạm MB ở nhà đã kết nối lại</b>${b.host ? ` (máy ${tgEsc(clip(b.host, 60))})` : ""}. Đơn chuyển khoản lại được tự duyệt.`).catch(() => {});
}

/** Trạm mất kết nối (khách đang chờ tiền hoặc dịch vụ hẹn giờ phát hiện) → báo Telegram một lần */
export async function noteStationOffline(db: any, st: StationDoc | null) {
  if (!st?.keyHash) return;
  const last = Number(st.lastSeenAt || 0);
  if (st.offlineNotifiedAt && st.offlineNotifiedAt >= last) return; // đã báo
  await stRef(db).set({ offlineNotifiedAt: Date.now() }, { merge: true });
  const v = new Date(last + 7 * 3600_000).toISOString(); // giờ Việt Nam
  const when = last ? `${v.slice(11, 16)} ngày ${v.slice(8, 10)}/${v.slice(5, 7)}` : "";
  await notify(db, "payment",
    `⚠️ <b>Trạm MB ở nhà mất kết nối</b>${when ? ` (báo lần cuối lúc ${when})` : " (chưa kết nối lần nào)"}.\n` +
    `Đơn chuyển khoản tạm thời duyệt tay như cũ. Kiểm tra máy ở nhà còn bật, còn mạng, chưa ngủ.`,
    [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }]).catch(() => {});
}

/** Trạm hỏi việc (mỗi 60 giây) */
export async function stationPull(db: any, req: any, res: any) {
  const a = await authStation(db, req);
  if (!a) return res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi. Tạo mã mới ở Quản trị → Ngân hàng tự động rồi chạy lại cai-dat.bat." });
  const b = req.body || {};
  await touch(db, a.st, b);
  const now = Date.now();
  const base: any = { ok: true, serverTime: now, pullMs: STATION_PULL_MS, minVersion: STATION_MIN_VERSION, update: !versionAtLeast(String(b.version || ""), STATION_MIN_VERSION) };
  const idle = (why: string, message: string) => res.status(200).json({ ...base, run: false, why, message });

  const cfg = await loadMbConfig(db);
  if (!cfg.enabled) return idle("off", "MB Bank tự động đang tắt ở Quản trị.");
  if (cfg.mode !== "station") return idle("mode", "Quản trị chưa chọn \"Đọc bằng trạm ở nhà\".");
  if (cfg.authBlock) return idle("blocked", `Đang tạm dừng vì MB từ chối đăng nhập (${cfg.authBlock.code}). Sửa tài khoản MB ở Quản trị hoặc bấm Thử lại.`);
  const creds = await getMbCreds(db);
  if (!creds.hasCreds) return idle("nocreds", "Chưa lưu (hoặc chưa mở được) tài khoản MB ở Quản trị.");
  const account = await receivingAccount(db, creds);
  if (!account) return idle("noaccount", "Chưa có số tài khoản nhận.");
  const orders = await openOrders(db);
  const force = Number(a.st.checkRequestedAt || 0) > Number(a.st.checkDoneAt || 0);
  if (!orders.length && !force) return idle("noorders", "Không có đơn nào đang chờ tiền.");
  return res.status(200).json({
    ...base, run: true, force, orders: orders.length,
    amounts: [...new Set(orders.map(o => o.amount).filter(x => x > 0))].slice(0, 200),
    cutoff: mbCutoff(cfg, now),
    credsTag: credsTag(creds).slice(0, 16),
    box: wrapForStation({ u: creds.username, p: creds.password, a: account }, a.key),
  });
}

/** Trạm gửi kết quả một lượt đọc MB */
export async function stationReport(db: any, req: any, res: any) {
  const a = await authStation(db, req);
  if (!a) return res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi." });
  const b = req.body || {};
  const now = Date.now();
  const cfg = await loadMbConfig(db);
  if (!cfg.enabled || cfg.mode !== "station") { await touch(db, a.st, b); return res.status(200).json({ ok: false, ignored: true }); }

  const err = b.error && typeof b.error === "object" ? b.error : null;
  if (err) {
    const isAuth = err.auth === true;
    const code = clip(err.code, 40), message = `Trạm ở nhà: ${clip(err.message, 260)}`;
    await touch(db, a.st, b, { lastReportAt: now, lastOk: false, lastError: message, lastErrorCode: code, ...(b.force ? { checkDoneAt: now } : {}) });
    if (!(isAuth && cfg.authBlock)) await recordMbError(db, "station", { isAuth, code, message });
    return res.status(200).json({ ok: true, blocked: isAuth });
  }

  const list: any[] = Array.isArray(b.txs) ? b.txs.slice(0, 100) : [];
  const txs: RawMbTx[] = list.map(t => ({
    refNo: clip(t?.refNo, 80), creditAmount: Math.round(Number(t?.creditAmount) || 0), description: clip(t?.description, 400),
    transactionDate: clip(t?.transactionDate, 40), postDate: clip(t?.postDate, 40), accountNumber: clip(t?.accountNumber, 30).replace(/\D/g, ""),
  }));
  const orders = await openOrders(db);
  const r: PollResult = { ran: true, credits: 0, candidates: 0, approved: 0, unmatched: 0, others: 0, at: new Date().toISOString() };
  await processMbTxs(db, cfg, orders, txs, now, r);
  // giao dịch trạm đã bỏ qua tại chỗ (không có mã, không đúng số tiền đơn nào): chỉ đếm, trạm không gửi nội dung
  const skipped = Math.max(0, Math.min(10_000, Math.round(Number(b.others) || 0)));
  r.credits = (r.credits || 0) + skipped; r.others = (r.others || 0) + skipped;
  await recordMbOk(db, "station", r);
  await touch(db, a.st, b, { lastReportAt: now, lastOk: true, lastError: "", lastErrorCode: "", ...(b.force ? { checkDoneAt: now } : {}) });
  return res.status(200).json({ ok: true, credits: r.credits, candidates: r.candidates, approved: r.approved, unmatched: r.unmatched });
}

/** Trạng thái trạm cho Quản trị (không có mã trạm, chỉ 4 ký tự cuối) */
export async function stationAdminState(db: any) {
  const st = await loadStation(db);
  const now = Date.now();
  const iso = (t: any) => (Number(t) > 0 ? new Date(Number(t)).toISOString() : null);
  return {
    hasKey: !!st?.keyHash, keyTail: String(st?.keyTail || ""), createdAt: st?.createdAt || null,
    online: stationOnline(st, now), lastSeenAt: iso(st?.lastSeenAt), lastReportAt: iso(st?.lastReportAt),
    version: String(st?.version || ""), host: String(st?.host || ""), minVersion: STATION_MIN_VERSION,
    outdated: !!st?.version && !versionAtLeast(String(st.version), STATION_MIN_VERSION),
    lastOk: st?.lastOk !== false, lastError: String(st?.lastError || ""), lastErrorCode: String(st?.lastErrorCode || ""),
    checkPending: Number(st?.checkRequestedAt || 0) > Number(st?.checkDoneAt || 0),
    serverUrl: APP_URL,
  };
}
