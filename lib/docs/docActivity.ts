import { redactKeys } from "../../src/utils/redactKeys.js";
import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, sendApiError, checkStaff } from "../../api/_utils.js";

/**
 * v12.19: Nhật ký thao tác tài liệu + thông báo chia sẻ.
 *  POST /api/site { type: 'docact', action, docId?, docName?, ownerId?, target?, ok?, detail?, dev? } (+ Bearer)
 *    → ghi docActivity/{auto}. Người thực hiện lấy từ token (không tin dữ liệu gửi lên).
 *    → với share / accept / decline: tạo thông báo (users/{uid}/notifications) cho người chia sẻ và người nhận.
 *  GET /api/admin/doc-activity?limit=&before=  (Level 5) → { items, next }
 */
export const ACTIONS: Record<string, string> = {
  view: "Mở xem", upload: "Tải lên / lưu", save_drive: "Lưu lên Drive", open_drive: "Mở từ Drive", download: "Tải về máy",
  rename: "Đổi tên", move: "Di chuyển", delete: "Xoá", folder_create: "Tạo thư mục", folder_rename: "Đổi tên thư mục",
  folder_move: "Di chuyển thư mục", folder_delete: "Xoá thư mục", share: "Chia sẻ", accept: "Nhận tài liệu được chia sẻ",
  decline: "Từ chối tài liệu được chia sẻ", copy: "Lưu bản sao", export: "Xuất bản dịch",
};
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const DAILY_NOTIFY_CAP = 150; // chặn lợi dụng để gửi thông báo hàng loạt
const clip = (v: any, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
// không lưu khoá / token / email lạ trong chi tiết lỗi
const scrub = (s: string) => redactKeys(s)
  .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[key]").replace(/sk-[A-Za-z0-9_-]{16,}/g, "[key]")
  .replace(/ya29\.[0-9A-Za-z._-]+/g, "[token]").replace(/eyJ[0-9A-Za-z._-]{20,}/g, "[token]");

function notice(kind: string, status: string, title: string, body: string) {
  return { kind, status, title: title.slice(0, 120), body: body.slice(0, 600), read: false, createdAt: FieldValue.serverTimestamp() };
}

async function findUidByEmail(db: any, email: string): Promise<string | null> {
  if (!EMAIL_RE.test(email)) return null;
  const s = await db.collection("users").where("email", "==", email).limit(1).get().catch(() => null);
  return s?.docs?.[0]?.id || null;
}

/** Giới hạn số thông báo một tài khoản tạo ra mỗi ngày */
async function notifyQuotaOk(db: any, uid: string): Promise<boolean> {
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const ref = db.collection("docActivityQuota").doc(`${day}_${uid}`);
  try {
    return await db.runTransaction(async (tx: any) => {
      const s = await tx.get(ref);
      const n = Number(s.exists ? s.data()?.n : 0) || 0;
      if (n >= DAILY_NOTIFY_CAP) return false;
      tx.set(ref, { n: n + 1, day, uid }, { merge: true });
      return true;
    });
  } catch { return true; }
}

export async function docActivityHandler(req: any, res: any) {
  try {
    const d: any = await verifyUserToken(req);
    const uid = String(d?.uid || "");
    if (!uid) throw { status: 401, error: "Hãy đăng nhập." };
    const email = String(d?.email || "").toLowerCase();
    const b = req.body || {};
    const action = String(b.action || "");
    if (!ACTIONS[action]) throw { status: 400, error: "Thao tác không hợp lệ." };
    const ok = b.ok !== false;
    const docId = ID_RE.test(String(b.docId || "")) ? String(b.docId) : "";
    const ownerId = ID_RE.test(String(b.ownerId || "")) ? String(b.ownerId) : "";
    const docName = clip(b.docName, 200);
    const target = clip(b.target, 200).toLowerCase();
    const detail = scrub(clip(b.detail, 400)).replace(/[.\s]+$/, "");
    const dev = ["phone", "tablet", "pc"].includes(b.dev) ? b.dev : "";
    const db = requireAdminDb();

    await db.collection("docActivity").add({
      at: FieldValue.serverTimestamp(), atMs: Date.now(), uid, email, action, ok,
      docId, docName, ownerId: ownerId || (["share", "rename", "delete", "move"].includes(action) ? uid : ""), target, detail, dev,
    });

    // ---- thông báo chia sẻ ----
    if (["share", "accept", "decline"].includes(action) && (await notifyQuotaOk(db, uid))) {
      const nm = docName ? `"${docName}"` : "tài liệu";
      const me = email || "Một đồng nghiệp";
      const batch = db.batch();
      const add = (to: string, n: any) => batch.set(db.collection("users").doc(to).collection("notifications").doc(), n);
      if (action === "share" && EMAIL_RE.test(target)) {
        const rid = await findUidByEmail(db, target);
        if (ok) {
          add(uid, notice("share", detail ? "down" : "approved", "Đã chia sẻ tài liệu",
            `Đã chia sẻ ${nm} cho ${target}.${rid ? " Người nhận được hỏi Nhận / Từ chối khi mở MedTran." : " Email này chưa có tài khoản MedTran: khi đăng nhập bằng email này, họ sẽ thấy tài liệu."}${detail ? " Lưu ý: " + detail + "." : ""}`));
          if (rid && rid !== uid) add(rid, notice("share", "changed", "Có tài liệu được chia sẻ cho bạn",
            `${me} chia sẻ ${nm} cho bạn. Mở Quản lý tài liệu → Được chia sẻ, bấm Nhận để lưu bản sao (kèm bản dịch) vào Google Drive của bạn.`));
        } else {
          add(uid, notice("share", "rejected", "Chia sẻ không thành công",
            `Chưa chia sẻ được ${nm} cho ${target}.${detail ? " Lý do: " + detail + "." : ""} Hãy thử lại.`));
          if (rid && rid !== uid) add(rid, notice("share", "rejected", "Chia sẻ tài liệu cho bạn không thành công",
            `${me} đã thử chia sẻ ${nm} cho bạn nhưng chưa thành công. Bạn có thể nhờ người gửi chia sẻ lại.`));
        }
      }
      if (action === "accept" || action === "decline") {
        const owner = ownerId && ownerId !== uid ? ownerId : "";
        if (action === "accept" && ok) {
          add(uid, notice("share", "approved", "Đã nhận tài liệu", `Đã lưu bản sao ${nm} (kèm bản dịch) vào mục Của tôi và thư mục MedTran trên Google Drive.`));
          if (owner) add(owner, notice("share", "approved", "Người nhận đã nhận tài liệu", `${me} đã nhận ${nm} bạn chia sẻ.`));
        } else if (action === "accept") {
          add(uid, notice("share", "rejected", "Chưa nhận được tài liệu", `Chưa lưu được bản sao ${nm}.${detail ? " Lý do: " + detail + "." : ""} Tài liệu vẫn nằm trong Được chia sẻ để bạn thử lại.`));
          if (owner) add(owner, notice("share", "down", "Người nhận chưa nhận được tài liệu", `${me} chưa nhận được ${nm} bạn chia sẻ${detail ? " (" + detail + ")" : ""}. Hãy kiểm tra tệp còn trên Google Drive của bạn rồi chia sẻ lại nếu cần.`));
        } else {
          add(uid, notice("share", "rejected", "Đã từ chối tài liệu", `Bạn đã từ chối ${nm}.`));
          if (owner) add(owner, notice("share", "rejected", "Người nhận đã từ chối tài liệu", `${me} đã từ chối ${nm} bạn chia sẻ.`));
        }
      }
      await batch.commit().catch((e: any) => console.warn("[docact] notify", e?.message));
    }
    return res.status(200).json({ ok: true });
  } catch (err: any) { return sendApiError(res, err); }
}

export default async function docActivityAdminHandler(req: any, res: any) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const who: any = await checkStaff(req);
    if ((who?.level || 0) < 5) throw { status: 403, error: "Chỉ quản trị viên (Level 5) xem được nhật ký tài liệu." };
    const db = requireAdminDb();
    const limit = Math.min(Math.max(Number(req.query?.limit) || 300, 1), 1000);
    let q = db.collection("docActivity").orderBy("atMs", "desc");
    const before = Number(req.query?.before || 0);
    if (before > 0) q = q.where("atMs", "<", before);
    const s = await q.limit(limit).get();
    const items = s.docs.map((x: any) => {
      const v = x.data() || {};
      return { id: x.id, at: Number(v.atMs) || 0, uid: v.uid || "", email: v.email || "", action: v.action || "", ok: v.ok !== false,
        docId: v.docId || "", docName: v.docName || "", ownerId: v.ownerId || "", target: v.target || "", detail: v.detail || "", dev: v.dev || "" };
    });
    const next = items.length === limit ? items[items.length - 1].at : null;
    return res.status(200).json({ ok: true, items, next, labels: ACTIONS });
  } catch (err: any) { return sendApiError(res, err); }
}
