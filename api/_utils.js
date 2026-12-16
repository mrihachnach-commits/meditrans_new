import { 
  firebaseConfig, 
  getAdminApp, 
  getAdminFirestore,
  firestoreRest, 
} from "../lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";

// In-memory cache for verified tokens
// v10.3: giới hạn kích thước cache (tránh phình bộ nhớ) + không giữ quá hạn token
export const tokenCache = new Map();
const TOKEN_CACHE_MAX = 500;
const cacheToken = (idToken, decodedToken, now) => {
  const expMs = typeof decodedToken?.exp === "number" ? decodedToken.exp * 1000 : now + 5 * 60 * 1000;
  const expiry = Math.min(now + 5 * 60 * 1000, expMs);
  if (tokenCache.size >= TOKEN_CACHE_MAX) {
    for (const [k, v] of tokenCache) {
      if (!v || v.expiry <= now) tokenCache.delete(k);
    }
    while (tokenCache.size >= TOKEN_CACHE_MAX) {
      const oldest = tokenCache.keys().next().value;
      if (oldest === undefined) break;
      tokenCache.delete(oldest);
    }
  }
  tokenCache.set(idToken, { decodedToken, expiry });
};

// v10.3: admin chính = UID cố định hoặc email chính ĐÃ XÁC MINH
export const isPrimaryAdminToken = (decodedToken) => {
  if (!decodedToken) return false;
  const email = String(decodedToken.email || "").toLowerCase();
  const verified = Boolean(decodedToken.email_verified || decodedToken.emailVerified);
  return PRIMARY_ADMIN_UIDS.includes(decodedToken.uid) || (email !== "" && verified && PRIMARY_ADMIN_EMAILS.includes(email));
};

// v10.3: tài khoản đích có phải admin chính không (tra email thật qua Admin SDK, không tin body)
export const isPrimaryAdminTarget = async (uid, emailHint) => {
  if (!uid) return false;
  if (PRIMARY_ADMIN_UIDS.includes(uid)) return true;
  if (emailHint && PRIMARY_ADMIN_EMAILS.includes(String(emailHint).toLowerCase())) return true;
  try {
    const adminApp = getAdminApp();
    if (adminApp) {
      const rec = await getAuth(adminApp).getUser(uid);
      const email = String(rec?.email || "").toLowerCase();
      return email !== "" && PRIMARY_ADMIN_EMAILS.includes(email);
    }
  } catch (e) {
    // user-not-found → không phải admin chính
  }
  return false;
};

/**
 * v10.3: xác thực Firebase ID token (Bearer) cho mọi người dùng đã đăng nhập (không cần admin).
 * Ném { status, error } nếu thiếu / sai token.
 */
export const verifyUserToken = async (req) => {
  if (firebaseConfig.error) {
    console.error("[Server] Firebase config error:", firebaseConfig.error);
    throw { status: 500, error: "Dịch vụ chưa được cấu hình đúng." };
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw { status: 401, error: "Unauthorized: Thiếu token xác thực" };
  }
  const idToken = authHeader.split("Bearer ")[1].trim();
  if (!idToken) throw { status: 401, error: "Unauthorized: Thiếu token xác thực" };
  req.idToken = idToken;
  const now = Date.now();
  const cached = tokenCache.get(idToken);
  if (cached && cached.expiry > now) {
    req.user = cached.decodedToken;
    return cached.decodedToken;
  }
  let decodedToken = null;
  const adminApp = getAdminApp();
  if (adminApp) {
    try {
      decodedToken = await getAuth(adminApp).verifyIdToken(idToken);
    } catch (e) {
      console.warn("[Server] verifyUserToken: Admin SDK verification failed:", e.message);
    }
  }
  if (!decodedToken) {
    let verifyRes;
    let verifyData = null;
    try {
      verifyRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });
      verifyData = await verifyRes.json().catch(() => null);
    } catch (e) {
      console.warn("[Server] verifyUserToken: REST lookup failed:", e.message);
      throw { status: 503, error: "Không xác thực được token (dịch vụ tạm lỗi)." };
    }
    if (verifyRes.status === 429) throw { status: 429, error: "Hệ thống đang bận (Rate Limit Exceeded)." };
    if (!verifyRes.ok || !verifyData?.users || verifyData.users.length === 0) {
      throw { status: 401, error: "Xác thực token thất bại." };
    }
    decodedToken = verifyData.users[0];
    decodedToken.uid = decodedToken.localId;
  }
  cacheToken(idToken, decodedToken, now);
  req.user = decodedToken;
  return decodedToken;
};

