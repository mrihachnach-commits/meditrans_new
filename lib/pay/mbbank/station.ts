import { randomBytes, timingSafeEqual } from "node:crypto";
import { notify, tgEsc, APP_URL } from "../../notify/telegram.js";
import { loadMbConfig, loadMbConfigCached, openOrders, receivingAccount, processMbTxs, recordMbOk, recordMbError, mbCutoff, type PollResult, type RawMbTx } from "./poll.js";
import { getMbCredsCached, credsTag } from "./cred.js";
import { memo } from "../../cache/memo.js";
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
 *
 * v19.3: nhiều máy trạm (dự phòng). Mỗi máy một mã riêng (stations.<id>). Mỗi lúc chỉ MỘT máy giữ "lượt đọc"
 * (activeId + leaseUntil, gia hạn mỗi lần máy đó hỏi/báo); chỉ máy giữ lượt mới được nhận tài khoản MB và đọc MB,
 * máy khác nhận why "standby" và chờ sẵn (không đăng nhập MB → hai máy không đá phiên nhau).
 * Máy giữ lượt im lặng quá STATION_LEASE_MS, hoặc đọc MB lỗi mạng liền STATION_YIELD_AFTER lần trong khi có máy khác
 * đang chờ → máy chờ hỏi kế tiếp nhận lượt, Telegram báo đổi máy. Máy cũ quay lại thì chờ (không giành lại).
 * Chương trình trạm v19.2 dùng được nguyên (cùng giao thức); mã v19.2 đã cài được chuyển thành "Máy 1".
 */

export const STATION_MIN_VERSION = "19.2.0";
export const STATION_PULL_MS = 60_000;
export const STATION_HEARTBEAT_WRITE_MS = 90_000; // v19.7: ghi "còn sống" tối đa 1 lần/90 giây (vẫn dưới mốc mất kết nối 3,5 phút)
export const STATION_OFFLINE_MS = 210_000; // trễ hơn 3 lần hỏi liền (3,5 phút)
export const STATION_LEASE_MS = 180_000;   // máy giữ lượt im lặng quá 3 phút → máy chờ nhận lượt
export const STATION_YIELD_AFTER = 3;      // lỗi mạng liền 3 lần mà có máy khác đang chờ → nhường lượt
export const STATION_YIELD_MS = 15 * 60_000;
export const STATION_MAX = 5;
// v19.3 nhịp đọc MB (anh Hiệp chốt: chỉ động tới MB khi có đơn đang chờ tiền):
//  - không có đơn chờ (đơn chờ chuyển khoản dưới 3 giờ, đơn đã báo chuyển dưới 24 giờ) → trạm chỉ hỏi MedTran, KHÔNG gọi MB;
//  - có khách vừa mở màn chuyển khoản / vừa tạo đơn trong 10 phút, hoặc trang khách còn đang mở → đọc MB mỗi 20 giây;
//  - còn đơn nhưng cũ hơn → mỗi 3 phút. Lỗi MB thì trạm tự giãn ra (1, 2, 4… tối đa 15 phút; MB từ chối đăng nhập: 1 giờ).
export const STATION_HOT_MS = 20_000;
export const STATION_WARM_MS = 180_000;
export const STATION_IDLE_MS = 30_000;          // máy giữ lượt hỏi MedTran (không gọi MB) mỗi 30 giây khi chưa có đơn
export const STATION_HOT_WINDOW_MS = 10 * 60_000;
export const STATION_PENDING_MAX_MS = 24 * 3600_000;

const stRef = (db: any) => db.collection("payConfig").doc("mbbankStation");

export interface StationRec {
  keyHash: string; keyTail: string; name: string; createdAt: string; createdBy: string;
  lastSeenAt: number; lastReportAt: number; version: string; host: string;
  lastOk: boolean; lastError: string; lastErrorCode: string; errStreak: number; yieldUntil: number; order: number; paused: boolean;
}
export interface StationDoc {
  stations: Record<string, StationRec>;
  activeId: string; leaseUntil: number;
  checkRequestedAt: number; checkDoneAt: number; offlineNotifiedAt: number; hotUntil: number;
  /** v19.7: lúc có đơn chuyển khoản mới / mở lại (events.ts ghi) và lúc trạm vừa xác nhận không có đơn nào đang chờ */
  ordersAt: number; ordersEmptyAt: number;
  legacy?: boolean;
}

