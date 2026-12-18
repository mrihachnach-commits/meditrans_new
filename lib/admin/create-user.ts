import { getAuth } from "firebase-admin/auth";
import { firebaseConfig, getAdminApp, firestoreRest, CustomRequest } from "../firebaseAdmin.js";
import { checkStaff, isPrimaryAdminToken, sendApiError, requireAdminDb, PRIMARY_ADMIN_EMAILS } from "../../api/_utils.js";
import { defaultAdminRole } from "./perms.js";
import { reopenEmail, tellAccount } from "./delete-user.js";

/**
 * v14: email đã có tài khoản đăng nhập. Nếu email bị chặn (xoá ở bản cũ hoặc xoá vĩnh viễn) thì mở lại tài khoản
 * với mật khẩu và Level vừa nhập; dữ liệu cũ không còn. Tài khoản đang hoạt động bình thường thì báo đã tồn tại.
 */
async function reopenExisting(req: CustomRequest, res: any, caller: any, email: string, password: string, displayName: any, role: string, level: number, storage: boolean) {
  const db = requireAdminDb();
  const app = getAdminApp();
  if (!app) throw { status: 500, error: "Admin SDK chưa được cấu hình đầy đủ (Service Account)." };
  const auth = getAuth(app);
  const rec: any = await auth.getUserByEmail(email);
  const snap = await db.collection("users").doc(rec.uid).get();
  const x: any = snap.exists ? snap.data() || {} : {};
  if (x.deletedAt) throw { status: 409, error: "Email này thuộc tài khoản ở mục Tài khoản đã xoá. Hãy bấm Khôi phục ở đó để lấy lại cả dữ liệu cũ." };
  const blocked = (await db.collection("blacklist").doc(email).get()).exists;
  if (!blocked) throw { status: 409, error: "Email này đã có tài khoản đang hoạt động. Tìm trong danh sách Tài khoản để sửa." };
  if ((x.role === "admin" || x.role === "deputy") && !isPrimaryAdminToken(caller)) throw { status: 403, error: "Chỉ Quản trị viên chính (Level 6) mới được mở lại tài khoản quản trị." };
  const profile: Record<string, any> = { displayName: displayName || rec.displayName || email.split("@")[0], role, level, cloudStorageEnabled: storage, isBlocked: false };
  if (role !== "user") profile.adminRole = (await defaultAdminRole(db, String(caller?.email || caller?.uid || ""))).id;
  const uid = await reopenEmail(db, auth, email, String(caller?.email || "").toLowerCase(), { password, profile });
  (req as any).auditTargetUid = uid; (req as any).auditTargetEmail = email;
  (req as any).auditSummary = `Mở lại tài khoản bị chặn ${email} khi tạo tài khoản (đặt mật khẩu mới, dữ liệu cũ không còn)`;
  await tellAccount(db, "🔓", "Bỏ chặn và mở lại khi tạo tài khoản", email, String(caller?.email || ""), "Đặt mật khẩu mới, dữ liệu cũ không còn");
  return res.status(200).json({ success: true, dbSuccess: true, reopened: true, uid, userData: { uid, email, ...profile } });
}

