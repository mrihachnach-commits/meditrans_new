#!/usr/bin/env node
/**
 * Dựng phần trang tĩnh phục vụ SEO (chạy trước `vite build` và khi `npm run dev`).
 *
 * Nguồn nội dung (Firestore ghi đè tệp khi máy build có Service Account):
 *   content/bai-viet/*.md        bài viết            ↔ Firestore sitePosts/{slug}       (sửa trong Trang quản trị → Bài viết)
 *   content/trang/*.md           trang Nâng cấp, Liên hệ ↔ Firestore sitePages/{id}
 *   content/tac-gia.json         tác giả             ↔ Firestore siteMeta/authors.list
 *   Firestore postComments       bình luận đã duyệt (in sẵn vào trang; site.js tải bình luận mới)
 *
 * Kết quả (ghi vào public/, Vite chép nguyên vào dist/):
 *   /bai-viet/, /bai-viet/<slug>/, /bai-viet/rss.xml, /tac-gia/<id>/, /nang-cap/, /lien-he/,
 *   /so-do-trang.html, /sitemap.xml; và 3 bài mới nhất chèn vào index.html (<!--LATEST:start--> … <!--LATEST:end-->).
 *
 * Khối đầu tệp bài viết:
 *   ---
 *   title: Tiêu đề (≤ 60 ký tự)
 *   description: Mô tả 120–160 ký tự
 *   date: 2026-12-12
 *   updated: 2026-12-12      (tuỳ chọn)
 *   author: medtran          (tuỳ chọn — mã tác giả trong tac-gia.json / Trang quản trị)
 *   reviewer: bs-hiep        (tuỳ chọn — người thẩm định chuyên môn)
 *   draft: true              (tuỳ chọn)
 *   ---
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import { toSanitizeHtmlOptions } from "@hnanh90/smooth-editor/policy";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://www.medtran.top";
const CONTENT = path.join(ROOT, "content");
const SRC = path.join(CONTENT, "bai-viet");
// v11.20: tự host — dựng lại thẳng vào thư mục web đang chạy (SITE_PUB=dist, SITE_INDEX=dist/index.html)
const PUB = process.env.SITE_PUB ? path.resolve(process.env.SITE_PUB) : path.join(ROOT, "public");
// v12.1.1: thêm ?v=<mã băm> vào site.css / site.js — trình duyệt và Vercel giữ bản cũ tới 7 ngày, đổi CSS phải có địa chỉ mới
const assetVer = (f) => { try { return crypto.createHash("sha1").update(fs.readFileSync(path.join(PUB, f))).digest("hex").slice(0, 10); } catch { return "0"; } };
const CSS_V = assetVer("site.css");
const JS_V = assetVer("site.js");
const AS_V = assetVer("medtran-assistant.js");
// v12.9: slider của nội dung SmoothEditor (chỉ nạp ở trang có slider)
{
  const src = path.join(ROOT, "node_modules/@hnanh90/smooth-editor/dist/content.js");
  if (fs.existsSync(src)) fs.writeFileSync(path.join(PUB, "smooth-slider.js"), `/* SmoothEditor content script — Apache-2.0, github.com/hnanh90/smooth-editor */\n${fs.readFileSync(src, "utf8")}\nenhanceSliders(document, { labels: "vi" });\n`);
}
{
  const css = path.join(ROOT, "node_modules/@hnanh90/smooth-editor/dist/styles/smooth-content.css");
  if (fs.existsSync(css)) fs.writeFileSync(path.join(PUB, "smooth-content.css"), fs.readFileSync(css, "utf8"));
}
const RICH_CSS_V = fs.existsSync(path.join(PUB, "smooth-content.css")) ? assetVer("smooth-content.css") : "0";
const SLIDER_V = fs.existsSync(path.join(PUB, "smooth-slider.js")) ? assetVer("smooth-slider.js") : "0";
const versionAssets = (html) => html
  .replace(/\/site\.css(\?v=[0-9a-f]+)?"/g, `/site.css?v=${CSS_V}"`)
  .replace(/\/site\.js(\?v=[0-9a-f]+)?"/g, `/site.js?v=${JS_V}"`)
  .replace(/\/medtran-assistant\.js(\?v=[0-9a-f]+)?"/g, `/medtran-assistant.js?v=${AS_V}"`);
const OUT = path.join(PUB, "bai-viet");
const TODAY = new Date().toISOString().slice(0, 10);
const CONTACT_EMAIL = "lienhe@medtran.top";

// Cắt mô tả ở ranh giới từ (không cắt giữa chữ như "trướ"), thêm dấu "…"
const clip = (s, max) => { s = String(s || "").replace(/\s+/g, " ").trim(); if (s.length <= max) return s; const cut = s.slice(0, max - 1); return cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).replace(/[\s,.;:–—-]+$/, "") + "…"; };
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const jsonLd = (o) => JSON.stringify(o, null, 2).replace(/</g, "\\u003c");
const fmtDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
const slugify = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
/** Tiêu đề thẻ <title>: thêm " | MedTran" chỉ khi tổng ≤ 60 ký tự (tránh bị Google cắt) */
const seoTitle = (t) => {
  const suf = typeof SEO?.titleSuffix === "string" ? SEO.titleSuffix : " | MedTran";
  const brand = suf.replace(/^[\s|–—:-]+/, "").trim();
  return !suf || (brand && t.includes(brand)) || `${t}${suf}`.length > 60 ? t : `${t}${suf}`;
};
const mtime = (rel) => { try { return fs.statSync(path.join(ROOT, rel)).mtime.toISOString().slice(0, 10); } catch { return TODAY; } };
const writeFile = (rel, content) => { const f = path.join(PUB, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };

function parseFrontmatter(raw, file, required = ["title", "description", "date"]) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}: thiếu khối --- ở đầu tệp`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    meta[kv[1]] = v === "true" ? true : v === "false" ? false : v;
  }
  for (const k of required) if (!meta[k]) throw new Error(`${file}: thiếu "${k}"`);
  for (const k of ["date", "updated"]) if (meta[k] && !/^\d{4}-\d{2}-\d{2}$/.test(meta[k])) throw new Error(`${file}: ${k} phải dạng YYYY-MM-DD`);
  return { meta, body: m[2] };
}

// Kích thước ảnh trong public/ (PNG, JPEG, WebP) để đặt width/height — tránh trang nhảy khi ảnh tải
function imageSize(src) {
  try {
    if (!src.startsWith("/")) return null;
    const f = path.join(PUB, decodeURIComponent(src.split("?")[0]));
    const b = fs.readFileSync(f);
    if (b.toString("ascii", 1, 4) === "PNG") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
      const kind = b.toString("ascii", 12, 16);
      if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (kind === "VP8L") { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch { /* không có tệp: bỏ qua kích thước */ }
  return null;
}

// Markdown → HTML: tiêu đề có id (mục lục), chỉ cho liên kết an toàn, liên kết ngoài mở tab mới, bỏ HTML thô

// v12.9: nội dung soạn bằng SmoothEditor (dòng đánh dấu ở đầu body) → lọc lại theo danh sách cho phép rồi chuẩn hoá cho SEO:
// h1 → h2 (trang chỉ có một h1), id cho tiêu đề + mục lục, liên kết ngoài mở tab mới, ảnh tải lười.
const RICH_MARKER = "<!--smooth-editor-->";
const isRichBody = (b) => typeof b === "string" && b.trimStart().startsWith(RICH_MARKER);
function renderRich(body) {
  const raw = body.trimStart().slice(RICH_MARKER.length);
  // trang chỉ có một h1 (tiêu đề bài) → h1 trong nội dung thành h2 trước khi lọc (danh sách cho phép không có h1)
  let html = sanitizeHtml(raw.replace(/<(\/?)h1(\s|>)/gi, "<$1h2$2"), toSanitizeHtmlOptions({ outputMode: "classes" }));
  html = html.replace(/<img\b(?![^>]*\bsrc=)[^>]*>/g, ""); // ảnh không có nguồn hợp lệ (đã bị lọc) → bỏ
  const toc = [];
  const used = new Set();
  html = html.replace(/<h([1-6])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (m, d, attrs = "", inner) => {
    const depth = Math.min(Math.max(Number(d), 2), 4);
    const plain = inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
    let id = slugify(plain) || `muc-${toc.length + 1}`;
    while (used.has(id)) id += "-2";
    used.add(id);
    if (depth === 2 && plain) toc.push({ id, text: plain });
    const cls = /class="([^"]*)"/.exec(attrs);
    return `<h${depth} id="${id}"${cls ? ` class="${cls[1]}"` : ""}>${inner}</h${depth}>`;
  });
  html = html.replace(/<a\s([^>]*?)href="(https?:\/\/[^"]+)"([^>]*)>/g, (m, a, href, b) =>
    href.startsWith(SITE) || /target=/.test(a + b) ? m : `<a ${a}href="${href}"${b} target="_blank" rel="noopener">`);
  html = html.replace(/<img\b(?![^>]*\bloading=)/g, '<img loading="lazy" decoding="async"');
  const slider = /\bse-slider\b/.test(html) ? `\n<script type="module" src="/smooth-slider.js?v=${SLIDER_V}"></script>` : "";
  return { html: `<link rel="stylesheet" href="/smooth-content.css?v=${RICH_CSS_V}" />\n<div class="se-content">${html}</div>${slider}\n`, toc };
}
function renderMarkdown(md) {
  if (isRichBody(md)) return renderRich(md);
  const toc = [];
  const used = new Set();
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    const plain = text.replace(/<[^>]+>/g, "");
    let id = slugify(plain) || `muc-${toc.length + 1}`;
    while (used.has(id)) id += "-2";
    used.add(id);
    if (depth === 2) toc.push({ id, text: plain });
    const level = Math.min(Math.max(depth, 2), 4); // trang chỉ có một h1 (tiêu đề) → tiêu đề trong bài từ h2
    return `<h${level} id="${id}">${text}</h${level}>\n`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens);
    if (!/^(https?:\/\/|\/|#|mailto:)/i.test(href)) return text;
    const ext = /^https?:\/\//.test(href) && !href.startsWith(SITE);
    return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ""}${ext ? ' target="_blank" rel="noopener"' : ""}>${text}</a>`;
  };
  renderer.image = function ({ href, title, text }) {
    if (!/^(https:\/\/|\/)/i.test(href)) return "";
    return `<img src="${esc(href)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ""} loading="lazy" decoding="async" />`;
  };
  renderer.html = () => "";
  // v12.1: đoạn chỉ gồm ảnh → <figure> có chú thích (lấy từ "title" của ảnh); nhiều ảnh dọc liền nhau → hàng ảnh điện thoại.
  // Cú pháp: ![mô tả ảnh](/huong-dan/anh/ten.webp "Chú thích hiện dưới ảnh")
  renderer.paragraph = function ({ tokens }) {
    const imgs = tokens.filter((t) => t.type === "image");
    const onlyImgs = imgs.length && tokens.every((t) => t.type === "image" || (t.type === "text" && !t.text.trim()) || t.type === "br");
    if (!onlyImgs) return `<p>${this.parser.parseInline(tokens)}</p>\n`;
    const figs = imgs.map((t) => {
      if (!/^(https:\/\/|\/)/i.test(t.href)) return "";
      const d = imageSize(t.href);
      const phone = d && d.h > d.w;
      return `<figure class="shot${phone ? " phone" : ""}"><img src="${esc(t.href)}" alt="${esc(t.text)}"${d ? ` width="${d.w}" height="${d.h}"` : ""} loading="lazy" decoding="async" />${t.title ? `<figcaption>${esc(t.title)}</figcaption>` : ""}</figure>`;
    }).join("");
    return imgs.length > 1 ? `<div class="shot-row">${figs}</div>\n` : `${figs}\n`;
  };
  const html = marked.parse(md, { renderer, gfm: true, async: false });
  return { html, toc };
}

