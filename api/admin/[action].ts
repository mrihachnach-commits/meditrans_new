// Gộp toàn bộ route /api/admin/* vào MỘT Serverless Function duy nhất
// (gói Vercel Hobby giới hạn 12 function mỗi deployment).
// URL không đổi: /api/admin/create-user, /api/admin/list-users, ...
// Mã xử lý từng route nằm ở lib/admin/*.ts (ngoài thư mục api/ nên không bị tính là function).
import changePasswordHandler from "../../lib/admin/change-password.js";
import createUserHandler from "../../lib/admin/create-user.js";
import deleteUserHandler from "../../lib/admin/delete-user.js";
import diagnosticsHandler from "../../lib/admin/diagnostics.js";
import factoryResetHandler from "../../lib/admin/factory-reset.js";
import listUsersHandler from "../../lib/admin/list-users.js";
import systemKeysHandler from "../../lib/admin/system-keys.js";
import userKeysHandler from "../../lib/admin/user-keys.js";
import postsHandler from "../../lib/admin/posts.js";
import { upgradeAdminHandler, notifyAdminHandler } from "../../lib/notify/events.js";
import { paymentsAdminHandler } from "../../lib/pay/sepay.js";
import { withAdminLog } from "../../lib/notify/adminLog.js";

const ROUTES: Record<string, (req: any, res: any) => any> = {
  "change-password": changePasswordHandler,
  "create-user": createUserHandler,
  "delete-user": deleteUserHandler,
  "diagnostics": diagnosticsHandler,
  "factory-reset": factoryResetHandler,
  "list-users": listUsersHandler,
  "system-keys": systemKeysHandler,
  "user-keys": userKeysHandler,
  "posts": postsHandler,
  "upgrade-requests": upgradeAdminHandler,
  "notify": notifyAdminHandler,
  "payments": paymentsAdminHandler,
};

export default async function handler(req: any, res: any) {
  // Vercel điền req.query.action từ tên file [action]; dự phòng bằng cách đọc từ URL.
  let action: any = req.query?.action;
  if (Array.isArray(action)) action = action[0];
  if (!action) {
    const m = String(req.url || "").split("?")[0].match(/\/api\/admin\/([^/]+)\/?$/);
    action = m ? decodeURIComponent(m[1]) : "";
  }
  const route = Object.prototype.hasOwnProperty.call(ROUTES, action) ? ROUTES[action] : undefined;
  if (!route) return res.status(404).json({ error: "Not found" });
  // v12.5: mọi thao tác thay đổi thành công đều ghi vào Nhật ký quản trị (adminLogs)
  return withAdminLog(action, route)(req, res);
}
