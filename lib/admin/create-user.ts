import { getAuth } from "firebase-admin/auth";
import { firebaseConfig, getAdminApp, firestoreRest, CustomRequest } from "../firebaseAdmin.js";
import { checkStaff, isPrimaryAdminToken, sendApiError, requireAdminDb, PRIMARY_ADMIN_EMAILS } from "../../api/_utils.js";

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
    if (wantRole === "admin" && !isPrimaryAdminToken(caller)) {
      return res.status(403).json({ error: "Chỉ quản trị viên chính mới được tạo tài khoản Quản trị viên (Level 5)." });
    }
    if (wantRole === "deputy" && callerLevel < 5) {
      return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được tạo tài khoản Quản trị phụ (Level 4)." });
    }
    // Quản trị phụ cần máy chủ có Service Account (ghi hồ sơ bằng Admin SDK) — kiểm tra TRƯỚC khi tạo tài khoản đăng nhập
    if (callerLevel < 5) {
      try { requireAdminDb(); } catch { return res.status(500).json({ error: "Máy chủ chưa cấu hình Service Account nên Quản trị phụ chưa tạo được tài khoản. Hãy nhờ Quản trị viên." }); }
    }
    const wantLevel = wantRole === "user" ? Math.min(3, Math.max(1, Math.floor(Number(req.body?.level) || 1))) : 1;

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
      if (e?.code === 'auth/email-already-exists') throw { status: 400, error: "Lỗi tạo tài khoản: EMAIL_EXISTS" };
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
        throw { status: 400, error: code ? `Lỗi tạo tài khoản: ${code}` : "Lỗi tạo tài khoản" };
      }
      uid = signUpData.localId;
    }
    
    // role: 'user' | 'deputy' | 'admin' (đã kiểm tra quyền ở trên)
    const userData = { uid, email: cleanEmail, displayName: displayName || cleanEmail.split('@')[0], role: wantRole, level: wantLevel, isBlocked: false, createdAt: new Date().toISOString() };
    // Ghi hồ sơ bằng Admin SDK (không phụ thuộc rules); thiếu Service Account thì ghi qua REST bằng token người gọi
    let adminDb: any = null;
    try { adminDb = requireAdminDb(); } catch { adminDb = null; }
    if (adminDb) {
      await adminDb.collection("users").doc(uid).set(userData, { merge: true });
      // Tạo lại tài khoản cho email từng bị xóa → gỡ khỏi danh sách đen
      try { await adminDb.collection("blacklist").doc(cleanEmail).delete(); } catch { /* không có mục nào */ }
    } else {
      if (callerLevel < 5) throw { status: 500, error: "Máy chủ chưa cấu hình Service Account nên Quản trị phụ không tạo được hồ sơ. Hãy nhờ Quản trị viên." };
      await firestoreRest.setDoc("users", uid, userData, req.idToken);
      try { await firestoreRest.deleteDoc("blacklist", cleanEmail, req.idToken); } catch { /* không có mục nào */ }
    }
    
    return res.status(200).json({ success: true, dbSuccess: true, uid, userData });
  } catch (err: any) {
    // v10.3: không trả err.message thô
    return sendApiError(res, err);
  }
}