// ---------- MySQL trên hosting (v11.14, ưu tiên) ----------
// Đã cấu hình API MySQL → đọc bài viết, trang, tác giả, bình luận đã duyệt bằng 1 yêu cầu. Không đọc được thì DỪNG build
// (Vercel giữ nguyên bản đang chạy) thay vì đăng trang thiếu bài. Đặt SKIP_DB_POSTS=1 để build chỉ với content/.
let siteData = null;
{
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  const secret = String(process.env.TRANSLATION_API_SERVER_SECRET || process.env.TRANSLATION_API_PURGE_SECRET || "").trim();
  if (/^https:\/\//.test(url) && secret.length >= 32 && process.env.SKIP_DB_POSTS !== "1") {
    let lastErr = "";
    for (let i = 0; i < 3 && !siteData; i++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Purge-Secret": secret },
          body: JSON.stringify({ action: "site.export", comments: true }),
          redirect: "error",
          signal: AbortSignal.timeout(20_000),
        });
        if (!r.ok) {
          const text = await r.text().catch(() => "");
          let why = `HTTP ${r.status}`;
          let msg = "";
          try { msg = String(JSON.parse(text)?.error || ""); } catch { /* không phải JSON */ }
          if (r.status === 403 && msg) why += ` — API báo "${msg}": TRANSLATION_API_SERVER_SECRET (hoặc TRANSLATION_API_PURGE_SECRET nếu chưa tách khoá) trên Vercel phải TRÙNG server_secret/purge_secret trên hosting (≥ 32 ký tự)`;
          else if (r.status === 403 || r.status === 406 || r.status === 429) why += " — trang trả về không phải của API MedTran: tường lửa hosting / OneShield đang chặn máy chủ Vercel (ở nước ngoài)";
          else if (msg) why += ` — ${msg}`;
          lastErr = why;
          if (r.status === 403 || r.status === 404) break; // thử lại cũng vậy
          throw new Error(why);
        }
        siteData = await r.json();
      } catch (e) { lastErr = e?.message || String(e); await new Promise((ok) => setTimeout(ok, 2000)); }
    }
    if (!siteData && process.env.NO_SNAPSHOT_FALLBACK !== "1") {
      // v11.18: hosting không phản hồi → dùng bản sao dữ liệu của web ĐANG CHẠY (tạo ở lần build trước) để vẫn deploy được
      // mã mới mà không mất bài viết. Chỉ là dữ liệu đã công khai: bài đã đăng, trang, tác giả, bình luận đã duyệt.
      try {
        const r = await fetch(`${SITE}/bai-viet/_du-lieu-trang.json`, { redirect: "follow", signal: AbortSignal.timeout(15_000) });
        const j = r.ok ? await r.json() : null;
        if (j && Array.isArray(j.posts)) {
          siteData = j;
          console.warn(`[build-site] ⚠ Không đọc được MySQL (${lastErr}) → dùng bản sao dữ liệu của web đang chạy (tạo lúc ${j.generatedAt || "?"}). Bài/bình luận mới sau thời điểm đó chưa có cho tới lần build sau.`);
        }
      } catch (e) { lastErr += ` · bản sao: ${e?.message || e}`; }
    }
    if (!siteData) {
      console.error(`[build-site] Không đọc được dữ liệu trang web từ MySQL (${lastErr}). Dừng build để không đăng trang thiếu bài.`);
      console.error("[build-site] Cần deploy gấp: đặt biến SKIP_DB_POSTS=1 (trang Bài viết tạm trống), sửa xong thì xoá biến.");
      process.exit(1);
    }
    console.log(`[build-site] MySQL: ${siteData.posts?.length || 0} bài, ${siteData.comments?.length || 0} bình luận đã duyệt.`);
  }
}
const isoOf = (v) => (v?.toDate ? v.toDate().toISOString() : typeof v === "string" ? v : "");

// ---------- Firestore (tuỳ chọn, khi chưa dùng MySQL) ----------
let db = null;
if (!siteData && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY && process.env.SKIP_DB_POSTS !== "1") {
  try {
    const { requireAdminDb } = await import("../api/_utils.js");
    db = requireAdminDb();
  } catch (e) { console.warn(`[build-site] Không khởi tạo được Firestore: ${e?.message || e}`); }
}
const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("hết thời gian chờ Firestore")), 20_000))]);
async function fromDb(label, fn, fallback) {
  if (!db) return fallback;
  try { return await withTimeout(fn(db)); } catch (e) { console.warn(`[build-site] Không đọc được ${label} từ Firestore (${e?.message || e}).`); return fallback; }
}
if (!db && !siteData) console.log("[build-site] Không có Service Account / MySQL — chỉ dùng nội dung trong thư mục content/.");

