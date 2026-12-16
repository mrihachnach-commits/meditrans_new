// Gộp toàn bộ route /api/admin/* vào MỘT Serverless Function duy nhất
// (gói Vercel Hobby giới hạn 12 function mỗi deployment).
// URL không đổi: /api/admin/create-user, /api/admin/list-users, ...
// Mã xử lý từng route nằm ở lib/admin/*.ts (ngoài thư mục api/ nên không bị tính là function).
//
// v12.13: mỗi route được nạp RIÊNG khi có yêu cầu (dynamic import). Trước đây mọi route nạp chung lúc khởi động:
// chỉ cần MỘT thư viện của một route lỗi trên Vercel (ví dụ thư viện lọc HTML của Bài viết) là TOÀN BỘ /api/admin/*
// trả "500" trống, kể cả Key người dùng và Kiểm tra hệ thống. Nay route lỗi chỉ ảnh hưởng chính nó và trả về JSON
// có nội dung lỗi để quản trị viên đọc được.
import { withAdminLog } from "../../lib/notify/adminLog.js";

type Handler = (req: any, res: any) => any;
const ROUTES: Record<string, () => Promise<Handler>> = {
  "change-password": async () => (await import("../../lib/admin/change-password.js")).default,
  "create-user": async () => (await import("../../lib/admin/create-user.js")).default,
  "delete-user": async () => (await import("../../lib/admin/delete-user.js")).default,
  "diagnostics": async () => (await import("../../lib/admin/diagnostics.js")).default,
  "factory-reset": async () => (await import("../../lib/admin/factory-reset.js")).default,
  "list-users": async () => (await import("../../lib/admin/list-users.js")).default,
  "system-keys": async () => (await import("../../lib/admin/system-keys.js")).default,
  "user-keys": async () => (await import("../../lib/admin/user-keys.js")).default,
  "posts": async () => (await import("../../lib/admin/posts.js")).default,
  "upgrade-requests": async () => (await import("../../lib/notify/events.js")).upgradeAdminHandler,
  "notify": async () => (await import("../../lib/notify/events.js")).notifyAdminHandler,
  "page-reports": async () => (await import("../../lib/reports/pageReports.js")).default,
  "stats": async () => (await import("../../lib/stats/translationStats.js")).statsAdminHandler,
  "payments": async () => (await import("../../lib/pay/sepay.js")).paymentsAdminHandler,
};

export default async function handler(req: any, res: any) {
  // Vercel điền req.query.action từ tên file [action]; dự phòng bằng cách đọc từ URL.
  let action: any = req.query?.action;
  if (Array.isArray(action)) action = action[0];
  if (!action) {
    const m = String(req.url || "").split("?")[0].match(/\/api\/admin\/([^/]+)\/?$/);
    action = m ? decodeURIComponent(m[1]) : "";
  }
  const load = Object.prototype.hasOwnProperty.call(ROUTES, action) ? ROUTES[action] : undefined;
  if (!load) return res.status(404).json({ error: "Not found" });
  let route: Handler;
  try {
    route = await load();
    if (typeof route !== "function") throw new Error("route không phải hàm");
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 300);
    console.error(`[admin] Không nạp được mô-đun "${action}":`, msg);
    return res.status(500).json({ error: `Máy chủ không nạp được chức năng "${action}": ${msg}` });
  }
  try {
    // v12.5: mọi thao tác thay đổi thành công đều ghi vào Nhật ký quản trị (adminLogs)
    return await withAdminLog(action, route)(req, res);
  } catch (e: any) {
    const msg = String(e?.message || e).slice(0, 300);
    console.error(`[admin] Lỗi "${action}":`, msg);
    if (!res.headersSent) return res.status(500).json({ error: `Lỗi máy chủ (${action}): ${msg}` });
  }
}