const num = (v: any) => (Number(v) > 0 ? Number(v) : 0);
const clip = (v: any, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, n);
const rec = (r: any, order = 0): StationRec => ({
  keyHash: String(r?.keyHash || ""), keyTail: String(r?.keyTail || ""), name: clip(r?.name, 40), createdAt: String(r?.createdAt || ""), createdBy: String(r?.createdBy || ""),
  lastSeenAt: num(r?.lastSeenAt), lastReportAt: num(r?.lastReportAt), version: String(r?.version || ""), host: String(r?.host || ""),
  lastOk: r?.lastOk !== false, lastError: String(r?.lastError || ""), lastErrorCode: String(r?.lastErrorCode || ""),
  errStreak: num(r?.errStreak), yieldUntil: num(r?.yieldUntil), order: num(r?.order) || order, paused: r?.paused === true,
});

/** Đọc tài liệu trạm; tài liệu kiểu v19.2 (một mã ở cấp trên cùng) được hiểu thành một máy "Máy 1" */
function norm(d: any): StationDoc {
  const out: StationDoc = { stations: {}, activeId: String(d?.activeId || ""), leaseUntil: num(d?.leaseUntil), checkRequestedAt: num(d?.checkRequestedAt), checkDoneAt: num(d?.checkDoneAt), offlineNotifiedAt: num(d?.offlineNotifiedAt), hotUntil: num(d?.hotUntil), ordersAt: num(d?.ordersAt), ordersEmptyAt: num(d?.ordersEmptyAt) };
  const m = d?.stations && typeof d.stations === "object" ? d.stations : {};
  for (const [id, r] of Object.entries(m)) if ((r as any)?.keyHash) out.stations[id] = rec(r);
  if (d?.keyHash && !Object.keys(out.stations).length) { out.stations.may1 = rec({ ...d, name: "Máy 1", order: 1 }); out.legacy = true; }
  return out;
}
const docData = (st: StationDoc) => ({ stations: st.stations, activeId: st.activeId, leaseUntil: st.leaseUntil, checkRequestedAt: st.checkRequestedAt, checkDoneAt: st.checkDoneAt, offlineNotifiedAt: st.offlineNotifiedAt, hotUntil: st.hotUntil, ordersAt: st.ordersAt, ordersEmptyAt: st.ordersEmptyAt });

export async function loadStation(db: any): Promise<StationDoc | null> {
  const s = await stRef(db).get().catch(() => null);
  return s?.exists ? norm(s.data() || {}) : null;
}
const list = (st: StationDoc | null) => Object.entries(st?.stations || {}).map(([id, r]) => ({ id, ...r })).sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
export const stationCount = (st: StationDoc | null) => Object.keys(st?.stations || {}).length;
const recOnline = (r: StationRec | undefined, now: number) => !!(r && r.lastSeenAt && now - r.lastSeenAt < STATION_OFFLINE_MS);
const lastAnySeen = (st: StationDoc) => Math.max(0, ...Object.values(st.stations).map(r => r.lastSeenAt));
/** Có ít nhất một máy trạm còn liên lạc */
export const stationOnline = (st: StationDoc | null, now = Date.now()) => !!st && Object.values(st.stations).some(r => recOnline(r, now));
const label = (r: StationRec | undefined, id = "") => (r ? r.name || r.host || `máy …${r.keyTail}` : id || "máy cũ");