// ---------- Tác giả ----------
const authors = new Map();
for (const a of JSON.parse(fs.readFileSync(path.join(CONTENT, "tac-gia.json"), "utf8"))) authors.set(a.id, a);
const dbAuthors = siteData ? (Array.isArray(siteData.meta?.authors?.list) ? siteData.meta.authors.list : [])
  : await fromDb("tác giả", async (d) => { const s = await d.collection("siteMeta").doc("authors").get(); return s.exists ? s.data().list || [] : []; }, []);
for (const a of dbAuthors) {
  if (a?.id && a?.name) authors.set(a.id, a);
}
// v12.11: cài đặt SEO chung (Quản trị → SEO), lưu ở siteMeta/seo
const dbSeo = siteData ? (siteData.meta?.seo || null)
  : await fromDb("cài đặt SEO", async (d) => { const s = await d.collection("siteMeta").doc("seo").get(); return s.exists ? s.data() : null; }, null);
const SEO = {
  titleSuffix: " | MedTran", google: "", bing: "", sameAs: [], homeTitle: "", homeDescription: "",
  ...(dbSeo && typeof dbSeo === "object" ? dbSeo : {}),
};
SEO.sameAs = (Array.isArray(SEO.sameAs) ? SEO.sameAs : []).filter((u) => /^https:\/\/[^\s"<>]+$/.test(String(u))).slice(0, 10);
const authorUrl = (id) => `${SITE}/tac-gia/${id}/`;
const authorLd = (a) => ({
  "@type": a.type === "Organization" ? "Organization" : "Person",
  "@id": `${authorUrl(a.id)}#tac-gia`,
  name: a.name,
  url: authorUrl(a.id),
  ...(a.jobTitle && a.type !== "Organization" ? { jobTitle: a.jobTitle } : {}),
  ...(a.bio ? { description: a.bio } : {}),
  ...(a.url ? { sameAs: [a.url] } : {}),
});
const getAuthor = (id) => authors.get(id) || authors.get("medtran") || [...authors.values()][0];

// ---------- Bài viết ----------
fs.mkdirSync(SRC, { recursive: true });
const raw = new Map();
for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith(".md"))) {
  const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(SRC, f), "utf8"), f);
  const slug = slugify(meta.slug || f.replace(/\.md$/, ""));
  raw.set(slug, { ...meta, slug, body, source: "file" });
}
const dbPosts = siteData ? (siteData.posts || []) : await fromDb("bài viết", async (d) => (await d.collection("sitePosts").get()).docs.map((x) => ({ id: x.id, ...x.data() })), []);
for (const x of dbPosts) {
  if (x.deleted === true) { raw.delete(x.id); continue; }
  if (!x.title || !x.description || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || "")) || typeof x.body !== "string") continue;
  raw.set(x.id, { title: x.title, description: x.description, date: x.date, updated: x.updated || x.date, draft: x.draft === true, slug: x.id, body: x.body, author: x.author, reviewer: x.reviewer, seoTitle: x.seoTitle || "", keyword: x.keyword || "", noindex: x.noindex === true, source: "db" });
}
if (dbPosts.length) console.log(`[build-site] ${siteData ? "MySQL" : "Firestore"}: ${dbPosts.length} bản ghi bài viết.`);

const comments = new Map(); // slug → bình luận đã duyệt
const dbComments = siteData ? (siteData.comments || [])
  : await fromDb("bình luận", async (d) => (await d.collection("postComments").where("status", "==", "approved").limit(5000).get()).docs.map((x) => ({ id: x.id, ...x.data() })), []);
for (const c of dbComments) {
  if (!c?.slug) continue;
  const list = comments.get(c.slug) || [];
  list.push({ id: String(c.id), name: String(c.name || ""), content: String(c.content || ""), reply: String(c.reply || ""), createdAt: isoOf(c.createdAt) });
  comments.set(c.slug, list);
}
for (const list of comments.values()) list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

// v12.7: một khung "Thử ngay" dùng chung — mọi trang đưa người đọc vào ứng dụng trước, nâng cấp sau
const tryBox = ({ title = "Thử ngay với tài liệu của bạn", lead = "Mở MedTran, đăng nhập Google và dịch một bài báo thật. Level 1 miễn phí, không cần cài đặt.", compact = false } = {}) => `
  <aside class="try-box" aria-label="Dùng thử MedTran">
    <h2>${title}</h2>
    <p>${lead}</p>${compact ? "" : `
    <ol>
      <li>Đăng nhập bằng tài khoản Google</li>
      <li>Thêm 1 key Google Gemini miễn phí (2 phút)</li>
      <li>Tải PDF lên, bấm <b>Dịch toàn bộ</b>, rồi tải Word hoặc xuất PDF</li>
    </ol>`}
    <div class="cta"><a class="btn btn-primary" href="/app/">Dùng thử miễn phí</a><a class="btn btn-quiet" href="/huong-dan/">Xem hướng dẫn có ảnh</a></div>
    <small>Gói trả phí chỉ cần khi bạn dịch nhiều hơn mỗi ngày; nâng cấp ngay trong ứng dụng sau khi đã dùng thử.</small>
  </aside>`;
// chèn một dòng nhắc giữa bài (trước tiêu đề H2 thứ 3) để người đọc thử ngay khi đang quan tâm nhất
const midTry = (html) => {
  let n = 0;
  return html.replace(/<h2\b/g, (m) => (++n === 3 ? `<p class="mid-try"><span>Muốn xem bản dịch thật?</span> <a href="/app/">Dịch thử một trang PDF của bạn miễn phí →</a></p>\n${m}` : m));
};

const posts = [...raw.values()].filter((p) => p.draft !== true).map((p) => {
  const { html: html0, toc } = renderMarkdown(p.body); const html = midTry(html0);
  const words = p.body.split(/\s+/).filter(Boolean).length;
  const updated = p.updated && p.updated >= p.date ? p.updated : p.date;
  return { ...p, html, toc, words, url: `${SITE}/bai-viet/${p.slug}/`, updated, minutes: Math.max(1, Math.round(words / 220)),
    authorObj: getAuthor(p.author), reviewerObj: p.reviewer ? authors.get(p.reviewer) : null };
}).sort((a, b) => b.date.localeCompare(a.date));

// ---------- Trang sửa được (Nâng cấp, Liên hệ) ----------
const pages = new Map();
for (const f of fs.readdirSync(path.join(CONTENT, "trang")).filter((x) => x.endsWith(".md"))) {
  const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(CONTENT, "trang", f), "utf8"), f, ["title", "description"]);
  pages.set(f.replace(/\.md$/, ""), { ...meta, body, updated: TODAY });
}
const dbPages = siteData ? (siteData.pages || []) : await fromDb("trang", async (d) => (await d.collection("sitePages").get()).docs.map((s) => ({ id: s.id, ...s.data() })), []);
for (const x of dbPages) {
  if (pages.has(x.id) && x.title && x.description && typeof x.body === "string") {
    pages.set(x.id, { title: x.title, description: x.description, body: x.body, updated: isoOf(x.updatedAt).slice(0, 10) || TODAY });
  }
}

// ---------- Khung trang ----------
const FONTS = `<link rel="preload" href="/fonts/inter-vietnamese-400-normal.woff2" as="font" type="font/woff2" crossorigin />
<link rel="preload" href="/fonts/newsreader-vietnamese-500-normal.woff2" as="font" type="font/woff2" crossorigin />
<link rel="preload" href="/fonts/inter-vietnamese-400-normal.woff2" as="font" type="font/woff2" crossorigin />
<link rel="stylesheet" href="/site.css?v=${CSS_V}" />`;

const NAV = [
  ["/#tinh-nang", "Tính năng"],
  ["/huong-dan/", "Hướng dẫn"],
  ["/bai-viet/", "Bài viết"],
  ["/nang-cap/", "Nâng cấp"],
  ["/lien-he/", "Liên hệ"],
];

