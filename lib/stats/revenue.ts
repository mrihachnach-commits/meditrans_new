import { requireAdminDb, sendApiError } from "../../api/_utils.js";
import { memo } from "../cache/memo.js";

/**
 * v12.23: Báo cáo doanh thu (quyền "revenue", chỉ xem — không sửa, không duyệt).
 *  GET /api/admin/revenue?from=YYYY-MM-DD&to=YYYY-MM-DD   (ngày theo giờ Việt Nam, tối đa 400 ngày)
 *
 * Nguồn dữ liệu có sẵn, không ghi thêm gì:
 *  - upgradeRequests status 'approved'  → giao dịch. mode 'transfer' = có thu tiền; 'demo' / 'nobank' = nâng cấp không thu tiền.
 *    amount = giá gói lúc tạo yêu cầu (đã trừ khuyến mãi), paidAmount = tiền SePay ghi nhận (nếu có).
 *  - upgradeRequests status 'pending' / 'awaiting' → đang chờ.
 *  - payEvents (SePay) trong khoảng ngày → tiền về chưa khớp / chờ duyệt tay.
 *  - users → số tài khoản trả phí đang còn hạn theo Level, gói Lưu trữ, sắp hết hạn, tài khoản mới.
 */
const DAY = 86_400_000;
const VN_OFFSET = 7 * 3_600_000;
const PKG_LABEL: Record<string, string> = { level2: "Level 2 · Cơ bản", level3: "Level 3 · Nâng cao", level4: "Level 4 · Chuyên gia", storage: "Gói Lưu trữ", keysupport: "Gói Hỗ trợ lấy key" };
const PERIOD_LABEL: Record<string, string> = { m1: "1 tháng", m3: "3 tháng", m6: "6 tháng", y1: "12 tháng" };
const OUTCOME_LABEL: Record<string, string> = {
  approved: "Đã tự duyệt", paid_waiting: "Đã nhận tiền, chờ duyệt tay", underpaid: "Thiếu tiền, chờ xem tay",
  unmatched: "Không khớp mã", already: "Yêu cầu đã xử lý trước đó", ignored: "Bỏ qua", disabled: "Đang tắt, chờ duyệt tay", error: "Lỗi xử lý",
};