/** Thêm một máy trạm (mã riêng). Trả mã MỘT lần để dán vào chương trình trạm. */
export async function newStationKey(db: any, by: string, name = ""): Promise<{ key: string; id: string }> {
  const key = `tram_${randomBytes(24).toString("base64url")}`;
  const id = `s${randomBytes(5).toString("hex")}`;
  await db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    const st = norm(snap.exists ? snap.data() : {});
    if (stationCount(st) >= STATION_MAX) throw Object.assign(new Error(`Tối đa ${STATION_MAX} máy trạm. Thu hồi bớt một máy rồi thêm.`), { status: 400 });
    const order = Math.max(0, ...Object.values(st.stations).map(r => r.order)) + 1;
    st.stations[id] = rec({ keyHash: stationKeyHash(key), keyTail: key.slice(-4), name: clip(name, 40).trim() || `Máy ${order}`, createdAt: new Date().toISOString(), createdBy: by, order }, order);
    trx.set(stRef(db), docData(st)); // ghi lại toàn bộ (cũng chuyển tài liệu kiểu v19.2 sang kiểu mới)
  });
  return { key, id };
}
/** Thu hồi một máy (id), hoặc tất cả khi không truyền id */
export async function revokeStation(db: any, id?: string) {
  if (!id) { await stRef(db).delete(); return; }
  await db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    if (!snap.exists) return;
    const st = norm(snap.data());
    delete st.stations[id];
    if (st.activeId === id) { st.activeId = ""; st.leaseUntil = 0; }
    if (!stationCount(st)) trx.delete(stRef(db)); else trx.set(stRef(db), docData(st));
  });
}
export async function renameStation(db: any, id: string, name: string) {
  await db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    if (!snap.exists) return;
    const st = norm(snap.data());
    if (!st.stations[id]) return;
    st.stations[id].name = clip(name, 40).trim() || st.stations[id].name;
    trx.set(stRef(db), docData(st));
  });
}

/** Khách đang mở màn chuyển khoản (trang khách hỏi máy chủ) → máy trạm đọc MB dày hơn trong 2 phút tới. Ghi tối đa ~1 lần/phút. */
export async function markStationHot(db: any, st: StationDoc | null) {
  const now = Date.now();
  if (!st || !stationCount(st) || st.hotUntil > now + 60_000) return;
  await stRef(db).set({ hotUntil: now + 120_000 }, { merge: true }).catch(() => {});
}

/**
 * v19.7: có đơn chuyển khoản mới (hoặc mở lại đơn cũ) → đánh dấu để trạm đọc lại danh sách đơn ở lần hỏi kế tiếp.
 * Chỉ sửa khi đã có tài liệu trạm (update, không tạo mới); lỗi thì bỏ qua (trạm vẫn tự đọc lại sau tối đa 5 phút).
 */
export async function stampStationOrders(db: any) {
  await stRef(db).update({ ordersAt: Date.now() }).catch(() => {});
}
/** v19.7: trang khách hỏi trạng thái mỗi 20 giây → đọc tài liệu trạm qua bộ nhớ đệm 15 giây */
export const loadStationCached = (db: any) => memo("st:doc", 15_000, () => loadStation(db));

