import { getAuth } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { CustomRequest, getAdminApp } from "../firebaseAdmin.js";
import {
  verifyUserToken,
  isPrimaryAdminToken,
  requireAdminDb,
  sendApiError,
  PRIMARY_ADMIN_UIDS,
  PRIMARY_ADMIN_EMAILS,
} from "../../api/_utils.js";

/**
 * ĐẶT LẠI TOÀN BỘ HỆ THỐNG — chỉ QUẢN TRỊ VIÊN CHÍNH. Không thể hoàn tác.
 *
 * Xoá toàn bộ Firestore (mọi tài khoản, tài liệu, bản dịch, bản dịch giữ định dạng, tóm tắt, thư mục, key cá nhân,
 * lượt dùng, danh sách đen; tuỳ chọn cả kho key hệ thống) và mọi tài khoản đăng nhập Firebase Auth,
 * CHỈ GIỮ tài khoản quản trị viên chính (đăng nhập + hồ sơ users/{uid} với role 'admin').
 *
 * Bảo vệ:
 *  - Token phải của quản trị viên chính (UID cố định hoặc email chính đã xác minh) — admin Level 5 khác cũng không được.
 *  - Phải vừa đăng nhập lại (auth_time trong 10 phút) — chống dùng phiên bị bỏ quên trên máy khác.
 *  - Body phải có confirm === "XÓA TOÀN BỘ".
 *  - Cần Service Account (Admin SDK).
 *
 * Dữ liệu lớn có thể vượt thời gian của một lần gọi → API làm theo từng đợt, trả { done:false } để trình duyệt gọi tiếp.
 * Tệp PDF nằm trên Google Drive của TỪNG người dùng: máy chủ không có quyền xoá (chỉ trình duyệt của quản trị viên
 * xoá được thư mục MedTran trong Drive của chính mình).
 */
export const RESET_CONFIRM_PHRASE = "XÓA TOÀN BỘ";
/**
 * KHÔNG BAO GIỜ xoá khi đặt lại hệ thống: nhật ký quản trị và toàn bộ dữ liệu của trang web công khai
 * (landing page, bài viết, trang Nâng cấp/Liên hệ, tác giả, bình luận, tin nhắn liên hệ).
 * Bản thân landing page là tệp tĩnh trong mã nguồn (index.html, public/, content/) nên vốn không nằm trong Firebase.
 */
export const KEEP_COLLECTIONS = new Set([
  "adminLogs",       // nhật ký thao tác quản trị
  "sitePosts",       // bài viết soạn trong Trang quản trị
  "sitePages",       // trang Nâng cấp / Liên hệ
  "siteMeta",        // tác giả, trạng thái "Cập nhật lên web"
  "postComments",    // bình luận bài viết
  "contactMessages", // tin nhắn từ trang Liên hệ
]);
const TIME_BUDGET_MS = 45_000; // mỗi đợt; trình duyệt gọi lại tới khi xong
const REAUTH_MAX_AGE_S = 10 * 60;

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const started = Date.now();
  const timeLeft = () => TIME_BUDGET_MS - (Date.now() - started);

  try {
    const caller: any = await verifyUserToken(req);
    if (!isPrimaryAdminToken(caller)) {
      return res.status(403).json({ error: "Chỉ quản trị viên chính mới được đặt lại toàn bộ hệ thống." });
    }
    const authTime = Number(caller?.auth_time || 0);
    if (!authTime || Date.now() / 1000 - authTime > REAUTH_MAX_AGE_S) {
      return res.status(401).json({ error: "Vui lòng đăng nhập lại để xác nhận thao tác này.", code: "REAUTH_REQUIRED" });
    }
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    if (body.confirm !== RESET_CONFIRM_PHRASE) {
      return res.status(400).json({ error: `Cụm xác nhận không đúng. Hãy gõ chính xác: ${RESET_CONFIRM_PHRASE}` });
    }
    const keepSystemKeys = body.keepSystemKeys === true;

    const db = requireAdminDb();
    const adminApp = getAdminApp();
    const auth = getAuth(adminApp);
    const keepUid: string = caller.uid;
    const deleted = { docs: 0, accounts: 0 };

    // ---- 1. Firestore: xoá từng tài liệu gốc (kèm toàn bộ nhánh con), từng đợt theo thời gian ----
    const collections = await db.listCollections();
    for (const col of collections) {
      if (keepSystemKeys && col.id === "systemShopAiKeys") continue;
      if (KEEP_COLLECTIONS.has(col.id)) continue;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        if (timeLeft() < 5_000) return res.status(200).json({ done: false, deleted });
        const snap = await col.limit(50).get();
        const docs = snap.docs.filter((d: any) => !(col.id === "users" && d.id === keepUid));
        if (docs.length === 0) break;
        for (const d of docs) {
          if (timeLeft() < 3_000) return res.status(200).json({ done: false, deleted });
          await db.recursiveDelete(d.ref);
          deleted.docs++;
        }
        if (snap.size < 50) break;
      }
    }
    // Hồ sơ quản trị viên chính: giữ tài liệu, xoá mọi nhánh con (tài liệu, bản dịch, thư mục, cài đặt, lượt dùng…)
    const keepRef = db.collection("users").doc(keepUid);
    for (const sub of await keepRef.listCollections()) {
      if (timeLeft() < 3_000) return res.status(200).json({ done: false, deleted });
      await db.recursiveDelete(sub);
      deleted.docs++;
    }
    await keepRef.set({
      uid: keepUid,
      email: String(caller.email || "").toLowerCase(),
      displayName: caller.name || caller.email || "Quản trị viên",
      role: "admin",
      isBlocked: false,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    // ---- 2. Firebase Auth: xoá mọi tài khoản trừ quản trị viên chính ----
    const keepEmails = new Set(PRIMARY_ADMIN_EMAILS.map((e: string) => e.toLowerCase()));
    let pageToken: string | undefined = undefined;
    do {
      if (timeLeft() < 4_000) return res.status(200).json({ done: false, deleted });
      const page: any = await auth.listUsers(1000, pageToken);
      const uids = page.users
        .filter((u: any) => u.uid !== keepUid && !PRIMARY_ADMIN_UIDS.includes(u.uid) && !keepEmails.has(String(u.email || "").toLowerCase()))
        .map((u: any) => u.uid);
      if (uids.length) {
        const r = await auth.deleteUsers(uids);
        deleted.accounts += r.successCount;
      }
      pageToken = page.pageToken;
    } while (pageToken);

    // ---- 3. Nhật ký ----
    await db.collection("adminLogs").add({
      action: "factory-reset",
      by: keepUid,
      byEmail: String(caller.email || ""),
      keepSystemKeys,
      at: FieldValue.serverTimestamp(),
    });
    console.warn(`[factory-reset] Hoàn tất bởi ${keepUid}: ${deleted.docs} tài liệu gốc, ${deleted.accounts} tài khoản.`);
    return res.status(200).json({ done: true, deleted });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
