import { normalizeBody, textLength } from "../content/rich.js";
import { FieldValue } from "firebase-admin/firestore";
import { CustomRequest } from "../firebaseAdmin.js";
import { checkStaff, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { getSiteStore, importToMysql, readFirestoreSiteData } from "../../api/_siteStore.js";
import { spawn } from "child_process";
import fsNode from "fs";
import pathNode from "path";
import { appRoot } from "../loadEnv.js";

/** v11.20: chạy scripts/build-site.mjs ghi thẳng vào dist/ (bài viết, trang, sơ đồ trang) — tối đa 2 phút */
let rebuilding: Promise<{ ok: boolean; log: string }> | null = null;
function rebuildSiteLocally(): Promise<{ ok: boolean; log: string }> {
  if (rebuilding) return rebuilding;
  const root = appRoot();
  const script = pathNode.join(root, "scripts", "build-site.mjs");
  if (!fsNode.existsSync(script)) return Promise.resolve({ ok: false, log: "Thiếu scripts/build-site.mjs trong thư mục ứng dụng." });
  rebuilding = new Promise((resolve) => {
    let log = "";
    const child = spawn(process.execPath, [script], {
      cwd: root,
      env: { ...process.env, SITE_PUB: pathNode.join(root, "dist"), SITE_INDEX: pathNode.join(root, "dist", "index.html"), NO_SNAPSHOT_FALLBACK: "1" },
    });
    const add = (d: any) => { log = (log + String(d)).slice(-8000); };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => { child.kill(); }, 120_000);
    child.on("close", (code) => { clearTimeout(timer); rebuilding = null; resolve({ ok: code === 0, log }); });
    child.on("error", (e) => { clearTimeout(timer); rebuilding = null; resolve({ ok: false, log: String(e?.message || e) }); });
  });
  return rebuilding;
}