/** Tạm dừng / chạy lại một máy (máy tạm dừng không đọc MB, đang giữ lượt thì trả lượt ở lần hỏi kế tiếp) */
export async function setStationPaused(db: any, id: string, paused: boolean): Promise<string> {
  return db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    const st = norm(snap.exists ? snap.data() : {});
    if (!st.stations[id]) return "Không thấy máy trạm này (có thể đã bị thu hồi).";
    st.stations[id].paused = paused;
    if (paused && st.activeId === id) { st.activeId = ""; st.leaseUntil = 0; }
    trx.set(stRef(db), docData(st));
    return "";
  });
}
/** Chọn máy đọc MB (máy phải đang liên lạc và không tạm dừng). Máy đang đọc chuyển sang chờ ở lần hỏi kế tiếp. */
export async function makeStationActive(db: any, id: string): Promise<string> {
  return db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    const st = norm(snap.exists ? snap.data() : {});
    const r = st.stations[id];
    const now = Date.now();
    if (!r) return "Không thấy máy trạm này (có thể đã bị thu hồi).";
    if (r.paused) return `${label(r)} đang tạm dừng, chạy lại trước đã.`;
    if (!recOnline(r, now)) return `${label(r)} đang mất kết nối, chưa giao được.`;
    st.activeId = id; st.leaseUntil = now + STATION_LEASE_MS; r.yieldUntil = 0; r.errStreak = 0;
    trx.set(stRef(db), docData(st));
    return "";
  });
}
/** Tóm tắt trạng thái các máy trạm cho Telegram (lệnh /tram); không có mã trạm */
export function stationSummaryHtml(st: StationDoc | null, mode: string, enabled: boolean): string {
  const now = Date.now();
  const rows = list(st);
  if (!rows.length) return "📡 <b>Trạm MB ở nhà</b>: chưa có máy nào. Thêm máy ở Quản trị → Ngân hàng tự động → MB Bank.";
  const leaseOk = !!st && !!st.stations[st.activeId] && st.leaseUntil > now;
  const ago = (t: number) => { if (!t) return "chưa liên lạc"; const s = Math.round((now - t) / 1000); return s < 90 ? `${s} giây trước` : s < 5400 ? `${Math.round(s / 60)} phút trước` : `${Math.round(s / 3600)} giờ trước`; };
  const on = rows.filter(r => recOnline(r, now)).length;
  const head = `📡 <b>Trạm MB ở nhà</b>: ${on}/${rows.length} máy đang liên lạc` + (!enabled ? " · MB tự động đang TẮT" : mode !== "station" ? " · đang đọc bằng máy chủ, không dùng trạm" : "");
  const lines = rows.map(r => {
    const state = r.paused ? "⏸ tạm dừng" : !recOnline(r, now) ? "🔴 mất kết nối" : leaseOk && st!.activeId === r.id ? "🟢 đang đọc MB" : "🟡 chờ sẵn";
    return `• <b>${tgEsc(r.name || `Máy ${r.order}`)}</b>: ${state} · liên lạc ${ago(r.lastSeenAt)}${r.version ? ` · bản ${tgEsc(r.version)}` : ""}${!r.lastOk && r.lastError ? `\n   lỗi gần nhất: ${tgEsc(r.lastError.slice(0, 120))}` : ""}`;
  });
  return [head, ...lines].join("\n");
}
/** Nút cho tin /tram: giao đọc MB cho máy đang chờ, tạm dừng / chạy lại từng máy */
export function stationTelegramButtons(st: StationDoc | null): { text: string; data: string }[][] {
  const now = Date.now();
  const leaseOk = !!st && !!st.stations[st.activeId] && st.leaseUntil > now;
  return list(st).slice(0, STATION_MAX).map(r => {
    const name = (r.name || `Máy ${r.order}`).slice(0, 18);
    const row: { text: string; data: string }[] = [];
    if (!r.paused && recOnline(r, now) && !(leaseOk && st!.activeId === r.id)) row.push({ text: `▶ ${name} đọc MB`, data: `tsw:${r.id}` });
    row.push(r.paused ? { text: `↻ Chạy lại ${name}`, data: `tsr:${r.id}` } : { text: `⏸ Dừng ${name}`, data: `tsp:${r.id}` });
    return row;
  }).concat([[{ text: "🔄 Cập nhật", data: "tst:all" }]]);
}

/** Quản trị bấm "Kiểm tra ngay" khi đang dùng trạm: máy giữ lượt đọc MB ở lần hỏi kế tiếp (≤ 60 giây) */
export async function requestStationCheck(db: any) { await stRef(db).set({ checkRequestedAt: Date.now() }, { merge: true }); }

function keyFrom(req: any) { return /^Station\s+(\S{10,200})$/i.exec(String(req.headers?.authorization || "").trim())?.[1] || ""; }
function findId(st: StationDoc | null, key: string): string {
  if (!st || !key) return "";
  const a = Buffer.from(stationKeyHash(key));
  let hit = "";
  for (const [id, r] of Object.entries(st.stations)) {
    const b = Buffer.from(String(r.keyHash));
    if (a.length === b.length && timingSafeEqual(a, b)) hit = id; // so hết, không dừng sớm
  }
  return hit;
}