function head({ title, description, url, type = "website", extra = "", ld, robots = "index,follow,max-image-preview:large" }) {
  const path_ = url.replace(SITE, "");
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="icon" href="/favicon.ico" sizes="48x48" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<meta name="robots" content="${robots}" />
<link rel="canonical" href="${url}" />
<link rel="alternate" hreflang="vi-VN" href="${url}" />
<link rel="alternate" type="application/rss+xml" title="Bài viết MedTran" href="${SITE}/bai-viet/rss.xml" />
<meta name="theme-color" content="#2642a8" />
<meta property="og:type" content="${type}" />
<meta property="og:site_name" content="MedTran" />
<meta property="og:locale" content="vi_VN" />
<meta property="og:url" content="${url}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${SITE}/og-image.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${SITE}/og-image.png" />
${extra}${FONTS}
<script type="application/ld+json">
${jsonLd(ld)}
</script>
</head>
<body>
<a class="skip" href="#noi-dung">Bỏ qua tới nội dung</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="/" aria-label="MedTran — trang chủ"><img src="/logo-mark.svg" alt="" width="32" height="32" /><span class="wm">Med<b>Tran</b></span></a>
    <nav class="nav" aria-label="Điều hướng chính">
${NAV.map(([href, name]) => `      <a href="${href}"${href !== "/#tinh-nang" && path_.startsWith(href) ? ' aria-current="page"' : ""}>${name}</a>`).join("\n")}
    </nav>
    <a class="btn btn-primary" href="/app/">Mở ứng dụng</a>
    <details class="mnav">
      <summary aria-label="Mở menu"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path class="i-open" d="M4 7h16M4 12h16M4 17h16"/><path class="i-close" d="M6 6l12 12M18 6 6 18"/></svg></summary>
      <nav aria-label="Menu trên điện thoại" onclick="if(event.target.closest('a'))this.parentNode.open=false">
${NAV.map(([href, name]) => `        <a href="${href}">${name}</a>`).join("\n")}
      </nav>
    </details>
  </div>
</header>
`;
}

const FOOT = (scripts = "") => `<footer>
  <div class="wrap">
    <span>© ${new Date().getFullYear()} MedTran · Bản dịch AI chỉ để tham khảo, không thay thế tư vấn chuyên môn</span>
    <nav aria-label="Liên kết chân trang">
      <a href="/app/">Ứng dụng</a>
      <a href="/huong-dan/">Hướng dẫn sử dụng</a>
      <a href="/bai-viet/">Bài viết</a>
      <a href="/nang-cap/">Nâng cấp</a>
      <a href="/gioi-thieu.html">Giới thiệu</a>
      <a href="/chinh-sach-bien-tap/">Chính sách biên tập</a>
      <a href="/lien-he/">Liên hệ</a>
      <a href="/so-do-trang.html">Sơ đồ trang</a>
      <a href="/privacy.html">Chính sách riêng tư</a>
      <a href="/terms.html">Điều khoản sử dụng</a>
      <button type="button" class="foot-fb" data-medtran-feedback hidden>Góp ý</button>
    </nav>
  </div>
</footer>
<a class="sticky-app" href="/app/">Dùng thử MedTran miễn phí</a>
${scripts}<script src="/medtran-assistant.js?v=${AS_V}" defer data-where="landing"></script>
</body>
</html>
`;
const SITE_JS = `<script src="/site.js?v=${JS_V}" defer></script>\n`;


const ORG = { "@type": "Organization", "@id": `${SITE}/#org`, name: "MedTran", url: `${SITE}/`, logo: `${SITE}/icon-512.png`, email: CONTACT_EMAIL, ...(SEO.sameAs.length ? { sameAs: SEO.sameAs } : {}) };
const crumbsLd = (items) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
});
const crumbsHtml = (items) => `<nav class="crumbs wrap" aria-label="Đường dẫn"><ol>${items
  .map((it, i) => (i < items.length - 1 ? `<li><a href="${it.url.replace(SITE, "")}">${esc(it.name)}</a></li>` : `<li aria-current="page"><span title="${esc(it.name)}">${esc(it.name)}</span></li>`))
  .join("")}</ol></nav>`;
const initials = (name) => String(name).trim().split(/\s+/).slice(-2).map((w) => w[0] || "").join("").toUpperCase();
const textHtml = (s) => esc(s).replace(/\n/g, "<br />");

function commentHtml(c) {
  return `<li class="cmt" id="bl-${esc(c.id)}"><div class="cmt-head"><span class="avatar" aria-hidden="true">${esc(initials(c.name))}</span><b>${esc(c.name)}</b>${c.createdAt ? `<time datetime="${esc(c.createdAt)}">${fmtDate(c.createdAt)}</time>` : ""}</div><p>${textHtml(c.content)}</p>${c.reply ? `<div class="cmt-reply"><b>MedTran trả lời</b><p>${textHtml(c.reply)}</p></div>` : ""}</li>`;
}

// ---------- Từng bài ----------
fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(path.join(PUB, "tac-gia"), { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const p of posts) {
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: "Bài viết", url: `${SITE}/bai-viet/` }, { name: p.title, url: p.url }];
  const related = posts.filter((x) => x.slug !== p.slug).slice(0, 3);
  const cmts = comments.get(p.slug) || [];
  const a = p.authorObj;
  const r = p.reviewerObj;
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      ORG,
      {
        "@type": "BlogPosting",
        "@id": `${p.url}#post`,
        headline: p.title,
        description: p.description,
        datePublished: p.date,
        dateModified: p.updated,
        inLanguage: "vi-VN",
        wordCount: p.words,
        mainEntityOfPage: { "@id": `${p.url}#page` },
        image: `${SITE}/og-image.png`,
        author: authorLd(a),
        publisher: { "@id": `${SITE}/#org` },
        commentCount: cmts.length,
        ...(cmts.length ? { comment: cmts.slice(0, 50).map((c) => ({ "@type": "Comment", text: c.content, dateCreated: c.createdAt || undefined, author: { "@type": "Person", name: c.name } })) } : {}),
      },
      { "@type": "WebPage", "@id": `${p.url}#page`, url: p.url, name: p.title, inLanguage: "vi-VN", ...(r ? { reviewedBy: authorLd(r), lastReviewed: p.updated } : {}) },
      crumbsLd(crumbs),
    ],
  };
  const extra = `<meta name="author" content="${esc(a.name)}" />
<meta property="article:published_time" content="${p.date}" />
<meta property="article:modified_time" content="${p.updated}" />
<meta property="article:author" content="${authorUrl(a.id)}" />
`;
  const toc = p.toc.length >= 3
    ? `<nav class="toc" aria-label="Mục lục"><b>Trong bài này</b><ol>${p.toc.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join("")}</ol></nav>`
    : "";
  const enc = encodeURIComponent(p.url);
  const page = `${head({ title: seoTitle(p.seoTitle || p.title), description: p.description, url: p.url, type: "article", extra, ld, ...(p.noindex ? { robots: "noindex,follow" } : {}) })}
${crumbsHtml(crumbs)}
<main id="noi-dung">
<article class="article">
  <header>
    <h1>${esc(p.title)}</h1>
    <p class="desc">${esc(p.description)}</p>
    <div class="byline">
      <span class="avatar" aria-hidden="true">${esc(initials(a.name))}</span>
      <div><a rel="author" href="/tac-gia/${a.id}/">${esc(a.name)}</a>${r ? ` · Thẩm định chuyên môn: <a href="/tac-gia/${r.id}/">${esc(r.name)}</a>` : ""}
      <p class="meta"><time datetime="${p.date}">${fmtDate(p.date)}</time>${p.updated !== p.date ? ` · cập nhật <time datetime="${p.updated}">${fmtDate(p.updated)}</time>` : ""} · ${p.minutes} phút đọc · <a href="#binh-luan">${cmts.length} bình luận</a></p></div>
    </div>
  </header>
  ${toc}
  <div class="prose">
${p.html}
  </div>
  <p class="disclaimer article-note">Nội dung bài viết và bản dịch do AI tạo ra chỉ để tham khảo, không thay thế tư vấn chuyên môn y khoa. Xem <a href="/chinh-sach-bien-tap/">chính sách biên tập</a>.</p>
  <div class="share" aria-label="Chia sẻ bài viết">
    <span>Chia sẻ</span>
    <a href="https://www.facebook.com/sharer/sharer.php?u=${enc}" target="_blank" rel="noopener">Facebook</a>
    <a href="https://www.linkedin.com/sharing/share-offsite/?url=${enc}" target="_blank" rel="noopener">LinkedIn</a>
    <a href="mailto:?subject=${encodeURIComponent(p.title)}&amp;body=${enc}">Email</a>
    <button type="button" data-copy="${p.url}">Sao chép liên kết</button>
  </div>
  <aside class="author-box" aria-label="Tác giả">
    <span class="avatar avatar-lg" aria-hidden="true">${esc(initials(a.name))}</span>
    <div><p class="meta">Tác giả</p><a class="author-name" href="/tac-gia/${a.id}/">${esc(a.name)}</a>${a.jobTitle ? `<p class="author-job">${esc(a.jobTitle)}</p>` : ""}${a.bio ? `<p>${esc(a.bio)}</p>` : ""}</div>
  </aside>
${tryBox()}

  <section id="binh-luan" class="comments" aria-labelledby="h-cmt" data-slug="${p.slug}">
    <h2 id="h-cmt">Bình luận <span class="count">(${cmts.length})</span></h2>
    <ol class="cmt-list">${cmts.map(commentHtml).join("")}</ol>
    ${cmts.length ? "" : '<p class="cmt-empty">Chưa có bình luận. Hãy là người đầu tiên đặt câu hỏi hoặc góp ý.</p>'}
    <form class="form" data-form="comment" novalidate>
      <h3>Viết bình luận</h3>
      <label>Tên hiển thị<input name="name" maxlength="60" autocomplete="name" required /></label>
      <label>Nội dung<textarea name="content" rows="5" maxlength="2000" required></textarea></label>
      <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off" /></label>
      <p class="form-note">Bình luận được duyệt trước khi hiển thị. Không ghi thông tin định danh người bệnh.</p>
      <button class="btn btn-primary" type="submit">Gửi bình luận</button>
      <p class="form-msg" role="status" aria-live="polite"></p>
    </form>
  </section>

  ${related.length ? `<section class="related" aria-labelledby="h-rel"><h2 id="h-rel">Bài viết liên quan</h2><ul>${related.map((x) => `<li><a href="/bai-viet/${x.slug}/">${esc(x.title)}</a></li>`).join("")}</ul></section>` : ""}
</article>
</main>
${FOOT(SITE_JS)}`;
  writeFile(`bai-viet/${p.slug}/index.html`, page);
}

