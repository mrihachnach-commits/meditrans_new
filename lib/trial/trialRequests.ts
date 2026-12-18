/**
 * v13: Xin thêm trang dịch thử — cho RIÊNG tài khoản gửi yêu cầu, không đổi số trang dịch thử chung trong cài đặt.
 *
 *  POST /api/site { type:'trialRequest', reason, note? } + Bearer
 *      → tạo / gửi lại yêu cầu ở trialRequests/{uid} (mỗi tài khoản một yêu cầu đang chờ), báo người gửi và báo Telegram.
 *  POST /api/admin/trial-requests { uid, decision:'approve', pages } | { uid, decision:'reject', reason }
 *      (quyền "Tài khoản" hoặc "Duyệt nâng hạng"; Level 6 luôn được)
 *      → duyệt: cộng pages vào trialUsage/{uid}.bonusPages, ghi người duyệt vào yêu cầu và nhật ký tài khoản, báo người dùng.
 *      → từ chối: ghi lý do, người xử lý, báo người dùng.
 *  trialRequests/{uid}: chỉ máy chủ ghi; chủ tài khoản và quản trị có quyền đọc (firestore.rules).
 */
import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { notify, tgEsc, vnTime, APP_URL } from "../notify/telegram.js";
import { userNoticeData } from "../notify/events.js";
import { hasOwnKey, readTrialUsage, trialConfigFrom, bonusOf, MAX_BONUS_PAGES } from "./trial.js";

export const TRIAL_REQUEST_REASONS: Record<string, string> = {
  evaluate: "Cần dịch thêm để đánh giá trước khi cài key",
  key_trouble: "Chưa cài được key Gemini",
  urgent: "Cần dịch gấp cho công việc hoặc học tập",
  other: "Lý do khác",
};
/** Số trang quản trị chọn được mỗi lần duyệt */
export const GRANT_MIN = 1, GRANT_MAX = 100;

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const toMillis = (v: any): number => {
  if (!v) return 0;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  const t = Date.parse(String(v)); return Number.isFinite(t) ? t : 0;
};
const adminButton = [{ text: "Mở trang quản trị", url: `${APP_URL}/app/?admin=trial` }];

/* ------------------------------ Người dùng gửi yêu cầu ------------------------------ */
export async function trialRequestSubmitHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    const b = req.body || {};
    const reason = String(b.reason || "");
    if (!TRIAL_REQUEST_REASONS[reason]) return res.status(400).json({ error: "Bạn chọn một lý do giúp MedTran nhé." });
    const note = clean(b.note, 500);
    if (reason === "other" && note.length < 3) return res.status(400).json({ error: "Bạn ghi ngắn lý do vào ô ghi chú giúp MedTran nhé." });

    const db = requireAdminDb();
    const [userSnap, cfgSnap] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("appConfig").doc("settings").get()]);
    if (!userSnap.exists) return res.status(400).json({ error: "Chưa có hồ sơ tài khoản. Bạn tải lại trang rồi thử lại." });
    const u = userSnap.data() || {};
    if (u.isBlocked === true) return res.status(403).json({ error: "Tài khoản đang bị khoá." });
    const cfg = trialConfigFrom(cfgSnap.exists ? cfgSnap.data() : null);
    if (!cfg.enabled) return res.status(400).json({ error: "Chức năng dịch thử đang tắt nên chưa nhận yêu cầu thêm trang." });
    if (await hasOwnKey(db, uid)) return res.status(400).json({ error: "Tài khoản đã có key riêng nên không cần trang dịch thử nữa." });

    const usage = await readTrialUsage(db, uid);
    const total = cfg.pages + usage.bonus;
    const ref = db.collection("trialRequests").doc(uid);
    const now = Date.now();
    const email = String(u.email || decoded.email || "").toLowerCase();
    const name = String(u.displayName || "");
    const out = await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const r: any = s.exists ? s.data() : null;
      if (r?.status === "pending") throw { status: 409, error: "Bạn đã có một yêu cầu đang chờ duyệt. MedTran sẽ báo khi có kết quả." };
      if (r && now - toMillis(r.decidedAt || r.updatedAt) < 10 * 60_000) throw { status: 429, error: "Yêu cầu trước vừa được xử lý. Chờ khoảng mười phút rồi gửi lại nhé." };
      const count = (Number(r?.count) || 0) + 1;
      const data = {
        uid, email, name, reason, reasonLabel: TRIAL_REQUEST_REASONS[reason], note,
        usedPages: usage.pages.length, totalPages: total, bonusBefore: usage.bonus, count,
        status: "pending", grantedPages: FieldValue.delete(), rejectReason: FieldValue.delete(),
        decidedBy: FieldValue.delete(), decidedByUid: FieldValue.delete(), decidedAt: FieldValue.delete(),
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(ref, data, { merge: true });
      tx.create(db.collection("users").doc(uid).collection("notifications").doc(), userNoticeData({
        kind: "trial", status: "pending", requestId: uid,
        title: "Đã gửi yêu cầu thêm trang dịch thử",
        body: "Yêu cầu của bạn đã tới quản trị viên MedTran và đang chờ duyệt. Bạn sẽ nhận thông báo tại đây khi có kết quả.",
      }));
      return { count };
    });

    const pendingTotal = (await db.collection("trialRequests").where("status", "==", "pending").count().get().catch(() => null))?.data?.().count;
    await notify(db, "upgrade",
      `🧪 <b>Xin thêm trang dịch thử</b>\n${tgEsc(email)}${name ? ` (${tgEsc(name)})` : ""}\n` +
      `Đã dùng <b>${usage.pages.length}/${total}</b> trang${usage.bonus ? ` (đã được thêm ${usage.bonus})` : ""}\n` +
      `Lý do: ${tgEsc(TRIAL_REQUEST_REASONS[reason])}\n` + (note ? `Ghi chú: ${tgEsc(note)}\n` : "") +
      `${vnTime(new Date(now))}${out.count > 1 ? ` · lần gửi thứ ${out.count}` : ""}${typeof pendingTotal === "number" ? ` · đang chờ: ${pendingTotal}` : ""}`,
      adminButton);
    return res.status(200).json({ ok: true, status: "pending" });
  } catch (err: any) { return sendApiError(res, err); }
}