export const PRIMARY_ADMIN_EMAILS = ["hoanghiep1296@gmail.com", "mrihachnach@gmail.com"];
export const PRIMARY_ADMIN_UIDS = ["4cFbfQhPMpgStJXZ9EpAVcd90i33"];

export const checkAdmin = async (req) => {
  try {
    if (firebaseConfig.error) {
      console.error("[Server] Firebase config error:", firebaseConfig.error);
      throw { status: 500, error: "Dịch vụ chưa được cấu hình đúng." };
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      console.warn("[Server] checkAdmin: Missing auth header");
      throw { status: 401, error: "Unauthorized: Thiếu token xác thực" };
    }

    const idToken = authHeader.split("Bearer ")[1].trim();
    req.idToken = idToken;

    // Check cache first
    const now = Date.now();
    const cached = tokenCache.get(idToken);
    if (cached && cached.expiry > now) {
      const decodedToken = cached.decodedToken;
      const userEmail = (decodedToken.email || "").toLowerCase();
      const userUid = decodedToken.uid;
      const isEmailVerified = Boolean(decodedToken.email_verified || decodedToken.emailVerified);
      
      const isPrimaryAdmin = (userEmail !== "" && PRIMARY_ADMIN_EMAILS.includes(userEmail) && isEmailVerified) || (PRIMARY_ADMIN_UIDS.includes(userUid));
      if (isPrimaryAdmin) {
        req.user = decodedToken;
        return decodedToken;
      }

      // Check role in DB
      let roleIsAdmin = false;
      const adminApp = getAdminApp();
      if (adminApp && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
        try {
          const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
          const adminDb = getAdminFirestore(adminApp, dbId);
          const snap = await adminDb.collection("users").doc(userUid).get();
          const role = snap.exists ? snap.data()?.role : null;
          if (snap.exists && (role === "admin" || role === "deputy") && snap.data()?.isBlocked !== true) {
            roleIsAdmin = true;
          }
        } catch (e) {
          console.warn("[checkAdmin cache] Admin Firestore lookup error:", e.message);
        }
      }
      if (!roleIsAdmin) {
        const userDoc = await firestoreRest.getDoc("users", userUid, idToken);
        const role = userDoc.exists ? userDoc.data?.role : null;
        if (userDoc.exists && (role === "admin" || role === "deputy") && userDoc.data.isBlocked !== true) {
          roleIsAdmin = true;
        }
      }

      if (roleIsAdmin) {
        req.user = decodedToken;
        return decodedToken;
      }
      throw { status: 403, error: "Chức năng này chỉ dành cho Quản trị viên (Level 5+)." };
    }

    let decodedToken = null;
    const adminApp = getAdminApp();

    if (adminApp) {
      try {
        console.log("[Server] checkAdmin: Verifying ID token via Admin SDK...");
        decodedToken = await getAuth(adminApp).verifyIdToken(idToken);
      } catch (e) {
        console.warn("[Server] checkAdmin: Admin SDK verification failed, falling back to REST API:", e.message);
      }
    }

    if (!decodedToken) {
      console.log("[Server] checkAdmin: Verifying ID token via Identity Toolkit REST API...");
      const verifyRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${firebaseConfig.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });
      
      // v10.3: JSON.parse an toàn
      const verifyData = await verifyRes.json().catch(() => ({}));
      
      if (verifyRes.status === 429) {
        throw { status: 429, error: "Hệ thống đang bận (Rate Limit Exceeded). Vui lòng đợi 1-2 phút và thử lại." };
      }

      if (!verifyRes.ok || !verifyData.users || verifyData.users.length === 0) {
        throw { status: 401, error: "Xác thực token thất bại." };
      }

      decodedToken = verifyData.users[0];
      decodedToken.uid = decodedToken.localId;
    }

    // Cache the result (v10.3: cache có giới hạn)
    cacheToken(idToken, decodedToken, now);
    
    const userEmail = (decodedToken.email || "").toLowerCase();
    const userUid = decodedToken.uid;
    const isEmailVerified = Boolean(decodedToken.email_verified || decodedToken.emailVerified);
    
    const isPrimaryAdmin = (userEmail !== "" && PRIMARY_ADMIN_EMAILS.includes(userEmail) && isEmailVerified) || (PRIMARY_ADMIN_UIDS.includes(userUid));
    if (isPrimaryAdmin) {
      req.user = decodedToken;
      return decodedToken;
    }

    let roleIsAdmin = false;
    if (adminApp && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
      try {
        const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
        const adminDb = getAdminFirestore(adminApp, dbId);
        const snap = await adminDb.collection("users").doc(userUid).get();
        const role = snap.data()?.role;
        if (snap.exists && (role === "admin" || role === "deputy") && snap.data()?.isBlocked !== true) {
          roleIsAdmin = true;
        }
      } catch (e) {
        console.warn("[checkAdmin] Admin Firestore lookup error:", e.message);
      }
    }
    if (!roleIsAdmin) {
      const userDoc = await firestoreRest.getDoc("users", userUid, idToken);
      const role = userDoc.data?.role;
      if (userDoc.exists && (role === "admin" || role === "deputy") && userDoc.data.isBlocked !== true) {
        roleIsAdmin = true;
      }
    }

    if (roleIsAdmin) {
      req.user = decodedToken;
      return decodedToken;
    }
    throw { status: 403, error: "Chức năng này chỉ dành cho Quản trị viên (Level 5+)." };
  } catch (err) {
    if (err.status) throw err;
    // v10.3: không trả chi tiết lỗi nội bộ cho client (chỉ ghi log)
    console.error("[Server] checkAdmin error:", err?.message || err);
    throw { status: 500, error: err.error || "Lỗi hệ thống" };
  }
};

