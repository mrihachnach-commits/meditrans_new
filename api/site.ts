import { createHash } from "node:crypto";
import { getSiteStore, type SiteStore } from "./_siteStore.js";

/**
 * API công khai của trang web (không cần đăng nhập):
 *   GET  /api/site?comments=<slug>          → { comments: [{ id, name, content, reply, createdAt }] } (chỉ bình luận đã duyệt)
 *   POST /api/site { type: 'comment', slug, name, content, website, t }   → bình luận mới ở trạng thái CHỜ DUYỆT
 *   POST /api/site { type: 'contact', name, email, phone?, topic?, message, website, t } → tin nhắn liên hệ
 *
 * Chống spam: ô bẫy `website` phải trống; biểu mẫu phải mở ≥ 3 giây (`t` = thời điểm mở); tối đa 2 liên kết;
 * Lưu ở MySQL trên hosting khi đã cấu hình, nếu chưa thì Firestore (api/_siteStore.ts).
 * giới hạn theo IP (lưu dạng băm, không lưu IP gốc): 5 bình luận và 3 tin liên hệ mỗi giờ. Mọi bình luận chờ duyệt.
 */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const linkCount = (s: string) => (s.match(/https?:\/\/|www\./gi) || []).length;

function clientIp(req: any): string {
  const xf = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return xf || String(req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "unknown");
}

async function rateOk(store: SiteStore, req: any, kind: string, max: number): Promise<boolean> {
  const salt = process.env.RATE_LIMIT_SALT || "medtran";
  const hour = new Date().toISOString().slice(0, 13);
  const id = createHash("sha256").update(`${salt}|${kind}|${clientIp(req)}|${hour}`).digest("hex").slice(0, 40);
  return store.rateHit(id, max);
}

export default async function handler(req: any, res: any) {
  res.setHeader?.("X-Content-Type-Options", "nosniff");
  let store: SiteStore;
  try { store = getSiteStore(); } catch { return res.status(503).json({ error: "Tính năng tạm thời chưa sẵn sàng." }); }

  try {
    if (req.method === "GET") {
      const slug = String(req.query?.comments || "");
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Thiếu bài viết." });
      const list = await store.listComments({ slug, status: "approved", limit: 500 });
      const comments = list
        .map((c) => ({ id: c.id, name: c.name, content: c.content, reply: c.reply || "", createdAt: c.createdAt }))
        .sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
      res.setHeader?.("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
      return res.status(200).json({ comments });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = (req.body && typeof req.body === "object") ? req.body : {};
    // Bẫy máy: ô ẩn phải trống, biểu mẫu mở ít nhất 3 giây và không quá 1 ngày
    const t = Number(b.t || 0);
    if (clean(b.website, 200) || !t || Date.now() - t < 3000 || Date.now() - t > 86_400_000) {
      return res.status(200).json({ success: true, pending: true }); // trả như thành công để máy spam không dò được
    }

    if (b.type === "comment") {
      const slug = clean(b.slug, 80);
      const name = clean(b.name, 60);
      const content = clean(b.content, 2000);
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Bài viết không hợp lệ." });
      if (name.length < 2) return res.status(400).json({ error: "Vui lòng nhập tên (ít nhất 2 ký tự)." });
      if (content.length < 5) return res.status(400).json({ error: "Bình luận quá ngắn." });
      if (linkCount(content) > 2) return res.status(400).json({ error: "Bình luận chứa quá nhiều liên kết." });
      if (!(await rateOk(store, req, "comment", 5))) return res.status(429).json({ error: "Bạn gửi quá nhiều bình luận. Vui lòng thử lại sau." });
      await store.addComment({ slug, name, content });
      return res.status(200).json({ success: true, pending: true });
    }

    if (b.type === "contact") {
      const name = clean(b.name, 80);
      const email = clean(b.email, 254).toLowerCase();
      const phone = clean(b.phone, 30);
      const topic = clean(b.topic, 60);
      const message = clean(b.message, 4000);
      if (name.length < 2) return res.status(400).json({ error: "Vui lòng nhập họ tên." });
      if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Email không hợp lệ." });
      if (phone && !/^[0-9+().\s-]{6,30}$/.test(phone)) return res.status(400).json({ error: "Số điện thoại không hợp lệ." });
      if (message.length < 10) return res.status(400).json({ error: "Nội dung quá ngắn." });
      if (linkCount(message) > 3) return res.status(400).json({ error: "Nội dung chứa quá nhiều liên kết." });
      if (!(await rateOk(store, req, "contact", 3))) return res.status(429).json({ error: "Bạn gửi quá nhiều tin nhắn. Vui lòng thử lại sau." });
      await store.addMessage({ name, email, phone, topic, message });
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: "Yêu cầu không hợp lệ." });
  } catch (e: any) {
    console.error("[api/site]", e?.message || e);
    if (e?.status === 503) return res.status(503).json({ error: e.error });
    return res.status(500).json({ error: "Lỗi hệ thống, vui lòng thử lại sau." });
  }
}
