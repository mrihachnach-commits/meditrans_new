import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminApp, firestoreRest, CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, isPrimaryAdminToken, isPrimaryAdminTarget, sendApiError, requireAdminDb } from "../../api/_utils.js";
import { purgeTranslationStore } from "../../api/_translationApi.js";

/**
 * v14: xoá mềm tài khoản.
 *  POST { uid, reason? }               → chuyển vào "Tài khoản đã xoá": khoá đăng nhập (Auth disabled), giữ nguyên
 *                                         Level, hạn mức, key, tài liệu và lịch sử để khôi phục được.
 *  GET                                  → danh sách tài khoản đã xoá (ai xoá, lúc nào, lý do).
 *  POST { action: 'restore', uid }      → khôi phục như cũ.
 *  POST { action: 'purge', uid }        → xoá vĩnh viễn (chỉ tài khoản đã ở mục Tài khoản đã xoá): cách xoá hẳn của v13.
 * Quyền: như nút xoá cũ (quyền Tài khoản + quyền Xoá; quản trị chỉ Level 6 được đụng tới).
 */
const str = (v: any, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "");
const iso = (v: any) => (v?.toDate ? v.toDate().toISOString() : typeof v === "string" ? v : null);

async function guardTarget(req: CustomRequest, caller: any, uid: string, email: string, verb: string) {
  if (uid === caller.uid) throw { status: 400, error: `Không thể tự ${verb} tài khoản của chính mình.` };
  if (!isPrimaryAdminToken(caller) && await isPrimaryAdminTarget(uid, email)) throw { status: 403, error: `Không được ${verb} tài khoản quản trị viên chính.` };
  if (!isPrimaryAdminToken(caller)) {
    let target: any;
    try { target = await firestoreRest.getDoc("users", uid, req.idToken); }
    catch (e: any) { console.warn("[delete-user] Không đọc được vai trò tài khoản đích:", e?.message); throw { status: 500, error: "Không xác minh được vai trò tài khoản." }; }
    if (target.exists && (target.data?.role === "admin" || target.data?.role === "deputy")) {
      throw { status: 403, error: `Chỉ Quản trị viên chính (Level 6) mới được ${verb} tài khoản quản trị.` };
    }
  }
}

/** Xoá hẳn: Auth + toàn bộ dữ liệu + danh sách đen email (như v13). */
async function purgeUser(req: CustomRequest, uid: string, email: string) {
  const app = getAdminApp();
  if (!app) throw { status: 500, error: "Admin SDK chưa được cấu hình đầy đủ (Service Account)." };
  try { await getAuth(app).deleteUser(uid); }
  catch (ae: any) { if (ae?.code !== "auth/user-not-found") throw { status: 500, error: "Lỗi xóa tài khoản khỏi Authentication." }; }
  const db = requireAdminDb();
  await db.recursiveDelete(db.collection("users").doc(uid));
  const keys = await db.collection("apiKeys").where("ownerId", "==", uid).get();
  for (let i = 0; i < keys.docs.length; i += 400) {
    const batch = db.batch();
    keys.docs.slice(i, i + 400).forEach((d: any) => batch.delete(d.ref));
    await batch.commit();
  }
  try { await db.collection("aiUsage").doc(uid).delete(); } catch { /* không có */ }
  try { await db.collection("trialRequests").doc(uid).delete(); } catch { /* không có */ }
  if (email) await db.collection("blacklist").doc(email.toLowerCase()).set({ email: email.toLowerCase(), uid, reason: "Deleted by admin", createdAt: new Date().toISOString() });
  return purgeTranslationStore({ action: "purgeUser", uid });
}