/**
 * v10.3: trả lỗi cho client — chỉ thông điệp do máy chủ tự đặt (err.error), không lộ err.message / details nội bộ.
 */
/**
 * v11.16: ghi lỗi máy chủ (500, hết hạn mức Firebase…) vào nhật ký lỗi trên MySQL — mục "Kiểm tra hệ thống".
 * Chỉ khi đã cấu hình API MySQL; không bao giờ làm hỏng yêu cầu chính (tối đa 3 giây, nuốt mọi lỗi).
 */
export const isFirebaseQuotaError = (e) => {
  const code = e?.code ?? e?.errorInfo?.code;
  const msg = String(e?.message || e?.details || "");
  return code === 8 || code === "resource-exhausted" || /RESOURCE_EXHAUSTED|quota (exceeded|limit)|exceeded.*quota/i.test(msg);
};
// v12.20: không gửi / ghi bất kỳ chuỗi nào giống key hay token (bản rút gọn của src/utils/redactKeys.ts)
export const redactSecrets = (t) => String(t ?? "")
  .replace(/(Bearer|Basic)\s+[A-Za-z0-9_\-.=+/]{8,}/gi, "$1 [đã ẩn]")
  .replace(/((?:api[_-]?key|key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,;]{6,}/gi, "$1[đã ẩn]")
  .replace(/AIza[0-9A-Za-z_\-]{10,}/g, "[đã ẩn]")
  .replace(/\b(?:sk|pk|rk)[-_](?:[A-Za-z0-9]+[-_])*[A-Za-z0-9]{8,}/g, "[đã ẩn]")
  .replace(/\b(?:gsk|xai|hf|ghp|gho|glpat|ya29)[-_.][A-Za-z0-9_\-.]{8,}/g, "[đã ẩn]")
  .replace(/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}(?:\.[A-Za-z0-9_\-]+)?/g, "[đã ẩn]")
  .replace(/\b[A-Za-z0-9_\-]{32,}\b/g, "[đã ẩn]")
  .replace(/(?:\.\.\.|…|•{2,})[A-Za-z0-9]{3,6}\b/g, "[đã ẩn]");