// ---------- Danh sách bài ----------
const postListItem = (p) => `    <li><p class="meta"><time datetime="${p.date}">${fmtDate(p.date)}</time> · ${esc(p.authorObj.name)} · ${p.minutes} phút đọc</p><h2><a href="/bai-viet/${p.slug}/">${esc(p.title)}</a></h2><p>${esc(p.description)}</p></li>`;
{
  const url = `${SITE}/bai-viet/`;
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: "Bài viết", url }];
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      ORG,
      { "@type": "Blog", "@id": `${url}#blog`, name: "Bài viết MedTran", url, inLanguage: "vi-VN", publisher: { "@id": `${SITE}/#org` },
        blogPost: posts.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: p.url, datePublished: p.date, author: { "@type": p.authorObj.type === "Organization" ? "Organization" : "Person", name: p.authorObj.name } })) },
      crumbsLd(crumbs),
    ],
  };
  writeFile("bai-viet/index.html", `${head({ title: "Bài viết về dịch tài liệu y khoa Anh–Việt | MedTran", description: "Hướng dẫn dịch tài liệu y khoa PDF sang tiếng Việt, cách dùng MedTran và bảng thuật ngữ y khoa Anh–Việt theo chuyên ngành.", url, ld })}
${crumbsHtml(crumbs)}
<main id="noi-dung" class="wrap">
  <div class="page-head">
    <h1>Bài viết</h1>
    <p>Hướng dẫn sử dụng MedTran và tài liệu tham khảo thuật ngữ y khoa Anh–Việt.</p>
  </div>
  <div class="intro prose">
    <p>Chuyên mục dành cho bác sĩ, dược sĩ, sinh viên y và người làm nghiên cứu cần đọc tài liệu chuyên môn tiếng Anh. Bài viết gồm hai nhóm: <strong>hướng dẫn sử dụng</strong> (dịch tài liệu PDF giữ nguyên bố cục, lấy key Google Gemini, xuất bản dịch sang Word) và <strong>tài liệu tham khảo thuật ngữ</strong> theo chuyên ngành, kèm bảng đối chiếu Anh–Việt để dịch thống nhất.</p>
    <p>Nội dung chuyên môn được người có chuyên môn y khoa soát lại trước khi đăng và ghi rõ tác giả, người thẩm định, ngày cập nhật. Bảng thuật ngữ chỉ để tham khảo khi đọc và dịch tài liệu, không thay thế hướng dẫn chuyên môn đầy đủ hay ý kiến của bác sĩ điều trị.</p>
  </div>
  <ul class="post-list">
${posts.map(postListItem).join("\n")}
  </ul>
${tryBox({ title: "Đọc xong, thử ngay với tài liệu của bạn", compact: true })}
</main>
${FOOT()}`);
}

// ---------- Trang tác giả ----------
const usedAuthors = [...authors.values()].filter((a) => posts.some((p) => p.authorObj.id === a.id || p.reviewerObj?.id === a.id));
for (const a of usedAuthors) {
  const url = authorUrl(a.id);
  const own = posts.filter((p) => p.authorObj.id === a.id);
  const reviewed = posts.filter((p) => p.reviewerObj?.id === a.id && p.authorObj.id !== a.id);
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: "Bài viết", url: `${SITE}/bai-viet/` }, { name: a.name, url }];
  const ld = { "@context": "https://schema.org", "@graph": [ORG, { "@type": "ProfilePage", "@id": `${url}#page`, url, name: a.name, inLanguage: "vi-VN", mainEntity: authorLd(a) }, crumbsLd(crumbs)] };
  writeFile(`tac-gia/${a.id}/index.html`, `${head({ title: `${a.name} — tác giả | MedTran`, description: clip(a.bio || `Các bài viết của ${a.name} trên MedTran.`, 158), url, type: "profile", ld })}
${crumbsHtml(crumbs)}
<main id="noi-dung" class="wrap">
  <div class="page-head author-head">
    <span class="avatar avatar-xl" aria-hidden="true">${esc(initials(a.name))}</span>
    <div><h1>${esc(a.name)}</h1>${a.jobTitle ? `<p class="author-job">${esc(a.jobTitle)}</p>` : ""}${a.bio ? `<p>${esc(a.bio)}</p>` : ""}${a.url ? `<p><a href="${esc(a.url)}" target="_blank" rel="noopener me">Trang cá nhân</a></p>` : ""}</div>
  </div>
  ${own.length ? `<h2 class="list-title">Bài viết (${own.length})</h2><ul class="post-list">\n${own.map(postListItem).join("\n")}\n  </ul>` : ""}
  ${reviewed.length ? `<h2 class="list-title">Bài đã thẩm định (${reviewed.length})</h2><ul class="post-list">\n${reviewed.map(postListItem).join("\n")}\n  </ul>` : ""}
${tryBox({ compact: true })}
</main>
${FOOT()}`);
}