/* ------------------------------ Quản trị duyệt / từ chối ------------------------------ */
export default async function trialRequestsAdminHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const staff: any = (req as any).staff; // đã kiểm tra quyền ở api/admin/[action].ts
    const actorUid = String(staff?.uid || staff?.user?.uid || "");
    const actorEmail = String(staff?.user?.email || "").toLowerCase();
    if (!actorUid) return res.status(403).json({ error: "Bạn không có quyền quản trị." });
    const b = req.body || {};
    const uid = clean(b.uid, 128);
    const decision: "approve" | "reject" | "" = b.decision === "approve" ? "approve" : b.decision === "reject" ? "reject" : "";
    if (!uid || !decision) return res.status(400).json({ error: "Thiếu yêu cầu hoặc quyết định." });
    const pages = Math.floor(Number(b.pages));
    const reason = clean(b.reason, 300);
    if (decision === "approve" && !(pages >= GRANT_MIN && pages <= GRANT_MAX)) return res.status(400).json({ error: `Chọn số trang thêm từ ${GRANT_MIN} đến ${GRANT_MAX}.` });
    if (decision === "reject" && reason.length < 3) return res.status(400).json({ error: "Nhập lý do từ chối để người dùng biết." });

    const db = requireAdminDb();
    const reqRef = db.collection("trialRequests").doc(uid);
    const useRef = db.collection("trialUsage").doc(uid);
    const userRef = db.collection("users").doc(uid);
    const result = await db.runTransaction(async (tx: any) => {
      const [rs, us, ps] = await Promise.all([tx.get(reqRef), tx.get(useRef), tx.get(userRef)]); // đọc hết trước khi ghi
      if (!rs.exists) throw { status: 404, error: "Yêu cầu không còn tồn tại." };
      const r: any = rs.data() || {};
      if (r.status !== "pending") throw { status: 409, error: "Yêu cầu này đã được xử lý." };
      const decided = { decidedBy: actorEmail, decidedByUid: actorUid, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
      if (decision === "reject") {
        tx.update(reqRef, { status: "rejected", rejectReason: reason, ...decided });
        tx.create(userRef.collection("notifications").doc(), userNoticeData({
          kind: "trial", status: "rejected", requestId: uid,
          title: "Yêu cầu thêm trang dịch thử chưa được duyệt",
          body: `Lý do: ${reason}. Bạn có thể thêm key Gemini miễn phí của mình (khoảng 2 phút, xem Hướng dẫn sử dụng) để dịch tiếp mỗi ngày.`,
        }));
        return { r, summary: `Từ chối · lý do: ${reason}` };
      }
      const before = bonusOf(us.exists ? us.data() : null);
      if (before + pages > MAX_BONUS_PAGES) throw { status: 400, error: `Tài khoản này đã được thêm ${before} trang; tổng trang thêm tối đa ${MAX_BONUS_PAGES}.` };
      const after = before + pages;
      tx.set(useRef, { bonusPages: after, bonusUpdatedAt: new Date().toISOString(), bonusUpdatedBy: actorEmail }, { merge: true });
      tx.update(reqRef, { status: "approved", grantedPages: pages, bonusAfter: after, ...decided });
      const summary = `Dịch thử: thêm ${pages} trang riêng cho tài khoản (tổng trang được thêm ${after}) · duyệt yêu cầu xin thêm trang`;
      if (ps.exists) {
        tx.create(userRef.collection("history").doc(), { type: "trial", pages, bonusAfter: after, summary, by: actorUid, byEmail: actorEmail, at: FieldValue.serverTimestamp() });
        tx.create(userRef.collection("notifications").doc(), userNoticeData({
          kind: "trial", status: "approved", requestId: uid,
          title: `Bạn được thêm ${pages} trang dịch thử`,
          body: `Quản trị viên đã duyệt yêu cầu: tài khoản của bạn có thêm ${pages} trang dịch thử. Mở tài liệu và bấm dịch như bình thường; nếu chưa thấy số trang mới, tải lại trang.`,
        }));
      }
      return { r, summary };
    });
    req.auditSummary = `${decision === "approve" ? `Duyệt thêm ${pages} trang dịch thử` : "Từ chối xin thêm trang dịch thử"} cho ${result.r.email || uid}${decision === "reject" ? ` · lý do: ${reason}` : ""}`;
    req.auditTargetUid = uid; req.auditTargetEmail = String(result.r.email || "");
    await notify(db, "upgrade",
      `${decision === "approve" ? "✅" : "❌"} <b>${decision === "approve" ? `Đã thêm ${pages} trang dịch thử` : "Đã từ chối xin thêm trang dịch thử"}</b>\n` +
      `${tgEsc(String(result.r.email || uid))}\n${decision === "reject" ? `Lý do: ${tgEsc(reason)}\n` : ""}Người xử lý: ${tgEsc(actorEmail)}`);
    return res.status(200).json({ ok: true, summary: result.summary });
  } catch (err: any) { return sendApiError(res, err); }
}
