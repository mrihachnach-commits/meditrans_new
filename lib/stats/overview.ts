import { Timestamp } from "firebase-admin/firestore";
import { requireAdminDb, sendApiError } from "../../api/_utils.js";
import { requirePerm, assertPerm } from "../admin/perms.js";
import { stationAdminState } from "../pay/mbbank/station.js";
import { KINDS, ERRS } from "./translationStats.js";
import { memo } from "../cache/memo.js";
import { closeStaleAwaiting } from "../pay/expireAwaiting.js";

/**
 * v19.3: Tổng quan kinh doanh (trang /app/tong-quan, tự làm mới 30 giây).
 *  GET /api/admin/overview  → mọi số liệu của trang trong một lần gọi.
 *
 * Quyền: kiểm tra ở máy chủ — Quản trị viên chính, hoặc nhóm quản trị có đủ 3 quyền Doanh thu + Thống kê dịch + Tài khoản.
 *
 * Giữ chi phí đọc Firestore thấp khi trang để mở cả ngày:
 *  - Phần "chậm" (tổng thành viên, thành viên còn hạn trả phí, thành viên mới 30 ngày, giao dịch 30 ngày) tính lại
 *    tối đa 30 phút một lần (v19.7), lưu ở adminCache/overview (mọi máy chủ dùng chung) → các lần làm mới khác chỉ tốn 1 lượt đọc.
 *  - Phần "sống" (hôm nay) dùng truy vấn đếm (count) và truy vấn theo ngày, mỗi lần vài lượt đọc.
 *  - Số trang dịch đọc từ tài liệu cộng dồn toàn trang translationTotals/{YYYY-MM} (1 tài liệu / tháng), máy chủ ghi
 *    cùng lúc với thống kê từng người. Tháng chưa có tài liệu này (dữ liệu trước v19.3) được cộng lại MỘT lần.
 */
const DAY = 86_400_000;
const VN_OFFSET = 7 * 3_600_000;
// v19.7: phần chậm 30 phút (trước 5), kết quả dùng chung 45 giây (trước 15) — trang tự làm mới 60 giây
const SLOW_MS = 30 * 60_000; // v19.7: biểu đồ 30 ngày tính lại mỗi 30 phút (trước 5 phút, rồi 10 phút)
const LIVE_MS = 45_000;
const vnDay = (t: number) => new Date(t + VN_OFFSET).toISOString().slice(0, 10);
const vnStart = (day: string) => Date.parse(`${day}T00:00:00Z`) - VN_OFFSET;
const ms = (v: any): number | null => {
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "number") return v;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v._seconds === "number") return v._seconds * 1000;
  return null;
};
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const PKG_SHORT: Record<string, string> = { level2: "Level 2", level3: "Level 3", level4: "Level 4", storage: "Lưu trữ", keysupport: "Hỗ trợ key" };

/** Che bớt email khi hiện trên màn hình treo tường: "nguyenvana@gmail.com" → "ngu•••@gmail.com" */
export function maskEmail(e: string): string {
  const s = String(e || "").trim();
  const at = s.indexOf("@");
  if (at < 1) return s ? s.slice(0, 2) + "•••" : "";
  return s.slice(0, Math.min(3, at)) + "•••" + s.slice(at);
}

type Tx = { id: string; at: number; amount: number; who: string };

async function countOf(q: any): Promise<number> {
  try { const s = await q.count().get(); return num(s.data()?.count); } catch { return 0; }
}
/** Thành viên tạo từ mốc t: createdAt có thể là Timestamp (đăng ký) hoặc chuỗi ISO (quản trị tạo) — đếm cả hai */
async function countNewUsers(db: any, t: number): Promise<number> {
  const col = db.collection("users");
  const [a, b] = await Promise.all([
    countOf(col.where("createdAt", ">=", Timestamp.fromMillis(t))),
    countOf(col.where("createdAt", ">=", new Date(t).toISOString()).where("createdAt", "<=", "\uf8ff")),
  ]);
  return a + b;
}
function approvedTx(docs: any[], fromMs: number): Tx[] {
  const out: Tx[] = [];
  for (const d of docs) {
    const x: any = d.data() || {};
    if (x.status !== "approved" || (x.mode || "transfer") !== "transfer") continue;
    const at = ms(x.decidedAt) ?? ms(x.updatedAt) ?? ms(x.createdAt);
    if (at == null || at < fromMs) continue;
    out.push({ id: d.id, at, amount: Math.max(0, Math.round(num(x.amount))), who: String(x.uid || x.email || d.id).toLowerCase() });
  }
  return out;
}