// ---------- Cấu hình chuyển khoản (nếu có Firestore khi build) ----------
const appCfg = await fromDb(
  "cấu hình ứng dụng",
  async (d) => {
    const s = await d.collection("appConfig").doc("settings").get();
    return s.exists ? s.data() : null;
  },
  null,
);
const defBank = {
  bankId: "MB",
  bankName: "MB Bank (Ngân hàng Quân đội)",
  accountNumber: "",
  accountName: "",
  transferNote: "MEDTRAN [Email tài khoản]",
  qrImageUrl: "",
};
const defPricing = {
  level2: { m1: 29000, m3: 79000, y1: 269000 },
  level3: { m1: 59000, m3: 159000, y1: 529000 },
  storage: { m1: 49000, m3: 129000, y1: 449000 },
};
const bt = { ...defBank, ...(appCfg?.bankTransfer || {}) };
const initPricing = {
  level2: { ...defPricing.level2, ...(appCfg?.pricing?.level2 || {}) },
  level3: { ...defPricing.level3, ...(appCfg?.pricing?.level3 || {}) },
  level4: { m1: 118000, m3: 318000, y1: 1058000, ...(appCfg?.pricing?.level4 || {}) }, // v11.20: Quản trị đặt; mặc định ≈ 2 × Level 3
  storage: { ...defPricing.storage, ...(appCfg?.pricing?.storage || {}) },
};
const buildInitialQrUrl = () => {
  if (bt.qrImageUrl && /^(https:\/\/|data:image\/)/i.test(bt.qrImageUrl)) return bt.qrImageUrl;
  const bid = String(bt.bankId || "").replace(/[^A-Za-z0-9_-]/g, "");
  const stk = String(bt.accountNumber || "").replace(/\s+/g, "");
  if (!bid || !stk) return "";
  const qs = new URLSearchParams();
  qs.set("amount", String(initPricing.level2.m1));
  if (bt.transferNote) qs.set("addInfo", `${bt.transferNote} L2 1T`);
  if (bt.accountName) qs.set("accountName", bt.accountName);
  return `https://img.vietqr.io/image/${encodeURIComponent(bid)}-${encodeURIComponent(stk)}-compact2.png?${qs.toString()}`;
};
const fmtVnd = (n) => `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString("vi-VN")}đ`;

// ---------- Trang Nâng cấp / Liên hệ ----------
for (const [id, pg] of pages) {
  const url = `${SITE}/${id}/`;
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: pg.title, url }];
  const { html, toc } = renderMarkdown(pg.body);
  const isContact = id === "lien-he";
  const isUpgrade = id === "nang-cap";
  const isGuide = id === "huong-dan"; // v12.1: trang Hướng dẫn sử dụng (ảnh chụp ứng dụng trong public/huong-dan/anh/)
  const guideToc = isGuide && toc.length >= 3
    ? `<nav class="toc" aria-label="Mục lục"><b>Nội dung hướng dẫn</b><ol>${toc.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join("")}</ol></nav>`
    : "";
  const guideStart = isGuide ? `<div class="guide-start">
    <b>Bắt đầu trong 4 bước</b>
    <ol>
      <li><strong>Đăng nhập</strong> bằng tài khoản Google.</li>
      <li><strong>Thêm 1 key Google Gemini miễn phí</strong> (lấy trong 2 phút).</li>
      <li><strong>Tải PDF lên</strong> rồi bấm <strong>Dịch toàn bộ</strong>.</li>
      <li>Đọc song song, <strong>tải Word</strong> hoặc <strong>xuất PDF</strong> giữ định dạng.</li>
    </ol>
    <p><a class="btn btn-primary" href="/app/">Mở ứng dụng MedTran</a><a class="btn btn-ghost" href="/bai-viet/lay-api-key-google-gemini-mien-phi/">Cách lấy key Gemini</a></p>
  </div>` : "";
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      ORG,
      { "@type": isContact ? "ContactPage" : "WebPage", "@id": `${url}#page`, url, name: pg.title, description: pg.description, inLanguage: "vi-VN", dateModified: pg.updated, publisher: { "@id": `${SITE}/#org` } },
      crumbsLd(crumbs),
    ],
  };
  const initQr = isUpgrade ? buildInitialQrUrl() : "";
  const initMemo = bt.transferNote ? `${bt.transferNote} L2 1T` : "MEDTRAN [Email tài khoản] L2 1T";
  // v12.6: trang Nâng cấp chỉ giới thiệu gói; chuyển khoản + mã QR làm TRONG ỨNG DỤNG (đăng nhập trước, mã chuyển khoản riêng cho từng giao dịch)
  const plan = (key, lv, name, price, feats, accent) => `
      <article class="plan plan-${accent}">
        <span class="plan-lv">${lv}</span>
        <h3>${name}</h3>
        <p class="plan-price" data-plan-price="${key}"><b>${fmtVnd(price.m1)}</b> / tháng</p>
        <p class="plan-alt" data-plan-alt="${key}">3 tháng ${fmtVnd(price.m3)} · 1 năm ${fmtVnd(price.y1)}</p>
        <ul>${feats.map((f) => `<li>${f}</li>`).join("")}</ul>
        <a class="btn btn-quiet" href="/app/?upgrade=${key}">Chọn ${lv === "Gói riêng" ? "gói Lưu trữ" : lv}</a>
      </article>`;
  const upgradeQrBlock = isUpgrade ? `
  <section class="upg" data-upgrade-cta aria-labelledby="h-upg">
    <div class="upg-head">
      <h2 id="h-upg">Bắt đầu miễn phí với Level 1</h2>
      <p>Đăng nhập Google là có ngay <b>Level 1 miễn phí</b>, không thời hạn: mỗi ngày dịch thường 100 trang, giữ định dạng 20 trang, tóm tắt 20 trang. Khi cần dịch nhiều hơn: đăng nhập, chọn gói, quét mã QR (số tiền và mã chuyển khoản đã điền sẵn), bấm <b>Tôi đã chuyển khoản</b>. MedTran báo cho bạn ngay khi tài khoản được kích hoạt.</p>
      <div class="cta"><a class="btn btn-primary btn-lg" href="/app/">Dùng miễn phí (Level 1)</a><a class="btn btn-quiet" href="/app/?upgrade=1">Đăng nhập để nâng cấp</a></div>
    </div>
    <div class="plans">${[
      plan("level2", "Level 2", "Cơ bản · 1 key", initPricing.level2, ["Không giới hạn trang dịch, tóm tắt mỗi ngày", "1 key Google Gemini miễn phí, 3 luồng"], "violet"),
      plan("level3", "Level 3", "Nâng cao · nhiều key", initPricing.level3, ["Thêm nhiều key, tự đổi khi hết lượt", "Tới 6 luồng song song"], "sky"),
      plan("level4", "Level 4", "Chuyên gia", initPricing.level4, ["Bản giữ định dạng không dấu bản quyền", "Nhiều hệ thống AI, tới 64 luồng"], "orange"),
      plan("storage", "Gói riêng", "Lưu trữ bản dịch online", initPricing.storage, ["Lưu mọi bản dịch lên tài khoản", "Mở lại trên mọi máy, dùng kèm Level 1–4"], "emerald"),
    ].join("")}
    </div>
  </section>` : "";
  const form = isContact ? `
  <form class="form contact-form" data-form="contact" novalidate>
    <h2>Gửi tin nhắn</h2>
    <div class="form-grid">
      <label>Họ tên<input name="name" maxlength="80" autocomplete="name" required /></label>
      <label>Email<input name="email" type="email" maxlength="254" autocomplete="email" required /></label>
      <label>Số điện thoại (tuỳ chọn)<input name="phone" type="tel" maxlength="30" autocomplete="tel" /></label>
      <label>Chủ đề<select name="topic"><option>Hỗ trợ sử dụng</option><option>Nâng cấp tài khoản</option><option>Báo lỗi</option><option>Bản quyền / dữ liệu cá nhân</option><option>Khác</option></select></label>
    </div>
    <label>Nội dung<textarea name="message" rows="6" maxlength="4000" required></textarea></label>
    <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off" /></label>
    <p class="form-note">Thông tin chỉ dùng để phản hồi bạn. Xem <a href="/privacy.html">Chính sách riêng tư</a>.</p>
    <button class="btn btn-primary" type="submit">Gửi tin nhắn</button>
    <p class="form-msg" role="status" aria-live="polite"></p>
  </form>
${tryBox({ title: "Chưa dùng thử MedTran?", lead: "Nhiều câu hỏi được trả lời nhanh nhất khi bạn tự dịch thử một trang. Level 1 miễn phí, đăng nhập bằng Google.", compact: true })}` : `
${isGuide ? tryBox({ title: "Sẵn sàng dịch tài liệu đầu tiên?", lead: "Làm theo từng bước ở trên ngay trong ứng dụng. Level 1 miễn phí.", compact: true })
    : isUpgrade ? tryBox({ title: "Chưa chắc gói nào hợp với bạn?", lead: "Dùng Level 1 miễn phí vài ngày với tài liệu thật, xem mỗi ngày bạn cần dịch bao nhiêu trang rồi mới chọn gói. Cần tư vấn: <a href=\"/lien-he/\">liên hệ MedTran</a>.", compact: true })
    : tryBox({ compact: true })}`;
  writeFile(`${id}/index.html`, `${head({ title: seoTitle(pg.seoTitle || pg.title), description: pg.description, url, ld })}
${crumbsHtml(crumbs)}
<main id="noi-dung">
<article class="article${isGuide ? " guide" : ""}">
  <header><h1>${esc(pg.title)}</h1><p class="desc">${esc(pg.description)}</p></header>
  ${upgradeQrBlock}${guideStart}${guideToc}
  <div class="prose">
${html}
  </div>
  ${form}
</article>
</main>
${FOOT(isContact || isUpgrade ? SITE_JS : "")}`);
}

