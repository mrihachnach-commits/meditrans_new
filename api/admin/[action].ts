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

/**
 * v12.20: quyền nhóm quản trị cần cho từng chức năng (kiểm tra TRƯỚC khi chạy route).
 * null = route tự kiểm tra (chỉ quản trị viên chính, hoặc người dùng thường gọi được).
 */
function permFor(action: string, req: any): string | string[] | null {
  const m = String(req.method || "GET").toUpperCase();
  const a = String(req.body?.action || "");
  switch (action) {
    case "list-users": case "create-user": case "delete-user": case "change-password": return "users";
    case "user-keys": return "userkeys";
    case "stats": return "stats";
    case "doc-activity": return "docs";
    case "upgrade-requests": return "upgrade";
    case "page-reports": return "reports";
    case "diagnostics": return "system";
    case "system-keys": return "syskeys";
    case "posts": return m === "GET" ? ["site", "seo"] : a === "saveSeo" ? "seo" : "site";
    case "revenue": return "revenue";
    case "trial-requests": return ["users", "upgrade"]; // v13: xin thêm trang dịch thử
    case "support-keys": return "syskeys"; // v13: kho key hỗ trợ (gói Hỗ trợ lấy key)
    case "promo-codes": return "settings"; // v16: mã khuyến mại
    case "announcements": return "settings"; // v16.1: thông báo gửi riêng
    default: return null;
  }
}

/**
 * v12.23: thao tác XOÁ cần thêm quyền "delete" (ngoài quyền của chức năng).
 * Nhóm không có quyền này (vd. "Quản trị chung") chỉ thêm và sửa. Quản trị viên chính và Level 5 Toàn quyền luôn xoá được.
 */
function isDeleteOp(action: string, req: any): boolean {
  if (String(req.method || "GET").toUpperCase() !== "POST") return false;
  const b = req.body || {};
  const a = String(b.action || ""), op = String(b.op || "");
  switch (action) {
    case "delete-user": return true;
    case "user-keys": return a === "delete";
    case "system-keys": return a === "delete" || (a === "bulk" && op === "delete");
    case "support-keys": return a === "delete" || a === "revoke"; // v13: thu hồi key đã cấp dùng quyền Xoá
    case "promo-codes": return a === "delete";
    case "announcements": return a === "delete";
    case "posts": return a === "deleteComment" || a === "deleteMessage";
    case "page-reports": return op === "delete";
    case "diagnostics": return a === "purgeOrphan" || a === "purgeLogs";
    default: return false;
  }
}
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
  "doc-activity": async () => (await import("../../lib/docs/docActivity.js")).default,
  "admin-roles": async () => (await import("../../lib/admin/admin-roles.js")).default,
  "payments": async () => (await import("../../lib/pay/bankAdmin.js")).default,
  "revenue": async () => (await import("../../lib/stats/revenue.js")).default,
  "overview": async () => (await import("../../lib/stats/overview.js")).default, // v19.3: Tổng quan kinh doanh (tự kiểm tra quyền)
  "support-keys": async () => (await import("../../lib/supportKeys/supportKeys.js")).default,
  "trial-requests": async () => (await import("../../lib/trial/trialRequests.js")).default,
  "promo-codes": async () => (await import("../../lib/promo/promoCodes.js")).default,
  "announcements": async () => (await import("../../lib/announce/targeted.js")).default,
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
  const need = permFor(action, req);
  if (need) {
    try {
      const { requirePerm, assertPerm } = await import("../../lib/admin/perms.js");
      const staff = await requirePerm(req, need);
      if (isDeleteOp(action, req)) assertPerm(staff, "delete");
      (req as any).staff = staff;
    } catch (e: any) {
      const status = Number(e?.status) || 500;
      return res.status(status).json({ error: e?.error || String(e?.message || e).slice(0, 300) });
    }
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
