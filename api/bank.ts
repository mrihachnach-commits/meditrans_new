import { timingSafeEqual, createHash } from "node:crypto";
import { verifyUserToken, requireAdminDb, sendApiError } from "./_utils.js";
import { loadMbConfig, runMbPoll } from "../lib/pay/mbbank/poll.js";

/**
 * v18: Ngân hàng tự động — đọc giao dịch MB Bank (hàm riêng, vì cần bộ đọc mã captcha chạy bằng WebAssembly).
 *
 *  POST /api/bank { op: "check" } + Bearer   → khách vừa bấm "Tôi đã chuyển khoản": đọc MB (nếu bật, cách nhau ≥ 20 giây)
 *                                                rồi trả trạng thái đơn mới nhất của chính khách: { active, status, id }
 *  GET  /api/bank?cron=1                     → dịch vụ hẹn giờ (cron-job.org, GitHub Actions…) gọi định kỳ;
 *                                                cần BANK_CRON_SECRET (hoặc CRON_SECRET của Vercel): header
 *                                                "Authorization: Bearer <mật khẩu>" hoặc ?key=<mật khẩu>
 * Không có đơn nào đang chờ thì không đăng nhập MB. Quản trị bấm "Kiểm tra ngay" đi qua /api/admin/payments.
 */
const same = (a: string, b: string) => {
  if (!a || !b) return false;
  const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};
const ms = (v: any) => (v?.toMillis ? v.toMillis() : typeof v === "number" ? v : 0);

export default async function handler(req: any, res: any) {
  try {
    const q = req.query || {};
    if (req.method === "GET" && q.cron) {
      const secret = String(process.env.BANK_CRON_SECRET || process.env.CRON_SECRET || "");
      const auth = /^Bearer\s+(.+)$/i.exec(String(req.headers?.authorization || "").trim())?.[1] || String(q.key || "");
      if (!secret || !same(auth.trim(), secret)) return res.status(401).json({ ok: false });
      const db = requireAdminDb();
      const r = await runMbPoll(db, "cron");
      return res.status(200).json({ ok: true, ran: r.ran, why: r.why || "", approved: r.approved || 0 });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    if (b.op !== "check") return res.status(400).json({ error: "Thao tác không hợp lệ." });

    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const db = requireAdminDb();
    const mine = await db.collection("upgradeRequests").where("uid", "==", uid).get();
    const docs = mine.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((x: any, y: any) => ms(y.updatedAt) - ms(x.updatedAt));
    const wantId = String(b.id || "");
    const target: any = (wantId && docs.find((d: any) => d.id === wantId)) || docs.find((d: any) => d.status === "pending") || docs[0] || null;

    const cfg = await loadMbConfig(db);
    const active = cfg.enabled && !cfg.authBlock;
    // chỉ đọc MB khi chính khách này đang có đơn chờ (tránh ai cũng gọi được)
    if (active && target && ["pending", "awaiting"].includes(String(target.status))) {
      await runMbPoll(db, "user");
      const fresh = await db.collection("upgradeRequests").doc(target.id).get();
      const st = String(fresh.data()?.status || target.status);
      return res.status(200).json({ active, id: target.id, status: st });
    }
    return res.status(200).json({ active, id: target?.id || "", status: String(target?.status || "") });
  } catch (err: any) { return sendApiError(res, err); }
}