/** Tổng số trang dịch toàn trang theo tháng. Chưa có (dữ liệu trước v19.3) → cộng lại từ thống kê từng người, một lần. */
export async function translationTotals(db: any, month: string): Promise<any> {
  const ref = db.collection("translationTotals").doc(month);
  const snap = await ref.get();
  if (snap.exists && (snap.data() || {}).backfilledAt) return snap.data() || {};
  return db.runTransaction(async (tx: any) => {
    const cur = await tx.get(ref);
    if (cur.exists && (cur.data() || {}).backfilledAt) return cur.data() || {};
    const users = await tx.get(db.collection("translationStats").where("month", "==", month));
    const agg: any = { month, t: {}, d: {}, err: {}, dev: {}, docs: 0 };
    const add = (o: any, k: string, v: any) => { const n = num(v); if (n) o[k] = (o[k] || 0) + n; };
    for (const u of users.docs) {
      const x: any = u.data() || {};
      for (const k of KINDS) {
        const t = x.t?.[k]; if (!t) continue;
        const o = (agg.t[k] ||= {}); for (const f of ["ok", "fail", "ms", "redo"]) add(o, f, t[f]);
      }
      for (const [dd, dv] of Object.entries<any>(x.d || {})) {
        const od = (agg.d[dd] ||= {});
        for (const k of KINDS) {
          const t = dv?.[k]; if (!t) continue;
          const o = (od[k] ||= {}); for (const f of ["ok", "fail", "ms", "redo"]) add(o, f, t[f]);
        }
        add(od, "docs", dv?.docs);
      }
      for (const k of ERRS) add(agg.err, k, x.err?.[k]);
      for (const [k, v] of Object.entries<any>(x.dev || {})) add(agg.dev, k, v);
      agg.docs += num(x.docs);
    }
    agg.backfilledAt = Timestamp.now();
    tx.set(ref, agg);
    return agg;
  });
}

async function computeSlow(db: any, now: number) {
  const today = vnDay(now);
  const start30 = vnStart(today) - 29 * DAY;
  const users = db.collection("users");
  const [total, paidActive, newTs, newStr, decided] = await Promise.all([
    countOf(users),
    countOf(users.where("levelExpiresAt", ">", Timestamp.fromMillis(now))),
    users.where("createdAt", ">=", Timestamp.fromMillis(start30)).select("createdAt").get(),
    users.where("createdAt", ">=", new Date(start30).toISOString()).where("createdAt", "<=", "\uf8ff").select("createdAt").get(),
    db.collection("upgradeRequests").where("decidedAt", ">=", Timestamp.fromMillis(start30)).get(),
  ]);
  const newByDay: Record<string, number> = {};
  for (const d of [...newTs.docs, ...newStr.docs]) {
    const t = ms((d.data() || {}).createdAt); if (t == null || t < start30) continue;
    const k = vnDay(t); newByDay[k] = (newByDay[k] || 0) + 1;
  }
  return { at: now, day: today, total, paidActive, newByDay, tx: approvedTx(decided.docs, start30) };
}

let memSlow: any = null;
async function getSlow(db: any, now: number) {
  if (memSlow && now - memSlow.at < SLOW_MS && memSlow.day === vnDay(now)) return memSlow;
  const ref = db.collection("adminCache").doc("overview");
  const c = await ref.get().catch(() => null);
  const s: any = c?.exists ? c.data()?.slow : null;
  if (s && now - num(s.at) < SLOW_MS && s.day === vnDay(now)) return (memSlow = s);
  const fresh = await computeSlow(db, now);
  await ref.set({ slow: fresh }).catch(() => {});
  return (memSlow = fresh);
}

let memLive: { at: number; key: string; data: any } | null = null;