interface Contact { st: StationDoc; id: string; me: StationRec; active: boolean; takeover?: { from: string; fromName: string; why: "silent" | "errors" | "" }; reconnect: boolean; force: boolean }

/**
 * Ghi "máy này vừa liên lạc" và giành / gia hạn lượt đọc trong một giao dịch Firestore (hai máy hỏi cùng lúc
 * thì chỉ một máy nhận lượt). report = kết quả đọc MB (ok / lỗi mạng / lỗi khác) để tính chuyện nhường lượt.
 */
async function contact(db: any, key: string, b: any, report?: { ok: boolean; net: boolean; extra: Record<string, any> }): Promise<Contact | null> {
  return db.runTransaction(async (trx: any) => {
    const snap = await trx.get(stRef(db));
    if (!snap.exists) return null;
    const st = norm(snap.data());
    const id = findId(st, key);
    if (!id) return null;
    const now = Date.now();
    const me = st.stations[id];
    const prevSeen = me.lastSeenAt, prevLease = st.leaseUntil;
    const before = JSON.stringify(docData({ ...st, leaseUntil: 0, stations: { ...st.stations, [id]: { ...me, lastSeenAt: 0 } } }));
    const wasDown = !!(st.offlineNotifiedAt && st.offlineNotifiedAt >= lastAnySeen(st));
    me.lastSeenAt = now; me.version = clip(b?.version, 20); me.host = clip(b?.host, 60);
    if (report) {
      Object.assign(me, report.extra, { lastReportAt: now });
      me.errStreak = report.ok ? 0 : report.net ? me.errStreak + 1 : me.errStreak;
    }
    const others = Object.entries(st.stations).filter(([oid, r]) => oid !== id && !r.paused && recOnline(r, now));
    if (me.paused && st.activeId === id) { st.activeId = ""; st.leaseUntil = 0; } // máy bị tạm dừng: trả lượt ngay
    // nhường lượt: đọc MB lỗi mạng liền nhiều lần mà có máy khác đang chờ
    if (report && !report.ok && report.net && st.activeId === id && me.errStreak >= STATION_YIELD_AFTER && others.length) {
      me.yieldUntil = now + STATION_YIELD_MS; me.errStreak = 0;
      st.activeId = ""; st.leaseUntil = 0;
    }
    const cur = st.stations[st.activeId];
    const leaseOk = !!cur && st.leaseUntil > now;
    let takeover: Contact["takeover"];
    let active = st.activeId === id && leaseOk;
    if (!leaseOk && !me.paused) {
      const yielding = me.yieldUntil > now && others.some(([, r]) => !(r.yieldUntil > now));
      if (!yielding) {
        if (st.activeId && st.activeId !== id) takeover = { from: st.activeId, fromName: label(cur, st.activeId), why: cur ? (cur.yieldUntil > now ? "errors" : "silent") : "" };
        st.activeId = id; active = true;
      }
    }
    if (active) st.leaseUntil = now + STATION_LEASE_MS;
    if (wasDown) st.offlineNotifiedAt = 0;
    const force = active && st.checkRequestedAt > st.checkDoneAt;
    if (report && force && b?.force) st.checkDoneAt = now;
    // v19.7: lần hỏi chỉ để "báo còn sống" (không đổi gì khác) → ghi tối đa 1 lần/90 giây mỗi máy thay vì mỗi lần hỏi
    const after = JSON.stringify(docData({ ...st, leaseUntil: 0, stations: { ...st.stations, [id]: { ...me, lastSeenAt: 0 } } }));
    const quiet = !report && before === after && prevSeen && now - prevSeen < STATION_HEARTBEAT_WRITE_MS
      && (active ? prevLease - now >= STATION_LEASE_MS - STATION_HEARTBEAT_WRITE_MS : st.leaseUntil === prevLease);
    if (quiet) { me.lastSeenAt = prevSeen; st.leaseUntil = prevLease; }
    else trx.set(stRef(db), docData(st));
    return { st, id, me, active, takeover, reconnect: wasDown, force };
  });
}

