import { FieldValue } from "firebase-admin/firestore";
import { CustomRequest } from "../firebaseAdmin.js";
import { checkStaff, requireAdminDb, sendApiError } from "../../api/_utils.js";

/**
 * Quản lý bài viết (trang /bai-viet/) — Quản trị viên (Level 5) và Quản trị phụ (Level 4).
 *
 * Bài lưu ở Firestore `sitePosts/{slug}`; trang bài viết là HTML TĨNH dựng lúc build (scripts/build-site.mjs đọc
 * cả content/bai-viet/*.md lẫn Firestore, Firestore ghi đè theo slug). Sau khi sửa, bấm "Cập nhật lên web" để
 * gọi Vercel Deploy Hook (biến môi trường VERCEL_DEPLOY_HOOK_URL) → Vercel build lại → trang mới lên web sau 1–2 phút.
 *
 * GET                                   → { posts, state: { lastChangeAt, lastPublishAt }, canPublish }
 * POST { action: 'save', post, originalSlug? }   lưu (tạo mới / sửa / đổi slug)
 * POST { action: 'delete', slug }                 (chỉ Level 5) ẩn bài — kể cả bài có sẵn trong mã nguồn
 * POST { action: 'restore', slug }                (chỉ Level 5) bỏ ẩn
 * POST { action: 'publish' }                      gọi Deploy Hook
 * POST { action: 'saveAuthors', list }             danh sách tác giả / người thẩm định (siteMeta/authors)
 * GET  ?comments=1                                 → { comments } (200 bình luận mới nhất, mọi trạng thái)
 * POST { action: 'approveComment', id, reply? }    duyệt (kèm trả lời tuỳ chọn) — bình luận hiện ngay trên web
 * POST { action: 'hideComment' | 'deleteComment', id }
 */
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Trang tĩnh sửa được trong Trang quản trị (nội dung gốc ở content/trang/<id>.md) */
export const EDITABLE_PAGES = ["nang-cap", "lien-he"];
const DOC_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BODY = 200_000;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const iso = (v: any) => (v?.toDate ? v.toDate().toISOString() : typeof v === "string" ? v : null);

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const { level, user } = await checkStaff(req);
    const db = requireAdminDb();
    const col = db.collection("sitePosts");
    const stateRef = db.collection("siteMeta").doc("posts");
    const hook = String(process.env.VERCEL_DEPLOY_HOOK_URL || "").trim();
    const canPublish = /^https:\/\/api\.vercel\.com\/v1\/integrations\/deploy\//.test(hook);

    if (req.method === "GET" && String(req.query?.messages || "") === "1") {
      const snap = await db.collection("contactMessages").orderBy("createdAt", "desc").limit(200).get();
      const messages = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, name: x.name, email: x.email, phone: x.phone || "", topic: x.topic || "", message: x.message, read: x.read === true, createdAt: iso(x.createdAt) };
      });
      return res.status(200).json({ messages });
    }

    if (req.method === "GET" && String(req.query?.comments || "") === "1") {
      const snap = await db.collection("postComments").orderBy("createdAt", "desc").limit(200).get();
      const comments = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, slug: x.slug, name: x.name, content: x.content, status: x.status, reply: x.reply || "", createdAt: iso(x.createdAt) };
      });
      return res.status(200).json({ comments });
    }

    if (req.method === "GET") {
      const [snap, st, au, pg] = await Promise.all([col.get(), stateRef.get(), db.collection("siteMeta").doc("authors").get(), db.collection("sitePages").get()]);
      const pages = pg.docs.filter((d: any) => EDITABLE_PAGES.includes(d.id)).map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, title: x.title || "", description: x.description || "", body: x.body || "", updatedAt: iso(x.updatedAt), updatedByEmail: x.updatedByEmail || "" };
      });
      const posts = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return {
          slug: d.id, title: x.title || "", description: x.description || "", date: x.date || "", updated: x.updated || "",
          draft: x.draft === true, deleted: x.deleted === true, body: x.body || "", author: x.author || "", reviewer: x.reviewer || "",
          updatedAt: iso(x.updatedAt), updatedByEmail: x.updatedByEmail || "",
        };
      });
      const s = st.exists ? st.data() : {};
      const authors = au.exists && Array.isArray(au.data()?.list) ? au.data()!.list : [];
      return res.status(200).json({ posts, authors, pages, state: { lastChangeAt: iso(s?.lastChangeAt), lastPublishAt: iso(s?.lastPublishAt) }, canPublish });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const action = String(body.action || "");
    const who = { updatedBy: String((user as any)?.uid || ""), updatedByEmail: String((user as any)?.email || "") };
    const touch = () => stateRef.set({ lastChangeAt: FieldValue.serverTimestamp() }, { merge: true });

    if (action === "save") {
      const p = body.post || {};
      const slug = str(p.slug, 80).toLowerCase();
      const title = str(p.title, 140);
      const description = str(p.description, 320);
      const date = str(p.date, 10) || vnToday();
      const md = typeof p.body === "string" ? p.body.replace(/\r\n/g, "\n") : "";
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Đường dẫn (slug) chỉ gồm chữ thường không dấu, số và dấu gạch ngang, ví dụ: thuat-ngu-tuyen-giap." });
      if (title.length < 5) return res.status(400).json({ error: "Tiêu đề quá ngắn." });
      if (description.length < 20) return res.status(400).json({ error: "Mô tả quá ngắn (nên 120–160 ký tự)." });
      if (!DATE_RE.test(date)) return res.status(400).json({ error: "Ngày đăng phải dạng YYYY-MM-DD." });
      if (md.trim().length < 50) return res.status(400).json({ error: "Nội dung bài quá ngắn." });
      if (md.length > MAX_BODY) return res.status(400).json({ error: "Nội dung bài quá dài (tối đa 200.000 ký tự)." });

      const originalSlug = str(body.originalSlug, 80).toLowerCase();
      if (originalSlug && originalSlug !== slug) {
        const clash = await col.doc(slug).get();
        if (clash.exists && clash.data()?.deleted !== true) return res.status(409).json({ error: "Đã có bài khác dùng đường dẫn này." });
        // Đổi đường dẫn: ẩn đường dẫn cũ (kể cả bài có sẵn trong mã nguồn) để không còn trang trùng nội dung
        await col.doc(originalSlug).set({ deleted: true, updatedAt: FieldValue.serverTimestamp(), ...who }, { merge: true });
      }
      const author = ID_RE.test(String(p.author || "")) ? String(p.author) : "medtran";
      const reviewer = ID_RE.test(String(p.reviewer || "")) ? String(p.reviewer) : "";
      await col.doc(slug).set({
        title, description, date, updated: vnToday(), draft: p.draft === true, deleted: false, body: md, author, reviewer,
        updatedAt: FieldValue.serverTimestamp(), ...who,
      });
      await touch();
      return res.status(200).json({ success: true, slug });
    }

    if (action === "delete" || action === "restore") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được ẩn/khôi phục bài viết." });
      const slug = str(body.slug, 80).toLowerCase();
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Thiếu đường dẫn bài." });
      await col.doc(slug).set({ deleted: action === "delete", updatedAt: FieldValue.serverTimestamp(), ...who }, { merge: true });
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "savePage") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được sửa trang Nâng cấp / Liên hệ." });
      const id = String(body.id || "");
      if (!EDITABLE_PAGES.includes(id)) return res.status(400).json({ error: "Trang không hợp lệ." });
      const title = str(body.title, 140);
      const description = str(body.description, 320);
      const md = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n") : "";
      if (title.length < 3 || description.length < 20 || md.trim().length < 20) return res.status(400).json({ error: "Cần đủ tiêu đề, mô tả (≥ 20 ký tự) và nội dung." });
      if (md.length > MAX_BODY) return res.status(400).json({ error: "Nội dung quá dài." });
      await db.collection("sitePages").doc(id).set({ title, description, body: md, updatedAt: FieldValue.serverTimestamp(), ...who });
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "readMessage" || action === "deleteMessage") {
      const id = String(body.id || "");
      if (!DOC_RE.test(id)) return res.status(400).json({ error: "Thiếu mã tin nhắn." });
      const ref = db.collection("contactMessages").doc(id);
      if (action === "deleteMessage") await ref.delete(); else await ref.update({ read: true });
      return res.status(200).json({ success: true });
    }

    if (action === "saveAuthors") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được sửa danh sách tác giả." });
      const list = Array.isArray(body.list) ? body.list.slice(0, 50) : [];
      const clean: any[] = [];
      const seen = new Set<string>();
      for (const a of list) {
        const id = str(a?.id, 60).toLowerCase();
        const name = str(a?.name, 80);
        if (!ID_RE.test(id) || !name || seen.has(id)) continue;
        seen.add(id);
        const url = str(a?.url, 300);
        clean.push({
          id, name, jobTitle: str(a?.jobTitle, 120), bio: str(a?.bio, 1200),
          type: a?.type === "Organization" ? "Organization" : "Person",
          url: /^https:\/\/[^\s]+$/.test(url) ? url : "",
        });
      }
      await db.collection("siteMeta").doc("authors").set({ list: clean, updatedAt: FieldValue.serverTimestamp(), ...who });
      await touch();
      return res.status(200).json({ success: true, list: clean });
    }

    if (action === "approveComment" || action === "hideComment" || action === "deleteComment") {
      const id = String(body.id || "");
      if (!DOC_RE.test(id)) return res.status(400).json({ error: "Thiếu mã bình luận." });
      const ref = db.collection("postComments").doc(id);
      if (action === "deleteComment") {
        if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được xoá bình luận." });
        await ref.delete();
      } else {
        const patch: any = { status: action === "approveComment" ? "approved" : "hidden", moderatedAt: FieldValue.serverTimestamp(), moderatedBy: who.updatedByEmail };
        if (action === "approveComment" && typeof body.reply === "string") patch.reply = str(body.reply, 2000);
        await ref.update(patch);
      }
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "publish") {
      if (!canPublish) {
        return res.status(400).json({ error: "Chưa cấu hình Deploy Hook. Vào Vercel → Settings → Git → Deploy Hooks tạo hook, rồi đặt biến môi trường VERCEL_DEPLOY_HOOK_URL." });
      }
      const r = await fetch(hook, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!r || !r.ok) return res.status(502).json({ error: "Không gọi được Vercel Deploy Hook. Thử lại sau ít phút." });
      await stateRef.set({ lastPublishAt: FieldValue.serverTimestamp() }, { merge: true });
      await db.collection("adminLogs").add({ action: "posts-publish", ...who, at: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