export async function buildOverview(db: any, now = Date.now()) {
  const today = vnDay(now), t0 = vnStart(today);
  const days: string[] = [];
  for (let i = 29; i >= 0; i--) days.push(vnDay(t0 - i * DAY + 3_600_000));
  const month = today.slice(0, 7);
  const prevMonth = vnDay(vnStart(`${month}-01`) - DAY).slice(0, 7);

  const [slow, newToday, todaySnap, openSnap, curTot, prevTot, activeToday, station] = await Promise.all([
    getSlow(db, now),
    countNewUsers(db, t0),
    db.collection("upgradeRequests").where("decidedAt", ">=", Timestamp.fromMillis(t0)).get(),
    db.collection("upgradeRequests").where("status", "in", ["pending", "awaiting"]).get(),
    // v19.7: tháng này giữ 60 giây, tháng trước (không còn đổi) giữ 1 giờ
    memo(`ov:tot:${month}`, 60_000, () => translationTotals(db, month)),
    memo(`ov:tot:${prevMonth}`, 3_600_000, () => translationTotals(db, prevMonth)),
    countOf(db.collection("translationStats").where("lastDay", "==", today)),
    stationAdminState(db).catch(() => null),
  ]);

  // ---- Thành viên ----
  const memberSeries = days.map(day => ({ day, n: day === today ? newToday : num(slow.newByDay?.[day]) }));
  const sumLast = (arr: any[], k: string, n: number) => arr.slice(-n).reduce((s, x) => s + num(x[k]), 0);

  // ---- Doanh thu: giao dịch 30 ngày (phần chậm) + hôm nay (phần sống) ----
  const txMap = new Map<string, Tx>();
  for (const t of (slow.tx || []) as Tx[]) txMap.set(t.id, t);
  for (const t of approvedTx(todaySnap.docs, t0)) txMap.set(t.id, t);
  const txs = [...txMap.values()];
  const win = (n: number) => { const from = t0 - (n - 1) * DAY; const a = txs.filter(t => t.at >= from); return { revenue: a.reduce((s, t) => s + t.amount, 0), orders: a.length, payers: new Set(a.map(t => t.who)).size }; };
  const w1 = win(1), w7 = win(7), w30 = win(30);
  const revSeries = days.map(day => ({ day, revenue: 0, orders: 0 }));
  const idx: Record<string, number> = Object.fromEntries(days.map((d, i) => [d, i]));
  for (const t of txs) { const i = idx[vnDay(t.at)]; if (i != null) { revSeries[i].revenue += t.amount; revSeries[i].orders++; } }

  // ---- Dịch ----
  const totFor = (day: string) => (day.slice(0, 7) === month ? curTot : day.slice(0, 7) === prevMonth ? prevTot : null);
  const dayCell = (day: string) => {
    const c: any = totFor(day)?.d?.[day.slice(8, 10)] || {};
    let ok = 0, fail = 0;
    for (const k of KINDS) { ok += num(c[k]?.ok); fail += num(c[k]?.fail); }
    return { day, ok, fail, docs: num(c.docs) };
  };
  const trSeries = days.map(dayCell);
  const kinds: Record<string, number> = {};
  for (const k of KINDS) kinds[k] = 0;
  for (const day of days) {
    const c: any = totFor(day)?.d?.[day.slice(8, 10)] || {};
    for (const k of KINDS) kinds[k] += num(c[k]?.ok);
  }
  const errMonth: Record<string, number> = {};
  for (const k of ERRS) errMonth[k] = num(curTot?.err?.[k]);

  // ---- Đơn hàng đang mở ----
  // v19.7: đơn chưa báo chuyển khoản quá 24 giờ → tự đóng (lần sau khỏi đọc lại)
  const closedNow = await closeStaleAwaiting(db, openSnap.docs, now);
  const open = openSnap.docs.filter((d: any) => !closedNow.has(d.id)).map((d: any) => ({ id: d.id, x: d.data() || {} }))
    .map(({ id, x }: any) => ({ id, status: String(x.status), at: ms(x.updatedAt) ?? ms(x.createdAt) ?? 0, amount: Math.max(0, Math.round(num(x.amount))), pkg: PKG_SHORT[x.pkg] || String(x.pkg || ""), who: maskEmail(x.email) }));
  const pending = open.filter((o: any) => o.status === "pending");
  const awaiting = open.filter((o: any) => o.status === "awaiting" && now - o.at < DAY);
  const recent = [...pending, ...awaiting].sort((a: any, b: any) => b.at - a.at).slice(0, 4).map(({ id, ...o }: any) => o);

  return {
    at: now, today, slowAt: num(slow.at),
    members: { today: newToday, d7: sumLast(memberSeries, "n", 7), d30: sumLast(memberSeries, "n", 30), total: num(slow.total), paidActive: num(slow.paidActive), series: memberSeries },
    revenue: {
      today: w1.revenue, d7: w7.revenue, d30: w30.revenue,
      orders: { today: w1.orders, d7: w7.orders, d30: w30.orders },
      payers: { today: w1.payers, d7: w7.payers, d30: w30.payers },
      series: revSeries,
    },
    translate: {
      ok: { today: sumLast(trSeries, "ok", 1), d7: sumLast(trSeries, "ok", 7), d30: sumLast(trSeries, "ok", 30) },
      fail: { today: sumLast(trSeries, "fail", 1), d7: sumLast(trSeries, "fail", 7), d30: sumLast(trSeries, "fail", 30) },
      docs: { today: sumLast(trSeries, "docs", 1), d7: sumLast(trSeries, "docs", 7), d30: sumLast(trSeries, "docs", 30) },
      activeToday, series: trSeries, kinds, errMonth,
    },
    orders: { pending: pending.length, awaiting: awaiting.length, recent },
    station: station ? {
      total: station.stations.length, online: station.stations.filter((s: any) => s.online && !s.paused).length,
      lastReportAt: station.lastReportAt,
      list: station.stations.map((s: any) => ({ name: s.name, state: s.paused ? "paused" : s.active ? "active" : s.online ? "standby" : s.lastSeenAt ? "offline" : "never" })),
    } : null,
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
    const ctx = await requirePerm(req, "revenue");
    assertPerm(ctx, "stats");
    assertPerm(ctx, "users");
    const db = requireAdminDb();
    const now = Date.now();
    // nhiều tab / thiết bị cùng mở trong 15 giây → dùng lại kết quả vừa tính (máy chủ đang chạy)
    if (memLive && now - memLive.at < LIVE_MS && memLive.key === vnDay(now)) return res.status(200).json({ ok: true, ...memLive.data });
    const data = await buildOverview(db, now);
    memLive = { at: now, key: vnDay(now), data };
    return res.status(200).json({ ok: true, ...data });
  } catch (err: any) { return sendApiError(res, err); }
}

/** chỉ dùng cho kiểm thử */
export function clearOverviewCache() { memSlow = null; memLive = null; }