// ---------- Chính sách riêng tư, Điều khoản sử dụng (giữ URL /privacy.html, /terms.html — Google đã xác minh) ----------
{
  const LEGAL = JSON.parse(fs.readFileSync(path.join(CONTENT, "phap-ly", "meta.json"), "utf8"));
  for (const [key, m] of Object.entries(LEGAL)) {
    const url = `${SITE}/${key}.html`;
    let body = fs.readFileSync(path.join(CONTENT, "phap-ly", `${key}.html`), "utf8");
    const toc = [];
    body = body.replace(/<h2>(.*?)<\/h2>/g, (_, t) => {
      const plain = t.replace(/<[^>]+>/g, "");
      const id = slugify(plain.replace(/^\d+[a-z]?\.\s*/i, "")) || `muc-${toc.length + 1}`;
      toc.push({ id, text: plain });
      return `<h2 id="${id}">${t}</h2>`;
    });
    const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: m.h1, url }];
    const ld = { "@context": "https://schema.org", "@graph": [ORG, { "@type": "WebPage", "@id": `${url}#page`, url, name: m.h1, description: m.description, inLanguage: "vi-VN", dateModified: mtime(`content/phap-ly/${key}.html`), publisher: { "@id": `${SITE}/#org` } }, crumbsLd(crumbs)] };
    const other = key === "privacy" ? ["/terms.html", "Điều khoản sử dụng"] : ["/privacy.html", "Chính sách riêng tư"];
    writeFile(`${key}.html`, `${head({ title: m.title, description: m.description, url, ld })}
${crumbsHtml(crumbs)}
<main id="noi-dung">
<article class="article legal">
  <header><h1>${esc(m.h1)}</h1><p class="desc">${esc(m.description)}</p><p class="meta">${esc(m.note)}</p></header>
  <nav class="toc" aria-label="Mục lục"><b>Nội dung</b><ol>${toc.map((t) => `<li><a href="#${t.id}">${esc(t.text.replace(/^\d+[a-z]?\.\s*/i, ""))}</a></li>`).join("")}</ol></nav>
  <div class="prose">
${body}
  </div>
  <aside class="article-cta"><p>Có câu hỏi về ${key === "privacy" ? "dữ liệu cá nhân" : "điều khoản"}? Xem thêm <a href="${other[0]}" style="color:#fff">${other[1]}</a></p><a class="btn btn-primary" href="/lien-he/">Liên hệ MedTran</a></aside>
</article>
</main>
${FOOT()}`);
  }
}

// ---------- Trang Giới thiệu (giữ URL /gioi-thieu.html; nội dung ở content/gioi-thieu.html, dùng khung chung của site) ----------
{
  const url = `${SITE}/gioi-thieu.html`;
  const title = "Giới thiệu MedTran: ứng dụng dịch tài liệu y khoa Anh–Việt";
  const description = "MedTran là gì, dịch được những loại tài liệu y khoa nào, dùng tài khoản Google của bạn ra sao và những lưu ý chuyên môn cần biết trước khi dùng bản dịch AI.";
  const body = fs.readFileSync(path.join(CONTENT, "gioi-thieu.html"), "utf8");
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: "Giới thiệu", url }];
  const ld = { "@context": "https://schema.org", "@graph": [ORG, { "@type": "AboutPage", "@id": `${url}#page`, url, name: title, description, inLanguage: "vi-VN",
    dateModified: mtime("content/gioi-thieu.html"), about: { "@id": `${SITE}/#org` }, publisher: { "@id": `${SITE}/#org` } }, crumbsLd(crumbs)] };
  writeFile("gioi-thieu.html", `${head({ title, description, url, ld })}
${crumbsHtml(crumbs)}
<main id="noi-dung">
<article class="article legal">
  <header><h1>Dịch tài liệu y khoa PDF Anh–Việt, giữ nguyên bố cục trang</h1>
  <p class="desc">MedTran là ứng dụng web giúp bác sĩ, sinh viên y và nhân viên y tế đọc tài liệu chuyên môn tiếng Anh bằng tiếng Việt: bài báo, hướng dẫn điều trị, sách chuyên khảo.</p></header>
  <div class="prose">
${body}
  </div>
${tryBox()}
</article>
</main>
${FOOT()}`);
}

// ---------- Nguồn bài trong mã nguồn (Trang quản trị nạp để sửa; nội dung vốn đã công khai) ----------
fs.writeFileSync(path.join(OUT, "_nguon.json"), JSON.stringify(
  [...raw.values()].filter((p) => p.source === "file" && p.draft !== true)
    .map((p) => ({ slug: p.slug, title: p.title, description: p.description, date: p.date, updated: p.updated || p.date, author: p.author || "", reviewer: p.reviewer || "", seoTitle: p.seoTitle || "", keyword: p.keyword || "", noindex: p.noindex === true, body: p.body })),
));
fs.writeFileSync(path.join(OUT, "_trang.json"), JSON.stringify(
  Object.fromEntries(fs.readdirSync(path.join(CONTENT, "trang")).filter((x) => x.endsWith(".md")).map((f) => {
    const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(CONTENT, "trang", f), "utf8"), f, ["title", "description"]);
    return [f.replace(/\.md$/, ""), { title: meta.title, description: meta.description, body }];
  })),
));
fs.writeFileSync(path.join(OUT, "_tac-gia.json"), JSON.stringify(JSON.parse(fs.readFileSync(path.join(CONTENT, "tac-gia.json"), "utf8"))));