/**
 * Quản lý bài viết (trang /bai-viet/) — Quản trị viên (Level 5) và Quản trị phụ (Level 4).
 *
 * v11.14: bài, trang, tác giả, bình luận, tin liên hệ lưu ở MySQL trên hosting khi đã cấu hình (api/_siteStore.ts), nếu chưa thì Firestore `sitePosts/{slug}`…; trang bài viết là HTML TĨNH dựng lúc build (scripts/build-site.mjs đọc
 * cả content/bai-viet/*.md lẫn Firestore, Firestore ghi đè theo slug). Sau khi sửa, bấm "Cập nhật lên web" để
 * gọi Vercel Deploy Hook (biến môi trường VERCEL_DEPLOY_HOOK_URL) → Vercel build lại → trang mới lên web sau 1–2 phút.
 *
 * GET                                   → { posts, state: { lastChangeAt, lastPublishAt }, canPublish }
 * POST { action: 'save', post, originalSlug? }   lưu (tạo mới / sửa / đổi slug)
 * POST { action: 'delete', slug }                 (chỉ Level 5) ẩn bài — kể cả bài có sẵn trong mã nguồn
 * POST { action: 'restore', slug }                (chỉ Level 5) bỏ ẩn
 * POST { action: 'publish' }                      gọi Deploy Hook
 * POST { action: 'saveSeo', seo }                   cài đặt SEO chung (siteMeta/seo) — Level 5
 * POST { action: 'saveAuthors', list }             danh sách tác giả / người thẩm định (siteMeta/authors)
 * POST { action: 'migrateSite' }                  (chỉ Level 5) chép dữ liệu trang web cũ từ Firebase sang MySQL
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
const nowIso = () => new Date().toISOString();

/** v12.11: cài đặt SEO chung (siteMeta/seo) — chỉ giữ trường hợp lệ */
function cleanSeo(x: any) {
  const s = (v: any, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
  const token = (v: any) => s(v, 120).replace(/[^A-Za-z0-9_\-=.]/g, "");
  const sameAs = (Array.isArray(x?.sameAs) ? x.sameAs : String(x?.sameAs || "").split(/\s+/))
    .map((u: any) => s(u, 300)).filter((u: string) => /^https:\/\/[^\s"<>]+$/.test(u)).slice(0, 10);
  return {
    titleSuffix: x?.titleSuffix === undefined ? " | MedTran" : s(x.titleSuffix, 30).replace(/^(?=[^\s])/, " "),
    homeTitle: s(x?.homeTitle, 90), homeDescription: s(x?.homeDescription, 200),
    google: token(x?.google), bing: token(x?.bing), sameAs,
    updatedAt: x?.updatedAt ? String(x.updatedAt) : undefined, updatedByEmail: x?.updatedByEmail ? String(x.updatedByEmail) : undefined,
  };
}

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const { level, user } = await checkStaff(req);
    const store = getSiteStore();
    const hook = String(process.env.VERCEL_DEPLOY_HOOK_URL || "").trim();
    // v11.20: tự host (cPanel) — không cần Vercel: dựng lại trang tĩnh ngay trên máy chủ
    const selfHosted = process.env.SELF_HOSTED === "1";
    const canPublish = selfHosted || /^https:\/\/api\.vercel\.com\/v1\/integrations\/deploy\//.test(hook);

    if (req.method === "GET" && String(req.query?.messages || "") === "1") {
      return res.status(200).json({ messages: await store.listMessages(200) });
    }

    if (req.method === "GET" && String(req.query?.comments || "") === "1") {
      return res.status(200).json({ comments: await store.listComments({ limit: 200 }) });
    }

    if (req.method === "GET") {
      const all = await store.exportAll(false);
      const pages = all.pages.filter((x: any) => EDITABLE_PAGES.includes(x.id)).map((x: any) => {
        return { id: x.id, title: x.title || "", description: x.description || "", body: x.body || "", updatedAt: iso(x.updatedAt), updatedByEmail: x.updatedByEmail || "" };
      });
      const posts = all.posts.map((x: any) => {
        return {
          slug: x.id, title: x.title || "", description: x.description || "", date: x.date || "", updated: x.updated || "",
          draft: x.draft === true, deleted: x.deleted === true, body: x.body || "", author: x.author || "", reviewer: x.reviewer || "",
          seoTitle: x.seoTitle || "", keyword: x.keyword || "", noindex: x.noindex === true,
          updatedAt: iso(x.updatedAt), updatedByEmail: x.updatedByEmail || "",
        };
      });
      const s = all.meta.posts || {};
      const authors = Array.isArray(all.meta.authors?.list) ? all.meta.authors.list : [];
      return res.status(200).json({ posts, authors, pages, seo: cleanSeo(all.meta.seo || {}), state: { lastChangeAt: iso(s.lastChangeAt), lastPublishAt: iso(s.lastPublishAt) }, canPublish, store: store.kind });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const action = String(body.action || "");
    const who = { updatedBy: String((user as any)?.uid || ""), updatedByEmail: String((user as any)?.email || "") };
    const touch = () => store.setDoc("meta", "posts", { lastChangeAt: nowIso() }, true);

    if (action === "save") {
      const p = body.post || {};
      const slug = str(p.slug, 80).toLowerCase();
      const title = str(p.title, 140);
      const description = str(p.description, 320);
      const date = str(p.date, 10) || vnToday();
      const md = await normalizeBody(typeof p.body === "string" ? p.body.replace(/\r\n/g, "\n") : "");
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Đường dẫn (slug) chỉ gồm chữ thường không dấu, số và dấu gạch ngang, ví dụ: thuat-ngu-tuyen-giap." });
      if (title.length < 5) return res.status(400).json({ error: "Tiêu đề quá ngắn." });
      if (description.length < 20) return res.status(400).json({ error: "Mô tả quá ngắn (nên 120–160 ký tự)." });
      if (!DATE_RE.test(date)) return res.status(400).json({ error: "Ngày đăng phải dạng YYYY-MM-DD." });
      if (textLength(md) < 50) return res.status(400).json({ error: "Nội dung bài quá ngắn." });
      if (md.length > MAX_BODY) return res.status(400).json({ error: "Nội dung bài quá dài (tối đa 200.000 ký tự)." });

      const originalSlug = str(body.originalSlug, 80).toLowerCase();
      if (originalSlug && originalSlug !== slug) {
        const clash = await store.getDoc("posts", slug);
        if (clash && clash.deleted !== true) return res.status(409).json({ error: "Đã có bài khác dùng đường dẫn này." });
        // Đổi đường dẫn: ẩn đường dẫn cũ (kể cả bài có sẵn trong mã nguồn) để không còn trang trùng nội dung
        await store.setDoc("posts", originalSlug, { deleted: true, updatedAt: nowIso(), ...who }, true);
      }
      const author = ID_RE.test(String(p.author || "")) ? String(p.author) : "medtran";
      const reviewer = ID_RE.test(String(p.reviewer || "")) ? String(p.reviewer) : "";
      await store.setDoc("posts", slug, {
        title, description, date, updated: vnToday(), draft: p.draft === true, deleted: false, body: md, author, reviewer,
        seoTitle: str(p.seoTitle, 70), keyword: str(p.keyword, 80), noindex: p.noindex === true,
        updatedAt: nowIso(), ...who,
      });
      await touch();
      return res.status(200).json({ success: true, slug });
    }

    if (action === "delete" || action === "restore") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được ẩn/khôi phục bài viết." });
      const slug = str(body.slug, 80).toLowerCase();
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "Thiếu đường dẫn bài." });
      await store.setDoc("posts", slug, { deleted: action === "delete", updatedAt: nowIso(), ...who }, true);
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "savePage") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được sửa trang Nâng cấp / Liên hệ." });
      const id = String(body.id || "");
      if (!EDITABLE_PAGES.includes(id)) return res.status(400).json({ error: "Trang không hợp lệ." });
      const title = str(body.title, 140);
      const description = str(body.description, 320);
      const md = await normalizeBody(typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n") : "");
      if (title.length < 3 || description.length < 20 || textLength(md) < 20) return res.status(400).json({ error: "Cần đủ tiêu đề, mô tả (≥ 20 ký tự) và nội dung." });
      if (md.length > MAX_BODY) return res.status(400).json({ error: "Nội dung quá dài." });
      await store.setDoc("pages", id, { title, description, body: md, updatedAt: nowIso(), ...who });
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "readMessage" || action === "deleteMessage") {
      const id = String(body.id || "");
      if (!DOC_RE.test(id)) return res.status(400).json({ error: "Thiếu mã tin nhắn." });
      const ok = action === "deleteMessage" ? await store.deleteMessage(id) : await store.markMessageRead(id);
      if (!ok) return res.status(404).json({ error: "Tin nhắn không còn." });
      return res.status(200).json({ success: true });
    }

    if (action === "saveSeo") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được sửa cài đặt SEO." });
      const seo = cleanSeo(body.seo || {});
      await store.setDoc("meta", "seo", { ...seo, updatedAt: nowIso(), ...who });
      await touch();
      return res.status(200).json({ success: true, seo });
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
      await store.setDoc("meta", "authors", { list: clean, updatedAt: nowIso(), ...who });
      await touch();
      return res.status(200).json({ success: true, list: clean });
    }

    if (action === "approveComment" || action === "hideComment" || action === "deleteComment") {
      const id = String(body.id || "");
      if (!DOC_RE.test(id)) return res.status(400).json({ error: "Thiếu mã bình luận." });
      if (action === "deleteComment") {
        if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được xoá bình luận." });
        await store.deleteComment(id);
      } else {
        const patch: any = { status: action === "approveComment" ? "approved" : "hidden", moderatedBy: who.updatedByEmail };
        if (action === "approveComment" && typeof body.reply === "string") patch.reply = str(body.reply, 2000);
        if (!(await store.updateComment(id, patch))) return res.status(404).json({ error: "Bình luận không còn." });
      }
      await touch();
      return res.status(200).json({ success: true });
    }

    if (action === "migrateSite") {
      if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được chép dữ liệu." });
      if (store.kind !== "mysql") return res.status(400).json({ error: "Chưa cấu hình máy chủ MySQL (xem HUONG-DAN-MYSQL.md)." });
      const data = await readFirestoreSiteData();
      const added = await importToMysql(data);
      await requireAdminDb().collection("adminLogs").add({ action: "site-migrate-mysql", added, ...who, at: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true, found: { docs: data.docs.length, comments: data.comments.length, messages: data.messages.length }, added });
    }

    if (action === "publish" && selfHosted) {
      const r = await rebuildSiteLocally();
      if (!r.ok) return res.status(500).json({ error: "Dựng lại trang web lỗi: " + r.log.slice(-400) });
      await store.setDoc("meta", "posts", { lastPublishAt: nowIso() }, true);
      await requireAdminDb().collection("adminLogs").add({ action: "posts-publish", mode: "self-hosted", ...who, at: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true, instant: true });
    }

    if (action === "publish") {
      if (!canPublish) {
        return res.status(400).json({ error: "Chưa cấu hình Deploy Hook. Vào Vercel → Settings → Git → Deploy Hooks tạo hook, rồi đặt biến môi trường VERCEL_DEPLOY_HOOK_URL." });
      }
      const r = await fetch(hook, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!r || !r.ok) return res.status(502).json({ error: "Không gọi được Vercel Deploy Hook. Thử lại sau ít phút." });
      await store.setDoc("meta", "posts", { lastPublishAt: nowIso() }, true);
      await requireAdminDb().collection("adminLogs").add({ action: "posts-publish", ...who, at: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