async function announce(db: any, c: Contact) {
  if (c.reconnect) await notify(db, "station", `✅ <b>Trạm MB ở nhà đã kết nối lại</b> (${tgEsc(label(c.me))}). Đơn chuyển khoản lại được tự duyệt.`).catch(() => {});
  else if (c.takeover && c.takeover.why) await notify(db, "station",
    `🔁 <b>Trạm dự phòng nhận việc</b>: ${tgEsc(label(c.me))} thay ${tgEsc(c.takeover.fromName)} đọc MB` +
    (c.takeover.why === "errors" ? ` (${tgEsc(c.takeover.fromName)} đọc MB lỗi liền nhiều lần).` : ` (${tgEsc(c.takeover.fromName)} im lặng quá ${Math.round(STATION_LEASE_MS / 60_000)} phút).`)).catch(() => {});
}

/** Không còn máy trạm nào liên lạc (khách đang chờ tiền hoặc dịch vụ hẹn giờ phát hiện) → báo Telegram một lần */
export async function noteStationOffline(db: any, st: StationDoc | null) {
  if (!st || !stationCount(st) || stationOnline(st)) return;
  const last = lastAnySeen(st);
  if (st.offlineNotifiedAt && st.offlineNotifiedAt >= last) return; // đã báo
  await stRef(db).set({ offlineNotifiedAt: Date.now() }, { merge: true });
  const v = new Date(last + 7 * 3600_000).toISOString(); // giờ Việt Nam
  const when = last ? `${v.slice(11, 16)} ngày ${v.slice(8, 10)}/${v.slice(5, 7)}` : "";
  const many = stationCount(st) > 1;
  await notify(db, "station",
    `⚠️ <b>Trạm MB ở nhà mất kết nối</b>${many ? " (tất cả máy trạm)" : ""}${when ? ` (báo lần cuối lúc ${when})` : " (chưa kết nối lần nào)"}.\n` +
    `Đơn chuyển khoản tạm thời duyệt tay như cũ. Kiểm tra máy ở nhà còn bật, còn mạng, chưa ngủ.`,
    [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=payments` }]).catch(() => {});
}

/** v19.7: xác nhận "không có đơn" còn dùng được tối đa 5 phút, và chỉ khi sau đó chưa có đơn mới / khách mở màn chuyển khoản */
export const STATION_EMPTY_TRUST_MS = 5 * 60_000;
export function ordersKnownEmpty(st: StationDoc, now = Date.now()) {
  const e = st.ordersEmptyAt;
  if (!e || now - e > STATION_EMPTY_TRUST_MS) return false;
  const hotMarkedAt = st.hotUntil ? st.hotUntil - 120_000 : 0; // markStationHot ghi hotUntil = lúc đánh dấu + 2 phút
  return e > st.ordersAt && e > hotMarkedAt;
}

const BAD_KEY = "Mã trạm không đúng hoặc đã bị thu hồi. Tạo mã mới ở Quản trị → Ngân hàng tự động rồi chạy lại cai-dat.bat.";

/** Trạm hỏi việc (mỗi 60 giây) */
export async function stationPull(db: any, req: any, res: any) {
  const key = keyFrom(req);
  const b = req.body || {};
  const c = key ? await contact(db, key, b) : null;
  if (!c) return res.status(401).json({ ok: false, error: BAD_KEY });
  await announce(db, c);
  const now = Date.now();
  const base: any = { ok: true, serverTime: now, pullMs: c.active ? STATION_IDLE_MS : STATION_PULL_MS, minVersion: STATION_MIN_VERSION, update: !versionAtLeast(String(b.version || ""), STATION_MIN_VERSION), station: label(c.me), active: c.active };
  const idle = (why: string, message: string) => res.status(200).json({ ...base, run: false, why, message });

  const cfg = await loadMbConfigCached(db); // v19.7: bộ nhớ đệm 60 giây
  if (!cfg.enabled) return idle("off", "MB Bank tự động đang tắt ở Quản trị.");
  if (cfg.mode !== "station") return idle("mode", "Quản trị chưa chọn \"Đọc bằng trạm ở nhà\".");
  if (cfg.authBlock) return idle("blocked", `Đang tạm dừng vì MB từ chối đăng nhập (${cfg.authBlock.code}). Sửa tài khoản MB ở Quản trị hoặc bấm Thử lại.`);
  if (c.me.paused) return idle("paused", "Máy này đang tạm dừng (Quản trị hoặc Telegram). Bấm Chạy lại để dùng tiếp.");
  if (!c.active) return idle("standby", `Máy dự phòng: ${label(c.st.stations[c.st.activeId], "máy khác")} đang đọc MB, máy này chờ sẵn và tự thay khi máy kia tắt.`);
  const creds = await getMbCredsCached(db); // v19.7: bộ nhớ đệm 5 phút
  if (!creds.hasCreds) return idle("nocreds", "Chưa lưu (hoặc chưa mở được) tài khoản MB ở Quản trị.");
  const account = await receivingAccount(db, creds);
  if (!account) return idle("noaccount", "Chưa có số tài khoản nhận.");
  // v19.7: lần trước đã thấy không có đơn nào, từ đó chưa có đơn mới, chưa có khách mở màn chuyển khoản → khỏi đọc lại
  if (!c.force && ordersKnownEmpty(c.st, now)) return idle("noorders", "Không có đơn nào đang chờ tiền (không gọi MB).");
  const all = await openOrders(db);
  const orders = all.filter(o => o.status === "awaiting" || !o.at || now - o.at < STATION_PENDING_MAX_MS);
  if (!orders.length && !c.force) {
    await stRef(db).update({ ordersEmptyAt: now }).catch(() => {});
    return idle("noorders", "Không có đơn nào đang chờ tiền (không gọi MB).");
  }
  const hot = c.st.hotUntil > now || orders.some(o => o.at && now - o.at < STATION_HOT_WINDOW_MS);
  const every = hot ? STATION_HOT_MS : STATION_WARM_MS;
  return res.status(200).json({
    ...base, pullMs: hot ? STATION_HOT_MS : STATION_IDLE_MS, readMs: every, hot, run: true, force: c.force, orders: orders.length,
    amounts: [...new Set(all.map(o => o.amount).filter(x => x > 0))].slice(0, 200),
    cutoff: mbCutoff(cfg, now),
    credsTag: credsTag(creds).slice(0, 16),
    box: wrapForStation({ u: creds.username, p: creds.password, a: account }, key),
  });
}

const NET = ["TIMEOUT", "DNS", "NET"];

/** Trạm gửi kết quả một lượt đọc MB (nhận cả từ máy vừa mất lượt: giao dịch vẫn là thật, chống trùng theo mã giao dịch) */
export async function stationReport(db: any, req: any, res: any) {
  const key = keyFrom(req);
  const b = req.body || {};
  if (!key) return res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi." });
  const now = Date.now();
  const cfg = await loadMbConfig(db);
  if (!cfg.enabled || cfg.mode !== "station") {
    const c = await contact(db, key, b);
    return c ? res.status(200).json({ ok: false, ignored: true }) : res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi." });
  }

  const err = b.error && typeof b.error === "object" ? b.error : null;
  if (err) {
    const isAuth = err.auth === true;
    const code = clip(err.code, 40), message = `Trạm ở nhà: ${clip(err.message, 260)}`;
    const c = await contact(db, key, b, { ok: false, net: NET.includes(code), extra: { lastOk: false, lastError: message, lastErrorCode: code } });
    if (!c) return res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi." });
    await announce(db, c);
    if (!(isAuth && cfg.authBlock)) await recordMbError(db, "station", { isAuth, code, message: stationCount(c.st) > 1 ? message.replace("Trạm ở nhà:", `Trạm ở nhà (${label(c.me)}):`) : message });
    return res.status(200).json({ ok: true, blocked: isAuth, active: c.active });
  }

  // xác thực trước khi đối soát (không xử lý giao dịch của mã lạ)
  const stNow = await loadStation(db);
  const pre = findId(stNow, key);
  if (!pre) return res.status(401).json({ ok: false, error: "Mã trạm không đúng hoặc đã bị thu hồi." });
  const raw: any[] = Array.isArray(b.txs) ? b.txs.slice(0, 100) : [];
  const txs: RawMbTx[] = raw.map(t => ({
    refNo: clip(t?.refNo, 80), creditAmount: Math.round(Number(t?.creditAmount) || 0), description: clip(t?.description, 400),
    transactionDate: clip(t?.transactionDate, 40), postDate: clip(t?.postDate, 40), accountNumber: clip(t?.accountNumber, 30).replace(/\D/g, ""),
  }));
  const orders = await openOrders(db);
  const r: PollResult = { ran: true, credits: 0, candidates: 0, approved: 0, unmatched: 0, others: 0, at: new Date().toISOString() };
  await processMbTxs(db, cfg, orders, txs, now, r, label(stNow?.stations[pre], pre)); // v19.4: tên máy trạm vào tin "Tiền về"
  // giao dịch trạm đã bỏ qua tại chỗ (không có mã, không đúng số tiền đơn nào): chỉ đếm, trạm không gửi nội dung
  const skipped = Math.max(0, Math.min(10_000, Math.round(Number(b.others) || 0)));
  r.credits = (r.credits || 0) + skipped; r.others = (r.others || 0) + skipped;
  await recordMbOk(db, "station", r);
  const c = await contact(db, key, b, { ok: true, net: false, extra: { lastOk: true, lastError: "", lastErrorCode: "" } });
  if (c) await announce(db, c);
  return res.status(200).json({ ok: true, credits: r.credits, candidates: r.candidates, approved: r.approved, unmatched: r.unmatched, active: !!c?.active });
}

/** Trạng thái trạm cho Quản trị (không có mã trạm, chỉ 4 ký tự cuối) */
export async function stationAdminState(db: any) {
  const st = await loadStation(db);
  const now = Date.now();
  const iso = (t: any) => (Number(t) > 0 ? new Date(Number(t)).toISOString() : null);
  const leaseOk = !!st && !!st.stations[st.activeId] && st.leaseUntil > now;
  const stations = list(st).map(r => ({
    id: r.id, name: r.name || `Máy ${r.order}`, keyTail: r.keyTail, createdAt: r.createdAt || null,
    online: recOnline(r, now), active: leaseOk && st!.activeId === r.id,
    lastSeenAt: iso(r.lastSeenAt), lastReportAt: iso(r.lastReportAt), version: r.version, host: r.host,
    outdated: !!r.version && !versionAtLeast(r.version, STATION_MIN_VERSION),
    lastOk: r.lastOk, lastError: r.lastError, lastErrorCode: r.lastErrorCode, paused: r.paused,
  }));
  const act = stations.find(x => x.active) || stations.find(x => x.online) || stations[0];
  return {
    // tóm tắt (máy đang đọc MB, hoặc máy liên lạc gần nhất) — giữ các trường của v19.2
    hasKey: stations.length > 0, keyTail: act?.keyTail || "", createdAt: act?.createdAt || null,
    online: stationOnline(st, now), lastSeenAt: act?.lastSeenAt || null, lastReportAt: act?.lastReportAt || null,
    version: act?.version || "", host: act?.host || "", minVersion: STATION_MIN_VERSION, outdated: stations.some(x => x.outdated),
    lastOk: act ? act.lastOk : true, lastError: act?.lastError || "", lastErrorCode: act?.lastErrorCode || "",
    checkPending: !!st && st.checkRequestedAt > st.checkDoneAt,
    serverUrl: APP_URL,
    // v19.3
    stations, activeId: leaseOk ? st!.activeId : "", maxStations: STATION_MAX,
  };
}
