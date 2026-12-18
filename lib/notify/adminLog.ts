import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb } from "../../api/_utils.js";

/**
 * v12.5: Nhật ký quản trị (adminLogs) — mọi thao tác thay đổi của tài khoản quản trị.
 * Máy chủ ghi các thao tác đi qua /api/admin/* (bọc ở api/admin/[action].ts);
 * ứng dụng ghi các thao tác ghi thẳng Firestore (src/services/adminLog.ts, quy tắc chỉ cho tự ghi tên mình).
 * KHÔNG BAO GIỜ ghi mật khẩu, key, token hay nội dung bài viết: chỉ lấy các trường định danh trong danh sách cho phép.
 */
export const ACTION_LABEL: Record<string, string> = {
  "create-user": "Tạo tài khoản",
  "delete-user": "Xoá tài khoản",
  "change-password": "Đặt mật khẩu mới",
  "factory-reset": "Đặt lại toàn bộ hệ thống",
  "system-keys": "Kho key share",
  "user-keys": "Key của thành viên",
  "posts": "Bài viết / bình luận / tin nhắn",
  "diagnostics": "Kiểm tra hệ thống",
  "upgrade-requests": "Yêu cầu nâng hạng",
  "trial-requests": "Xin thêm trang dịch thử",
  "support-keys": "Kho key cấp",
  "promo-codes": "Mã khuyến mại",
  "payments": "Thanh toán tự động",
  "notify": "Thông báo Telegram",
};

const SAFE_FIELDS = ["op", "action", "type", "decision", "uid", "targetUid", "email", "targetEmail", "id", "slug", "status", "kind", "level", "role", "title", "name", "displayName", "provider", "reason"];
const FORBIDDEN = /pass|key|token|secret|value|content|body|html|markdown/i;

export function summarizeBody(body: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!body || typeof body !== "object") return out;
  for (const f of SAFE_FIELDS) {
    if (FORBIDDEN.test(f)) continue;
    const v = body[f];
    if (v === undefined || v === null || typeof v === "object") continue;
    out[f] = String(v).slice(0, f === "reason" || f === "title" ? 160 : 120);
  }
  return out;
}

export async function writeAdminLog(entry: {
  actorUid: string; actorEmail: string; action: string; summary: string;
  targetUid?: string; targetEmail?: string; meta?: Record<string, string>; source?: "server" | "app";
}) {
  try {
    const db = requireAdminDb();
    await db.collection("adminLogs").add({
      actorUid: entry.actorUid, actorEmail: entry.actorEmail.toLowerCase(),
      action: entry.action.slice(0, 60), summary: entry.summary.slice(0, 400),
      ...(entry.targetUid ? { targetUid: entry.targetUid.slice(0, 128) } : {}),
      ...(entry.targetEmail ? { targetEmail: entry.targetEmail.toLowerCase().slice(0, 254) } : {}),
      ...(entry.meta && Object.keys(entry.meta).length ? { meta: entry.meta } : {}),
      source: entry.source || "server",
      at: FieldValue.serverTimestamp(),
    });
  } catch (e: any) {
    console.warn("[adminLog]", e?.message || e);
  }
}

/** Bọc một route /api/admin/*: thao tác thay đổi (không phải GET) thành công thì ghi nhật ký. */
export function withAdminLog(action: string, handler: (req: any, res: any) => any) {
  return async (req: any, res: any) => {
    if (req.method === "GET" || req.method === "OPTIONS" || req.method === "HEAD") return handler(req, res);
    let code = 200;
    const origStatus = res.status?.bind(res);
    if (origStatus) res.status = (c: number) => { code = c; return origStatus(c); };
    const out = await handler(req, res);
    if (code >= 200 && code < 300) {
      try {
        const decoded: any = await verifyUserToken(req);
        const meta = summarizeBody(req.body);
        const q = req.query || {};
        ["op", "action", "id", "uid", "slug"].forEach(k => { if (q[k] && !meta[k] && typeof q[k] === "string") meta[k] = String(q[k]).slice(0, 120); });
        const label = ACTION_LABEL[action] || action;
        const custom = typeof req.auditSummary === "string" ? req.auditSummary : "";
        const detail = Object.entries(meta).filter(([k]) => !["uid", "targetUid"].includes(k)).map(([k, v]) => `${k}: ${v}`).join(" · ");
        await writeAdminLog({
          actorUid: String(decoded?.uid || ""), actorEmail: String(decoded?.email || ""), action,
          summary: custom || `${label}${detail ? ` — ${detail}` : ""}`,
          targetUid: req.auditTargetUid || meta.uid || meta.targetUid, targetEmail: req.auditTargetEmail || meta.email || meta.targetEmail, meta,
        });
      } catch { /* không có token hợp lệ → không ghi */ }
    }
    return out;
  };
}
