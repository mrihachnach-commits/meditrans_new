import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminApp, firestoreRest, CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, isPrimaryAdminToken, isPrimaryAdminTarget, sendApiError, requireAdminDb } from "../../api/_utils.js";
import { purgeTranslationStore } from "../../api/_translationApi.js";
import { notify, tgEsc, APP_URL } from "../notify/telegram.js";

/** v14: báo Telegram nút "Xoá, khôi phục, bỏ chặn tài khoản". Không bao giờ ném lỗi. */
export const tellAccount = (db: any, icon: string, what: string, email: string, by: string, extra = "") =>
  notify(db, "account", `${icon} <b>${tgEsc(what)}</b>\n${tgEsc(email)}\n${extra ? `${tgEsc(extra)}\n` : ""}Người xử lý: ${tgEsc(by)}`,
    [{ text: "Mở Tài khoản đã xoá", url: `${APP_URL}/app/?admin=deleted` }]);

/**
 * v14: xoá mềm tài khoản.
 *  POST { uid, reason? }               → chuyển vào "Tài khoản đã xoá": khoá đăng nhập (Auth disabled), giữ nguyên
 *                                         Level, hạn mức, key, tài liệu và lịch sử để khôi phục được.
 *  GET                                  → danh sách tài khoản đã xoá (ai xoá, lúc nào, lý do).
 *  POST { action: 'restore', uid }      → khôi phục như cũ.
 *  POST { action: 'purge', uid }        → xoá vĩnh viễn (chỉ tài khoản đã ở mục Tài khoản đã xoá): cách xoá hẳn của v13.
 *  POST { action: 'unblock', email }    → bỏ chặn email bị xoá ở bản cũ hoặc xoá vĩnh viễn (danh sách đen) và mở lại tài khoản.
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

/**
 * v14: mở lại email trong danh sách đen (xoá ở bản cũ hoặc xoá vĩnh viễn). Dữ liệu cũ đã mất, chỉ mở lại đăng nhập:
 * gỡ khỏi danh sách đen; còn tài khoản đăng nhập thì bật lại. Bỏ chặn không tạo sẵn hồ sơ: lần đăng nhập tới, ứng dụng tạo hồ sơ
 * Level 1 như tài khoản mới và báo Telegram "Tài khoản mới". Tạo tài khoản bằng email bị chặn thì ghi hồ sơ theo Level vừa nhập.
 * Dùng chung cho nút Bỏ chặn / Phục hồi và cho Tạo tài khoản bằng email đã có. Trả uid ("" nếu chưa có tài khoản đăng nhập).
 */
export async function reopenEmail(db: any, auth: any, email: string, by: string, extra: { password?: string; profile?: Record<string, any> } = {}) {
  let rec: any = null;
  try { rec = await auth.getUserByEmail(email); }
  catch (e: any) { if (e?.code !== "auth/user-not-found") throw { status: 500, error: "Không đọc được tài khoản đăng nhập." }; }
  if (rec) {
    const ref = db.collection("users").doc(rec.uid);
    const cur = await ref.get();
    if (cur.exists && cur.data()?.deletedAt) throw { status: 409, error: "Email này thuộc tài khoản ở mục Tài khoản đã xoá. Hãy bấm Khôi phục ở đó để lấy lại cả dữ liệu cũ." };
    await auth.updateUser(rec.uid, { disabled: false, ...(extra.password ? { password: extra.password } : {}) });
    if (extra.profile) {
      const base = { uid: rec.uid, email, displayName: rec.displayName || email.split("@")[0], role: "user", level: 1, isBlocked: false, createdAt: new Date().toISOString() };
      await ref.set({ ...(cur.exists ? {} : base), ...extra.profile, reopenedAt: FieldValue.serverTimestamp(), reopenedByEmail: by }, { merge: true });
    }
  }
  try { await db.collection("blacklist").doc(email).delete(); } catch { /* không có */ }
  return rec ? rec.uid : "";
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
      // v14: email bị chặn (xoá ở bản cũ hoặc xoá vĩnh viễn) không có bản xoá mềm tương ứng
      const soft = new Set(items.map((i: any) => String(i.email).toLowerCase()));
      const bl = await db.collection("blacklist").limit(500).get();
      const blocked = bl.docs.map((d: any) => { const x = d.data() || {}; return { email: String(x.email || d.id).toLowerCase(), blockedAt: iso(x.createdAt), reason: x.reason === "Deleted by admin" ? "" : String(x.reason || "") }; })
        .filter((i: any) => i.email && !soft.has(i.email))
        .sort((a: any, b: any) => String(b.blockedAt || "").localeCompare(String(a.blockedAt || "")));
      return res.status(200).json({ success: true, items, blocked });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const b = req.body || {};
    const action = String(b.action || "delete");
    if (action === "unblock") {
      const em = str(b.email, 254).toLowerCase();
      if (!em) return res.status(400).json({ error: "Thiếu email." });
      (req as any).auditTargetEmail = em;
      if (!(await db.collection("blacklist").doc(em).get()).exists) return res.status(409).json({ error: "Email này không còn bị chặn." });
      const app0 = getAdminApp();
      if (!app0) throw { status: 500, error: "Admin SDK chưa được cấu hình đầy đủ (Service Account)." };
      const id = await reopenEmail(db, getAuth(app0), em, String(caller.email || "").toLowerCase());
      (req as any).auditTargetUid = id || undefined;
      (req as any).auditSummary = `Bỏ chặn email ${em}${id ? " và mở lại tài khoản (dữ liệu cũ không còn)" : " (chưa có tài khoản đăng nhập)"}`;
      await tellAccount(db, "🔓", "Bỏ chặn email", em, String(caller.email || ""), id ? "Đã mở lại tài khoản, dữ liệu cũ không còn" : "Chưa có tài khoản đăng nhập");
      return res.status(200).json({ success: true, uid: id, reopened: !!id });
    }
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
      await tellAccount(db, "🗑️", "Xoá tài khoản (khôi phục được)", email || uid, String(caller.email || ""), reason ? `Lý do: ${reason}` : "");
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
      await tellAccount(db, "♻️", "Khôi phục tài khoản", email || uid, String(caller.email || ""));
      return res.status(200).json({ success: true });
    }

    if (action === "purge") {
      await guardTarget(req, caller, uid, email, "xoá vĩnh viễn");
      if (snap.exists && !x.deletedAt) return res.status(409).json({ error: "Chỉ xoá vĩnh viễn được tài khoản đã ở mục Tài khoản đã xoá." });
      const mysql = await purgeUser(req, uid, email);
      (req as any).auditSummary = `Xoá vĩnh viễn tài khoản ${email || uid} (không khôi phục được)`;
      await tellAccount(db, "⛔", "Xoá vĩnh viễn tài khoản", email || uid, String(caller.email || ""), "Không khôi phục được, email bị chặn");
      return res.status(200).json({ success: true, mysql });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
