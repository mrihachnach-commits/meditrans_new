/**
 * v12.0.5: cầu nối cùng tên miền tới API lưu bản dịch (PHP + MySQL trên hosting).
 *
 * Một số hosting / tường lửa (lớp chống bot) chặn mọi yêu cầu mà trình duyệt gửi từ trang web khác tới api.medtran.top
 * (gõ địa chỉ trực tiếp thì vẫn vào được) → ứng dụng báo "Không kết nối được máy chủ lưu bản dịch".
 * Trình duyệt gửi tới /api/store (cùng tên miền, không vướng CORS); máy chủ chuyển nguyên yêu cầu sang API PHP
 * kèm mã đăng nhập Firebase của người dùng. API PHP vẫn tự kiểm tra mã đăng nhập và quyền như khi gọi trực tiếp.
 * Không chuyển tiếp khoá bí mật máy chủ; các thao tác "site.*", "purge*" (cần khoá bí mật) bị từ chối tại đây.
 */
import { fetchRetry, errCode } from "./_retryFetch.js";

const MAX_BODY = 4_000_000; // giới hạn nội dung của Vercel ~4,5 MB

export default async function handler(req: any, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) return res.status(503).json({ error: "Máy chủ chưa cấu hình TRANSLATION_API_URL." });

  const body = req.body && typeof req.body === "object" ? req.body
    : (() => { try { return JSON.parse(String(req.body || "{}")); } catch { return null; } })();
  if (!body || typeof body !== "object") return res.status(400).json({ error: "Nội dung không hợp lệ." });
  const action = String(body.action || "");
  if (!action || action.startsWith("site.") || action === "purgeUser" || action === "purgeAll") {
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  }
  const payload = JSON.stringify(body);
  if (payload.length > MAX_BODY) return res.status(413).json({ error: "Nội dung gửi lên quá lớn." });

  const auth = String(req.headers?.authorization || "");
  if (!/^Bearer\s+\S+$/i.test(auth) && !body._auth) return res.status(401).json({ error: "Chưa đăng nhập." });
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = auth;
  const ac = req.headers?.["x-firebase-appcheck"];
  if (typeof ac === "string" && ac.length <= 4096) headers["X-Firebase-AppCheck"] = ac;

  try {
    const readOnly = /^(load|slots|usageGet|docsList|foldersAll|sharedList|docGet|docFindByDrive|settingGet|health)$/.test(action);
    const r = await fetchRetry(url, { method: "POST", headers, body: payload, redirect: "error", timeoutMs: 55_000 }, { safe: readOnly, label: `api/store ${action}` });
    const text = await r.text();
    res.status(r.status);
    res.setHeader?.("Content-Type", r.headers.get("content-type") || "application/json; charset=utf-8");
    return res.send(text);
  } catch (e: any) {
    console.error(`[api/store] Không gọi được API PHP (${action}): ${e?.message || e}${errCode(e) ? ` (${errCode(e)})` : ""}`);
    return res.status(502).json({ error: "Máy chủ MedTran không kết nối được hosting lưu bản dịch." });
  }
}
