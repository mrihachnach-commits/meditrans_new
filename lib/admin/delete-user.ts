import { getAuth } from "firebase-admin/auth";
import { getAdminApp, firestoreRest, CustomRequest } from "../firebaseAdmin.js";
import { checkAdmin, isPrimaryAdminToken, isPrimaryAdminTarget, sendApiError, requireAdminDb } from "../../api/_utils.js";
import { purgeTranslationStore } from "../../api/_translationApi.js";

export default async function handler(req: CustomRequest, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const caller = await checkAdmin(req);
    
    const { uid, email } = req.body || {};
    // v10.3: kiểm tra đầu vào
    if (!uid || typeof uid !== "string") return res.status(400).json({ error: "Thiếu UID người dùng." });
    // Không tự xóa chính mình
    if (uid === caller.uid) return res.status(400).json({ error: "Không thể tự xóa tài khoản của chính mình." });
    // v10.3: chỉ admin chính mới được xóa admin chính
    if (!isPrimaryAdminToken(caller) && await isPrimaryAdminTarget(uid, email)) {
      return res.status(403).json({ error: "Không được xóa tài khoản quản trị viên chính." });
    }
    // Admin thường không được xóa admin khác (chỉ admin chính). Vai trò đọc từ DB, không tin body.
    if (!isPrimaryAdminToken(caller)) {
      try {
        const target = await firestoreRest.getDoc("users", uid, req.idToken);
        if (target.exists && (target.data?.role === "admin" || target.data?.role === "deputy")) {
          return res.status(403).json({ error: "Chỉ Quản trị viên chính (Level 6) mới được xóa tài khoản quản trị." });
        }
      } catch (e: any) {
        console.warn("[delete-user] Không đọc được vai trò tài khoản đích:", e?.message);
        return res.status(500).json({ error: "Không xác minh được vai trò tài khoản cần xóa." });
      }
    }
    console.log(`[Server] Admin delete-user request for ${uid}`);
    
    let authDeleted = false;
    const currentAdminApp = getAdminApp();
    
    if (currentAdminApp) {
      try {
        console.log(`[Server] Deleting user ${uid} from Firebase Auth...`);
        await getAuth(currentAdminApp).deleteUser(uid);
        console.log(`[Server] User ${uid} deleted from Firebase Auth.`);
        authDeleted = true;
      } catch (ae: any) {
        console.error(`[Server] Error deleting user from Auth: ${ae.message}`);
        if (ae.code === 'auth/user-not-found') {
          authDeleted = true; 
        } else {
          // v10.3: không trả ae.message thô
          throw { status: 500, error: "Lỗi xóa tài khoản khỏi Authentication." };
        }
      }
    } else {
      throw { status: 500, error: "Admin SDK chưa được cấu hình đầy đủ (Service Account)." };
    }
    
    // v11.10: xoá TOÀN BỘ dữ liệu của tài khoản (hồ sơ + tài liệu, bản dịch, tóm tắt, thư mục, cài đặt, lượt dùng
    // + key cá nhân + bộ đếm AI). Trước đây chỉ xoá hồ sơ users/{uid} → key và bản dịch còn lại trong Firestore.
    let dataDeleted = false;
    let adminDb: any = null;
    try { adminDb = requireAdminDb(); } catch { adminDb = null; }
    if (adminDb) {
      await adminDb.recursiveDelete(adminDb.collection("users").doc(uid));
      const keys = await adminDb.collection("apiKeys").where("ownerId", "==", uid).get();
      for (let i = 0; i < keys.docs.length; i += 400) {
        const batch = adminDb.batch();
        keys.docs.slice(i, i + 400).forEach((d: any) => batch.delete(d.ref));
        await batch.commit();
      }
      try { await adminDb.collection("aiUsage").doc(uid).delete(); } catch { /* không có */ }
      try { await adminDb.collection("trialRequests").doc(uid).delete(); } catch { /* v13: yêu cầu xin thêm trang dịch thử */ }
      dataDeleted = true;
    } else {
      await firestoreRest.deleteDoc("users", uid, req.idToken);
    }
    
    if (email && typeof email === "string") {
      await firestoreRest.setDoc("blacklist", email.toLowerCase(), {
        email: email.toLowerCase(),
        uid: uid,
        reason: "Deleted by admin",
        createdAt: new Date().toISOString()
      }, req.idToken);
    }
    
    // v11.13: bản dịch trên MySQL (nếu dùng hosting)
    const mysql = await purgeTranslationStore({ action: "purgeUser", uid });
    return res.status(200).json({ success: true, authDeleted, dataDeleted, mysql });
  } catch (err: any) {
    // v10.3: không trả err.message thô
    return sendApiError(res, err);
  }
}
