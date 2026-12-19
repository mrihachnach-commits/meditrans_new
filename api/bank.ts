import { verifyUserToken, requireAdminDb, sendApiError } from "./_utils.js";
import { loadMbConfig, loadMbConfigCached, runMbPoll } from "../lib/pay/mbbank/poll.js";
import { memo } from "../lib/cache/memo.js";
import { loadSepayConfig } from "../lib/pay/sepay.js";
import { cronKey, sameSecret as same } from "../lib/pay/mbbank/cred.js";
import { stationPull, stationReport, loadStation, loadStationCached, stationOnline, noteStationOffline, markStationHot } from "../lib/pay/mbbank/station.js";

/**
 * v18: Ngân hàng tự động — đọc giao dịch MB Bank (hàm riêng, vì cần bộ đọc mã captcha chạy bằng WebAssembly).
 *
 *  POST /api/bank { op: "status", id } + Bearer → v19: chỉ hỏi trạng thái đơn của chính khách và ngân hàng tự động có đang bật
 *                                                  không (không đọc MB): { active, mb, sepay, id, status }
 *  POST /api/bank { op: "check", id } + Bearer  → màn chuyển khoản tự hỏi mỗi 60 giây: đọc MB (nếu bật, cách nhau ≥ 20 giây)
 *                                                  rồi trả trạng thái đơn như trên
 *  GET  /api/bank?cron=1                        → dịch vụ hẹn giờ gọi định kỳ; khoá: ?key=<khoá ở Quản trị, suy ra từ BANK_SECRET>,
 *                                                  hoặc BANK_CRON_SECRET / CRON_SECRET qua header "Authorization: Bearer …" hay ?key=
 * Không có đơn nào đang chờ thì không đăng nhập MB. Quản trị bấm "Kiểm tra ngay" đi qua /api/admin/payments.
 *
 * v19.2: chế độ "trạm ở nhà" (MB chặn địa chỉ máy chủ): máy chủ không đăng nhập MB nữa; trạm gọi
 *  POST { op: "stationPull" } / { op: "stationReport" } với header "Authorization: Station <mã trạm>" (xem lib/pay/mbbank/station.ts).
 *  Trạm mất kết nối → mb = false (khách thấy nút "Tôi đã chuyển khoản", duyệt tay), báo Telegram một lần.
 */
const ms = (v: any) => (v?.toMillis ? v.toMillis() : typeof v === "number" ? v : 0);

export default async function handler(req: any, res: any) {
  try {
    const q = req.query || {};
    if (req.method === "GET" && q.cron) {
      const auth = (/^Bearer\s+(.+)$/i.exec(String(req.headers?.authorization || "").trim())?.[1] || String(q.key || "")).trim();
      const keys = [cronKey(), String(process.env.BANK_CRON_SECRET || ""), String(process.env.CRON_SECRET || "")].filter(Boolean);
      if (!keys.some(k => same(auth, k))) return res.status(401).json({ ok: false });
      const db = requireAdminDb();
      const c = await loadMbConfig(db);
      if (c.mode === "station") {
        // dịch vụ hẹn giờ kiêm canh trạm: trạm im lặng quá lâu thì báo Telegram một lần
        const st = await loadStation(db);
        const online = stationOnline(st);
        if (c.enabled && !online) await noteStationOffline(db, st);
        return res.status(200).json({ ok: true, ran: false, why: "station", station: online ? "online" : "offline", approved: 0 });
      }
      const r = await runMbPoll(db, "cron");
      return res.status(200).json({ ok: true, ran: r.ran, why: r.why || "", approved: r.approved || 0 });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    if (b.op === "stationPull") return await stationPull(requireAdminDb(), req, res);
    if (b.op === "stationReport") return await stationReport(requireAdminDb(), req, res);
    if (b.op !== "check" && b.op !== "status") return res.status(400).json({ error: "Thao tác không hợp lệ." });

    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const db = requireAdminDb();
    const wantId = String(b.id || "").slice(0, 120);
    // v19.3: có mã đơn → đọc đúng một tài liệu (trang khách hỏi dày hơn, đỡ tốn lượt đọc Firestore)
    let target: any = null;
    if (wantId && !wantId.includes("/")) {
      const one = await db.collection("upgradeRequests").doc(wantId).get();
      if (one.exists && String(one.data()?.uid || "") === uid) target = { id: one.id, ...(one.data() || {}) };
    }
    if (!target) {
      const mine = await db.collection("upgradeRequests").where("uid", "==", uid).get();
      const docs = mine.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((x: any, y: any) => ms(y.updatedAt) - ms(x.updatedAt));
      target = docs.find((d: any) => d.status === "pending") || docs[0] || null;
    }

    // v19.7: cấu hình MB / SePay và tài liệu trạm đọc qua bộ nhớ đệm (60 / 60 / 15 giây) — trang khách hỏi mỗi 20 giây
    const [cfg, sp] = await Promise.all([loadMbConfigCached(db), memo("pay:sepay", 60_000, () => loadSepayConfig(db)).catch(() => null)]);
    const station = cfg.mode === "station" ? await loadStationCached(db) : null;
    const stationOk = cfg.mode !== "station" || stationOnline(station);
    const mb = cfg.enabled && !cfg.authBlock && stationOk;
    const sepay = !!(sp?.enabled && sp.apiKey && sp.autoApprove);
    const active = (mb && cfg.autoApprove) || sepay;
    const waiting = !!target && ["pending", "awaiting"].includes(String(target.status));
    // trạm mất kết nối đúng lúc khách đang chờ tiền → báo Telegram (một lần) để anh duyệt tay
    if (b.op === "check" && cfg.mode === "station" && cfg.enabled && !cfg.authBlock && !stationOk && waiting) await noteStationOffline(db, station);
    // khách đang ở màn chuyển khoản → máy trạm đọc MB dày hơn (mỗi 15 giây) trong vài phút tới
    if (b.op === "check" && cfg.mode === "station" && mb && waiting) await markStationHot(db, station);
    // trang khách nên hỏi lại sau bao lâu: chế độ trạm / SePay chỉ đọc trạng thái (rẻ) → dày; máy chủ tự đọc MB → 60 giây
    const pollMs = mb && cfg.mode !== "station" && !sepay ? 60_000 : 20_000;
    // chỉ đọc MB khi chính khách này đang có đơn chờ (tránh ai cũng gọi được); chế độ trạm: trạm tự đọc, ở đây chỉ trả trạng thái
    if (b.op === "check" && mb && cfg.mode !== "station" && target && ["pending", "awaiting"].includes(String(target.status))) {
      await runMbPoll(db, "user");
      const fresh = await db.collection("upgradeRequests").doc(target.id).get();
      const st = String(fresh.data()?.status || target.status);
      return res.status(200).json({ active, mb, sepay, id: target.id, status: st, pollMs });
    }
    return res.status(200).json({ active, mb, sepay, id: target?.id || "", status: String(target?.status || ""), pollMs });
  } catch (err: any) { return sendApiError(res, err); }
}