const ms = (v: any): number | null => {
  if (!v) return null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "number") return v;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v._seconds === "number") return v._seconds * 1000;
  return null;
};
/** "YYYY-MM-DD" theo giờ Việt Nam */
const vnDay = (t: number) => new Date(t + VN_OFFSET).toISOString().slice(0, 10);
/** 0h ngày "YYYY-MM-DD" giờ Việt Nam → mili giây UTC */
const vnStart = (day: string) => Date.parse(`${day}T00:00:00Z`) - VN_OFFSET;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function handler(req: any, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
    const now = Date.now();
    const q = req.query || {};
    let to = DAY_RE.test(String(q.to || "")) ? String(q.to) : vnDay(now);
    let from = DAY_RE.test(String(q.from || "")) ? String(q.from) : vnDay(now - 29 * DAY);
    if (from > to) [from, to] = [to, from];
    const fromMs = vnStart(from), toMs = vnStart(to) + DAY; // [fromMs, toMs)
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) throw { status: 400, error: "Ngày không hợp lệ." };
    if (toMs - fromMs > 400 * DAY) throw { status: 400, error: "Chọn khoảng tối đa 400 ngày." };

    const db = requireAdminDb();
    const [approvedSnap, openSnap, evSnap, usersSnap] = await Promise.all([
      db.collection("upgradeRequests").where("status", "==", "approved").get(),
      db.collection("upgradeRequests").where("status", "in", ["pending", "awaiting"]).get(),
      db.collection("payEvents").where("receivedAt", ">=", new Date(fromMs)).orderBy("receivedAt", "desc").limit(500).get().catch(() => ({ docs: [] as any[] })),
      // v19.7: danh sách tài khoản đọc qua bộ nhớ đệm 2 phút (mỗi lần mở đọc lại toàn bộ tài khoản)
      memo<any>("users:rev", 120_000, () => db.collection("users").select("level", "levelExpiresAt", "cloudStorageEnabled", "cloudStorageExpiresAt", "createdAt", "role").get()),
    ]);

    // ---- Giao dịch đã duyệt trong khoảng ----
    const tx: any[] = [];
    for (const d of approvedSnap.docs) {
      const x: any = d.data() || {};
      const at = ms(x.decidedAt) ?? ms(x.updatedAt) ?? ms(x.createdAt);
      if (at == null || at < fromMs || at >= toMs) continue;
      const paidMode = (x.mode || "transfer") === "transfer";
      tx.push({
        id: d.id, at, day: vnDay(at), email: String(x.email || ""), pkg: String(x.pkg || ""), pkgLabel: PKG_LABEL[x.pkg] || String(x.pkg || ""),
        period: String(x.period || ""), periodLabel: x.pkg === "keysupport" ? "một lần" : PERIOD_LABEL[x.period] || String(x.period || ""),
        amount: Math.max(0, Math.round(Number(x.amount) || 0)), listAmount: Math.max(0, Math.round(Number(x.listAmount) || 0)),
        promo: Number(x.promo) || 0, paid: paidMode, received: Math.max(0, Math.round(Number(x.paidAmount) || 0)),
        source: x.paySource === "sepay" ? "SePay" : x.paySource === "mbbank" ? "MB Bank" : paidMode ? "Duyệt tay" : x.mode === "demo" ? "Chạy thử" : "Chưa có tài khoản nhận tiền",
        decidedBy: String(x.decidedBy || ""), code: String(x.code || ""),
      });
    }
    tx.sort((a, b) => b.at - a.at);

    const paidTx = tx.filter(t => t.paid);
    const sum = (a: any[], k: string) => a.reduce((s, t) => s + (Number(t[k]) || 0), 0);
    const totals = {
      revenue: sum(paidTx, "amount"),          // doanh thu (giá gói đã trừ khuyến mãi) của giao dịch có thu tiền
      received: sum(paidTx, "received"),        // tiền SePay ghi nhận
      orders: paidTx.length,
      freeUpgrades: tx.length - paidTx.length,  // nâng cấp không thu tiền (chạy thử / chưa có tài khoản nhận tiền)
      freeValue: sum(tx.filter(t => !t.paid), "amount"),
      discount: paidTx.reduce((s, t) => s + Math.max(0, t.listAmount - t.amount), 0),
      avgOrder: paidTx.length ? Math.round(sum(paidTx, "amount") / paidTx.length) : 0,
      payers: new Set(paidTx.map(t => t.email.toLowerCase())).size,
    };

    // ---- Theo ngày (đủ mọi ngày trong khoảng) và theo tháng ----
    const byDay: Array<{ day: string; revenue: number; orders: number }> = [];
    const dayIdx: Record<string, number> = {};
    for (let t = fromMs; t < toMs; t += DAY) { const k = vnDay(t); dayIdx[k] = byDay.length; byDay.push({ day: k, revenue: 0, orders: 0 }); }
    const monthMap: Record<string, { month: string; revenue: number; orders: number }> = {};
    const pkgMap: Record<string, { pkg: string; label: string; revenue: number; orders: number; byPeriod: Record<string, number> }> = {};
    for (const t of paidTx) {
      const i = dayIdx[t.day]; if (i != null) { byDay[i].revenue += t.amount; byDay[i].orders++; }
      const m = t.day.slice(0, 7);
      if (!monthMap[m]) monthMap[m] = { month: m, revenue: 0, orders: 0 };
      monthMap[m].revenue += t.amount; monthMap[m].orders++;
      if (!pkgMap[t.pkg]) pkgMap[t.pkg] = { pkg: t.pkg, label: t.pkgLabel, revenue: 0, orders: 0, byPeriod: {} };
      const p = pkgMap[t.pkg];
      p.revenue += t.amount; p.orders++; p.byPeriod[t.periodLabel] = (p.byPeriod[t.periodLabel] || 0) + 1;
    }
    const byMonth = Object.values(monthMap).sort((a, b) => a.month.localeCompare(b.month));
    const byPkg = Object.values(pkgMap).sort((a, b) => b.revenue - a.revenue);

    // ---- Kỳ trước cùng độ dài (so sánh) ----
    const span = toMs - fromMs;
    let prevRevenue = 0, prevOrders = 0;
    for (const d of approvedSnap.docs) {
      const x: any = d.data() || {};
      if ((x.mode || "transfer") !== "transfer") continue;
      const at = ms(x.decidedAt) ?? ms(x.updatedAt) ?? ms(x.createdAt);
      if (at == null || at < fromMs - span || at >= fromMs) continue;
      prevRevenue += Math.max(0, Math.round(Number(x.amount) || 0)); prevOrders++;
    }

    // ---- Đang chờ ----
    const open = openSnap.docs.map((d: any) => d.data() || {});
    const pending = {
      count: open.filter((x: any) => x.status === "pending").length,
      amount: open.filter((x: any) => x.status === "pending").reduce((s: number, x: any) => s + (Number(x.amount) || 0), 0),
      awaiting: open.filter((x: any) => x.status === "awaiting").length,
    };

    // ---- Tiền về qua SePay chưa khớp / chờ xem tay ----
    const payIssues = evSnap.docs
      .map((d: any) => ({ id: d.id, x: d.data() || {} }))
      .filter(({ x }: any) => { const at = ms(x.receivedAt); return at != null && at < toMs && ["paid_waiting", "underpaid", "unmatched", "disabled", "error"].includes(String(x.outcome || "")); })
      .slice(0, 100)
      .map(({ id, x }: any) => ({ id, at: ms(x.receivedAt), amount: Number(x.amount) || 0, outcome: String(x.outcome || ""), outcomeLabel: OUTCOME_LABEL[x.outcome] || String(x.outcome || ""), email: String(x.email || ""), note: String(x.note || "").slice(0, 160) }));
    const payIssueTotal = payIssues.reduce((s: number, p: any) => s + p.amount, 0);

    // ---- Tài khoản ----
    const paidByLevel: Record<string, number> = { "2": 0, "3": 0, "4": 0 };
    let storageActive = 0, expiring7 = 0, newUsers = 0, totalUsers = 0;
    for (const d of usersSnap.docs) {
      const u: any = d.data() || {};
      if (u.role === "admin" || u.role === "deputy") continue;
      totalUsers++;
      const c = ms(u.createdAt); if (c != null && c >= fromMs && c < toMs) newUsers++;
      const lv = Math.floor(Number(u.level) || 1), lexp = ms(u.levelExpiresAt);
      if (lv >= 2 && lv <= 4 && (lexp == null || lexp > now)) {
        paidByLevel[String(lv)]++;
        if (lexp != null && lexp - now <= 7 * DAY) expiring7++;
      }
      const sexp = ms(u.cloudStorageExpiresAt);
      if (u.cloudStorageEnabled === true && (sexp == null || sexp > now)) {
        storageActive++;
        if (sexp != null && sexp - now <= 7 * DAY) expiring7++;
      }
    }

    return res.status(200).json({
      from, to, totals, prev: { revenue: prevRevenue, orders: prevOrders }, byDay, byMonth, byPkg, pending,
      payIssues, payIssueTotal,
      accounts: { totalUsers, newUsers, paidByLevel, paidTotal: paidByLevel["2"] + paidByLevel["3"] + paidByLevel["4"], storageActive, expiring7 },
      transactions: tx.slice(0, 2000).map(({ day, ...t }) => t),
      truncated: tx.length > 2000,
    });
  } catch (err: any) { return sendApiError(res, err); }
}