export default async function handler(req: CustomRequest, res: any) {
  try {
    const caller = await checkAdmin(req);
    const db = requireAdminDb();

    if (req.method === "GET") {
      const snap = await db.collection("users").orderBy("deletedAt", "desc").limit(300).get();
      const items = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return { uid: d.id, email: x.email || "", displayName: x.displayName || "", level: x.level || 1, role: x.role || "user",
          deletedAt: iso(x.deletedAt), deletedByEmail: x.deletedByEmail || "", deleteReason: x.deleteReason || "" };
      });
      return res.status(200).json({ success: true, items });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const b = req.body || {};
    const action = String(b.action || "delete");
    const uid = String(b.uid || "");
    if (!uid || uid.length > 128) return res.status(400).json({ error: "Thiếu UID người dùng." });
    const ref = db.collection("users").doc(uid);
    const snap = await ref.get();
    const x: any = snap.exists ? snap.data() || {} : {};
    const email = String(x.email || (typeof b.email === "string" ? b.email : "")).toLowerCase();
    (req as any).auditTargetUid = uid; (req as any).auditTargetEmail = email;
    const app = getAdminApp();
    if (!app) throw { status: 500, error: "Admin SDK chưa được cấu hình đầy đủ (Service Account)." };
    const auth = getAuth(app);

    if (action === "delete") {
      await guardTarget(req, caller, uid, email, "xoá");
      if (x.deletedAt) return res.status(409).json({ error: "Tài khoản này đã ở mục Tài khoản đã xoá." });
      const reason = str(b.reason, 300);
      try { await auth.updateUser(uid, { disabled: true }); await auth.revokeRefreshTokens(uid); }
      catch (ae: any) { if (ae?.code !== "auth/user-not-found") throw { status: 500, error: "Không khoá được đăng nhập của tài khoản." }; }
      await ref.set({
        deletedAt: FieldValue.serverTimestamp(), deletedBy: caller.uid, deletedByEmail: String(caller.email || "").toLowerCase(),
        deleteReason: reason, blockedBeforeDelete: x.isBlocked === true, isBlocked: true, email, uid,
      }, { merge: true });
      (req as any).auditSummary = `Xoá tài khoản ${email || uid} (vào mục Tài khoản đã xoá, khôi phục được)${reason ? ` · lý do: ${reason}` : ""}`;
      return res.status(200).json({ success: true, soft: true });
    }

    if (action === "restore") {
      await guardTarget(req, caller, uid, email, "khôi phục");
      if (!x.deletedAt) return res.status(409).json({ error: "Tài khoản này không ở mục Tài khoản đã xoá." });
      try { await auth.updateUser(uid, { disabled: false }); }
      catch (ae: any) {
        if (ae?.code === "auth/user-not-found") return res.status(409).json({ error: "Tài khoản đăng nhập của người này không còn nên không khôi phục được. Hãy xoá vĩnh viễn rồi tạo tài khoản mới." });
        throw { status: 500, error: "Không mở lại được đăng nhập của tài khoản." };
      }
      await ref.set({
        isBlocked: x.blockedBeforeDelete === true, deletedAt: FieldValue.delete(), deletedBy: FieldValue.delete(), deletedByEmail: FieldValue.delete(),
        deleteReason: FieldValue.delete(), blockedBeforeDelete: FieldValue.delete(),
        restoredAt: FieldValue.serverTimestamp(), restoredByEmail: String(caller.email || "").toLowerCase(),
      }, { merge: true });
      if (email) { try { await db.collection("blacklist").doc(email).delete(); } catch { /* không có */ } }
      try {
        await ref.collection("notifications").add({ kind: "account", status: "up", title: "Tài khoản đã được khôi phục", body: "Quản trị viên đã khôi phục tài khoản của bạn với Level, key và tài liệu như trước.", read: false, createdAt: FieldValue.serverTimestamp() });
      } catch { /* chuông thông báo không bắt buộc */ }
      (req as any).auditSummary = `Khôi phục tài khoản ${email || uid}`;
      return res.status(200).json({ success: true });
    }

    if (action === "purge") {
      await guardTarget(req, caller, uid, email, "xoá vĩnh viễn");
      if (snap.exists && !x.deletedAt) return res.status(409).json({ error: "Chỉ xoá vĩnh viễn được tài khoản đã ở mục Tài khoản đã xoá." });
      const mysql = await purgeUser(req, uid, email);
      (req as any).auditSummary = `Xoá vĩnh viễn tài khoản ${email || uid} (không khôi phục được)`;
      return res.status(200).json({ success: true, mysql });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