export const reportServerError = async (info) => {
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  const secret = String(process.env.TRANSLATION_API_SERVER_SECRET || process.env.TRANSLATION_API_PURGE_SECRET || "").trim();
  if (!/^https:\/\//.test(url) || secret.length < 32) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Purge-Secret": secret },
      body: JSON.stringify({ action: "site.logError", kind: info.kind || "http500", code: String(info.code || "").slice(0, 64),
        message: redactSecrets(info.message).slice(0, 500), path: redactSecrets(info.path).slice(0, 200), uid: info.uid || "" }),
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
  } catch { /* bỏ qua */ }
};

export const sendApiError = (res, err, fallback = "Lỗi hệ thống") => {
  const status = Number(err?.status) || 500;
  if (!err?.status || status >= 500) {
    console.error("[Server] API error:", redactSecrets(err?.message || err?.error || err), redactSecrets(err?.details || ""));
    const quota = isFirebaseQuotaError(err);
    // Không chờ: ghi nhật ký song song với câu trả lời
    void reportServerError({
      kind: quota ? "quota" : "http500",
      code: String(err?.code ?? status),
      message: String(err?.message || err?.error || fallback),
      path: String(res?.req?.url || res?.req?.originalUrl || ""),
    });
  }
  const msg = err?.status && typeof err?.error === "string" ? err.error : fallback;
  if (!res.headersSent) return res.status(status).json({ error: msg });
};

/**
 * Vai trò của một tài khoản trong hồ sơ users/{uid}: 'user' | 'deputy' | 'admin' (+ isBlocked).
 * Ưu tiên Admin SDK (không phụ thuộc rules); không có thì đọc qua REST bằng token của chính người gọi.
 */
export const getProfileRole = async (uid, idToken) => {
  const adminApp = getAdminApp();
  if (adminApp && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    try {
      const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
      const snap = await getAdminFirestore(adminApp, dbId).collection("users").doc(uid).get();
      const d = snap.exists ? snap.data() || {} : {};
      return { role: String(d.role || "user"), isBlocked: d.isBlocked === true, exists: snap.exists };
    } catch (e) {
      console.warn("[getProfileRole] Admin Firestore lookup error:", e?.message);
    }
  }
  try {
    const r = await firestoreRest.getDoc("users", uid, idToken);
    const d = r.exists ? r.data || {} : {};
    return { role: String(d.role || "user"), isBlocked: d.isBlocked === true, exists: !!r.exists };
  } catch (e) {
    console.warn("[getProfileRole] REST lookup error:", e?.message);
    return { role: "user", isBlocked: false, exists: false };
  }
};

/**
 * Nhân sự quản trị: Level 6 (quản trị viên chính) hoặc Level 5 (quản trị). Trả { user, level }.
 */
export const checkStaff = async (req) => {
  const decoded = await verifyUserToken(req);
  if (isPrimaryAdminToken(decoded)) return { user: decoded, level: 6 };
  const p = await getProfileRole(decoded.uid, req.idToken);
  if (p.isBlocked) throw { status: 403, error: "Tài khoản của bạn đã bị khóa." };
  if (p.role === "admin" || p.role === "deputy") return { user: decoded, level: 5 };
  throw { status: 403, error: "Bạn không có quyền quản trị." };
};

/** Che key: chỉ trả 4 ký tự cuối (máy chủ KHÔNG BAO GIỜ trả giá trị key đầy đủ cho trình duyệt). */
export const maskKeyServer = (value) => {
  const s = String(value ?? "").trim();
  if (!s) return "";
  return s.length <= 8 ? "••••" : `••••••••${s.slice(-4)}`;
};

/** Firestore Admin (bắt buộc cho các API quản lý key — rules đã chặn trình duyệt). */
export const requireAdminDb = () => {
  const adminApp = getAdminApp();
  if (!adminApp || !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PRIVATE_KEY) {
    throw { status: 500, error: "Chưa cấu hình Firebase Admin SDK (Service Account) trên máy chủ." };
  }
  const dbId = firebaseConfig.firestoreDatabaseId || 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b';
  return getAdminFirestore(adminApp, dbId);
};