// ---------- RSS ----------
fs.writeFileSync(path.join(OUT, "rss.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>Bài viết MedTran</title>
<link>${SITE}/bai-viet/</link>
<description>Hướng dẫn dịch tài liệu y khoa và thuật ngữ y khoa Anh–Việt</description>
<language>vi-VN</language>
<atom:link href="${SITE}/bai-viet/rss.xml" rel="self" type="application/rss+xml" />
${posts.map((p) => `<item><title>${esc(p.title)}</title><link>${p.url}</link><guid>${p.url}</guid><dc:creator>${esc(p.authorObj.name)}</dc:creator><pubDate>${new Date(`${p.date}T08:00:00+07:00`).toUTCString()}</pubDate><description>${esc(p.description)}</description></item>`).join("\n")}
</channel>
</rss>
`);

// ---------- Sơ đồ trang (HTML) ----------
{
  const url = `${SITE}/so-do-trang.html`;
  const crumbs = [{ name: "Trang chủ", url: `${SITE}/` }, { name: "Sơ đồ trang", url }];
  writeFile("so-do-trang.html", `${head({ title: "Sơ đồ trang MedTran: toàn bộ trang và bài viết", description: "Mục lục MedTran: trang chủ, ứng dụng dịch, bài viết hướng dẫn và thuật ngữ y khoa Anh–Việt, tác giả, trang nâng cấp, liên hệ và các trang pháp lý.", url, ld: { "@context": "https://schema.org", "@graph": [ORG, crumbsLd(crumbs)] } })}
${crumbsHtml(crumbs)}
<main id="noi-dung" class="wrap">
  <div class="page-head"><h1>Sơ đồ trang</h1><p>Toàn bộ trang, bài viết và tác giả trên MedTran.</p></div>
  <div class="sitemap">
    <section aria-labelledby="sm-1"><h2 id="sm-1">MedTran</h2><ul>
      <li><a href="/">Trang chủ</a></li>
      <li><a href="/#tinh-nang">Tính năng</a></li>
      <li><a href="/#cach-hoat-dong">Cách hoạt động</a></li>
      <li><a href="/#cap-tai-khoan">Cấp tài khoản</a></li>
      <li><a href="/#hoi-dap">Hỏi đáp</a></li>
${[...pages].map(([id, pg]) => `      <li><a href="/${id}/">${esc(pg.title)}</a></li>`).join("\n")}
      <li><a href="/gioi-thieu.html">Giới thiệu</a></li>
      <li><a href="/app/">Mở ứng dụng</a></li>
    </ul></section>
    <section aria-labelledby="sm-2"><h2 id="sm-2">Bài viết</h2><ul>
      <li><a href="/bai-viet/">Tất cả bài viết</a></li>
${posts.map((p) => `      <li><a href="/bai-viet/${p.slug}/">${esc(p.title)}</a></li>`).join("\n")}
    </ul></section>
    <section aria-labelledby="sm-3"><h2 id="sm-3">Tác giả và thông tin</h2><ul>
${usedAuthors.map((a) => `      <li><a href="/tac-gia/${a.id}/">${esc(a.name)}</a></li>`).join("\n")}
      <li><a href="/privacy.html">Chính sách riêng tư</a></li>
      <li><a href="/terms.html">Điều khoản sử dụng</a></li>
      <li><a href="/bai-viet/rss.xml">RSS bài viết</a></li>
      <li><a href="/sitemap.xml">Sitemap XML</a></li>
    </ul></section>
  </div>
</main>
${FOOT()}`);
}

// ---------- sitemap.xml ----------
{
  const latest = posts[0]?.updated || TODAY;
  const urls = [
    { loc: `${SITE}/`, lastmod: latest > mtime("index.html") ? latest : mtime("index.html"), changefreq: "weekly", priority: "1.0" },
    { loc: `${SITE}/bai-viet/`, lastmod: latest, changefreq: "weekly", priority: "0.8" },
    ...[...pages].map(([id, pg]) => ({ loc: `${SITE}/${id}/`, lastmod: pg.updated, changefreq: "monthly", priority: "0.7" })),
    ...posts.filter((p) => !p.noindex).map((p) => ({ loc: p.url, lastmod: p.updated, changefreq: "monthly", priority: "0.7" })),
    ...usedAuthors.map((a) => ({ loc: authorUrl(a.id), lastmod: latest, changefreq: "monthly", priority: "0.4" })),
    { loc: `${SITE}/gioi-thieu.html`, lastmod: mtime("content/gioi-thieu.html"), changefreq: "yearly", priority: "0.5" },
    { loc: `${SITE}/privacy.html`, lastmod: mtime("content/phap-ly/privacy.html"), changefreq: "yearly", priority: "0.3" },
    { loc: `${SITE}/terms.html`, lastmod: mtime("content/phap-ly/terms.html"), changefreq: "yearly", priority: "0.3" },
    { loc: `${SITE}/so-do-trang.html`, lastmod: TODAY, changefreq: "monthly", priority: "0.2" },
  ];
  writeFile("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`).join("\n")}
</urlset>
`);
  console.log(`[build-site] ${posts.length} bài viết, ${pages.size} trang, ${usedAuthors.length} tác giả, sitemap ${urls.length} URL.`);
  // v11.18: bản sao dữ liệu ĐÃ CÔNG KHAI (bài đã đăng, trang, tác giả, bình luận đã duyệt) — lần build sau dùng khi hosting
  // không phản hồi. Không chứa bản nháp, bài đã ẩn, bình luận chờ duyệt, tin nhắn liên hệ.
  try {
    const pub = (dbPosts || []).filter((x) => x && x.deleted !== true && x.draft !== true)
      .map((x) => { const o = { ...x }; delete o.updatedBy; delete o.updatedByEmail; for (const k of Object.keys(o)) if (o[k]?.toDate) o[k] = o[k].toDate().toISOString(); return o; });
    const snap = {
      generatedAt: new Date().toISOString(),
      posts: pub,
      pages: (dbPages || []).map((x) => ({ id: x.id, title: x.title, description: x.description, body: x.body, updatedAt: isoOf(x.updatedAt) })),
      meta: { authors: { list: dbAuthors || [] }, ...(dbSeo ? { seo: { titleSuffix: SEO.titleSuffix, homeTitle: SEO.homeTitle, homeDescription: SEO.homeDescription, google: SEO.google, bing: SEO.bing, sameAs: SEO.sameAs } } : {}) },
      comments: (dbComments || []).filter((c) => c && (c.status === undefined || c.status === "approved"))
        .map((c) => ({ id: String(c.id), slug: c.slug, name: c.name, content: c.content, reply: c.reply || "", createdAt: isoOf(c.createdAt) })),
    };
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, "_du-lieu-trang.json"), JSON.stringify(snap));
  } catch (e) { console.warn("[build-site] Không ghi được bản sao dữ liệu:", e?.message || e); }
}

// ---------- 6 bài mới nhất trên trang chủ ----------
{
  const idx = process.env.SITE_INDEX ? path.resolve(process.env.SITE_INDEX) : path.join(ROOT, "index.html");
  const src = fs.readFileSync(idx, "utf8");
  const cards = posts.slice(0, 6).map((p) => `<a class="post-card" href="/bai-viet/${p.slug}/"><time datetime="${p.date}">${fmtDate(p.date)}</time><h3>${esc(p.title)}</h3><p>${esc(p.description)}</p></a>`).join("");
  const next = src.replace(/<!--LATEST:start-->[\s\S]*?<!--LATEST:end-->/, `<!--LATEST:start--><div class="posts">${cards}</div><!--LATEST:end-->`);
  let seoNext = next.replace(/<!--SEO:verify-->[\s\S]*?<!--\/SEO:verify-->/, `<!--SEO:verify-->${
    (SEO.google ? `\n<meta name="google-site-verification" content="${esc(String(SEO.google).slice(0, 120))}" />` : "") +
    (SEO.bing ? `\n<meta name="msvalidate.01" content="${esc(String(SEO.bing).slice(0, 120))}" />` : "")}<!--/SEO:verify-->`);
  if (SEO.homeTitle) {
    const t = esc(String(SEO.homeTitle).slice(0, 90));
    seoNext = seoNext.replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${t}$2`).replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${t}$2`);
  }
  if (SEO.homeDescription) {
    const d = esc(String(SEO.homeDescription).slice(0, 200));
    seoNext = seoNext.replace(/(<meta name="description" content=")[^"]*(")/, `$1${d}$2`)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${d}$2`).replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${d}$2`);
  }
  seoNext = seoNext.replace(/("email": "lienhe@medtran\.top")(,\s*"sameAs": \[[^\]]*\])?/, (m, e) => SEO.sameAs.length ? `${e},\n      "sameAs": ${JSON.stringify(SEO.sameAs)}` : e);
  const versioned = versionAssets(seoNext);
  if (versioned !== src) fs.writeFileSync(idx, versioned);
  // trang 404 tĩnh cũng dùng site.css
  const f404 = path.join(PUB, "404.html");
  if (fs.existsSync(f404)) { const t = fs.readFileSync(f404, "utf8"); const v = versionAssets(t); if (v !== t) fs.writeFileSync(f404, v); }
}

// ---------- v12.11: kiểm tra SEO toàn site → /bai-viet/_seo-audit.json (Quản trị → SEO) ----------
try {
  const { runSeoAudit } = await import("./seo-audit.mjs");
  const indexPath = process.env.SITE_INDEX ? path.resolve(process.env.SITE_INDEX) : path.join(ROOT, "index.html");
  const r = runSeoAudit({ PUB, SITE, indexPath, posts: posts.map((p) => ({ url: p.url, keyword: p.keyword || "", noindex: !!p.noindex, updated: p.updated, reviewer: p.reviewer || "" })) });
  console.log(`[build-site] SEO: ${r.summary.pages} trang, điểm TB ${r.summary.avgScore}/100, ${r.summary.high} lỗi cao, ${r.summary.medium} trung bình, ${r.summary.orphans} trang mồ côi.`);
} catch (e) { console.warn(`[build-site] Không chạy được kiểm tra SEO: ${e?.message || e}`); }