export default async function handler(req: CustomRequest, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // Level 4 tạo được thành viên thường; Level 5 tạo được quản trị phụ; chỉ quản trị viên chính tạo được quản trị viên
    const { user: caller, level: callerLevel } = await checkStaff(req);
    
    const { email, password, displayName, role } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: "Email và mật khẩu là bắt buộc." });
    // v10.3: kiểm tra kiểu dữ liệu đầu vào
    if (typeof email !== "string" || typeof password !== "string" || (displayName != null && typeof displayName !== "string")) {
      return res.status(400).json({ error: "Dữ liệu không hợp lệ." });
    }

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: "Email không hợp lệ." });
    }
    // Không ai được tạo tài khoản bằng email của quản trị viên chính (tránh chiếm quyền Level 5)
    if (PRIMARY_ADMIN_EMAILS.includes(cleanEmail)) {
      return res.status(403).json({ error: "Không được tạo tài khoản bằng email của quản trị viên chính." });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: "Mật khẩu phải từ 6 đến 128 ký tự." });
    }
    if (displayName != null && displayName.length > 100) {
      return res.status(400).json({ error: "Tên hiển thị tối đa 100 ký tự." });
    }
    const wantRole = role === "admin" ? "admin" : role === "deputy" ? "deputy" : "user";
    if ((wantRole === "admin" || wantRole === "deputy") && !isPrimaryAdminToken(caller)) {
      return res.status(403).json({ error: "Chỉ Quản trị viên chính (Level 6) mới được tạo tài khoản Quản trị (Level 5)." });
    }
    const wantLevel = wantRole === "user" ? Math.min(4, Math.max(1, Math.floor(Number(req.body?.level) || 1))) : 1;
    const wantStorage = Boolean(req.body?.cloudStorageEnabled);

    let uid = "";
    try {
      const currentAdminApp = getAdminApp();
      if (!currentAdminApp) throw new Error("Admin SDK not initialized");
      const userRecord = await getAuth(currentAdminApp).createUser({ 
        email: cleanEmail, 
        password, 
        displayName: displayName || cleanEmail.split('@')[0], 
        // Không tự đánh dấu email đã xác minh: email do người tạo nhập, chưa chứng minh được là của chủ thật
        emailVerified: false 
      });
      uid = userRecord.uid;
    } catch (e: any) {
      // Lỗi nghiệp vụ rõ ràng từ Admin SDK → trả luôn, không thử đường dự phòng
      if (e?.code === 'auth/email-already-exists') return await reopenExisting(req, res, caller, cleanEmail, password, displayName, wantRole, wantLevel, wantStorage);
      if (e?.code === 'auth/invalid-password' || e?.code === 'auth/invalid-email') throw { status: 400, error: "Email hoặc mật khẩu không hợp lệ." };
      const signUpResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${firebaseConfig.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password, displayName: displayName || cleanEmail.split('@')[0], returnSecureToken: true })
      });
      // v10.3: JSON.parse an toàn
      const signUpData: any = await signUpResponse.json().catch(() => ({}));
      if (!signUpResponse.ok) {
        // v10.3: chỉ trả mã lỗi Firebase dạng hằng (VD EMAIL_EXISTS), không trả chuỗi thô
        const code = String(signUpData?.error?.message || "").match(/^[A-Z_]+/)?.[0];
        if (code === "EMAIL_EXISTS") throw { status: 409, error: "Email này đã có tài khoản. Máy chủ chưa cấu hình Service Account nên chưa mở lại được." };
        throw { status: 400, error: code ? `Lỗi tạo tài khoản: ${code}` : "Lỗi tạo tài khoản" };
      }
      uid = signUpData.localId;
    }
    
    const userData: Record<string, any> = {
      uid,
      email: cleanEmail,
      displayName: displayName || cleanEmail.split('@')[0],
      role: wantRole,
      level: wantLevel,
      cloudStorageEnabled: wantStorage,
      cloudStorageExpiresAt: null,
      isBlocked: false,
      createdAt: new Date().toISOString()
    };
    // Ghi hồ sơ bằng Admin SDK (không phụ thuộc rules); thiếu Service Account thì ghi qua REST bằng token người gọi
    let adminDb: any = null;
    try { adminDb = requireAdminDb(); } catch { adminDb = null; }
    if (adminDb) {
      // v13: Quản trị mới mặc định vào nhóm "Tài khoản & dịch thuật", không còn Toàn quyền
      if (wantRole !== "user") userData.adminRole = (await defaultAdminRole(adminDb, String(caller?.email || caller?.uid || ""))).id;
      await adminDb.collection("users").doc(uid).set(userData, { merge: true });
      // Tạo lại tài khoản cho email từng bị xóa → gỡ khỏi danh sách đen
      try { await adminDb.collection("blacklist").doc(cleanEmail).delete(); } catch { /* không có mục nào */ }
    } else {
      if (callerLevel < 5 || wantRole !== "user") throw { status: 500, error: "Máy chủ chưa cấu hình Service Account." };
      await firestoreRest.setDoc("users", uid, userData, req.idToken);
      try { await firestoreRest.deleteDoc("blacklist", cleanEmail, req.idToken); } catch { /* không có mục nào */ }
    }
    
    return res.status(200).json({ success: true, dbSuccess: true, uid, userData });
  } catch (err: any) {
    // v10.3: không trả err.message thô
    return sendApiError(res, err);
  }
}
