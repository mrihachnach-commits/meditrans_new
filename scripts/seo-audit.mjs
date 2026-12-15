/**
 * v12.11: Kiểm tra SEO toàn site sau khi dựng trang tĩnh (chạy cuối scripts/build-site.mjs).
 * Đọc mọi URL trong sitemap.xml (cộng trang chủ), phân tích HTML đã dựng và ghi /bai-viet/_seo-audit.json
 * để Quản trị → SEO hiển thị. Tiêu chí theo Google Search Central (title/meta/H1/canonical/ảnh/link nội bộ/schema)
 * và chuẩn nội dung YMYL (tác giả, ngày cập nhật, nguồn tham khảo). Không gọi mạng, không cần thư viện ngoài.
 */
import fs from "node:fs";
import path from "node:path";

const decode = (s) => String(s || "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
const text = (html) => decode(String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag); return m ? decode(m[1]) : null; };
const GENERIC_ANCHORS = ["xem them", "tai day", "bam vao day", "click", "click here", "nhan vao day", "doc them", "o day", "link"];

function fileForPath(pub, indexPath, p) {
  if (p === "/" || p === "") return indexPath;
  const clean = decodeURIComponent(p.split("#")[0].split("?")[0]);
  const cands = [path.join(pub, clean), path.join(pub, clean, "index.html"), path.join(pub, clean.replace(/\/$/, "") + ".html")];
  return cands.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
}

export function runSeoAudit({ PUB, SITE, indexPath, posts = [] }) {
  const sm = fs.readFileSync(path.join(PUB, "sitemap.xml"), "utf8");
  const urls = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  // bài viết ẩn khỏi Google (noindex) không có trong sitemap — vẫn kiểm tra
  for (const p of posts) if (p.noindex && !urls.includes(p.url)) urls.push(p.url);
  const postByUrl = new Map(posts.map((p) => [p.url, p]));
  const pages = [];
  const inbound = new Map(); // đường dẫn → số trang khác trỏ tới (trong nội dung chính)

  for (const url of urls) {
    const rel = url.replace(SITE, "") || "/";
    const file = fileForPath(PUB, indexPath, rel);
    if (!file) { pages.push({ url, path: rel, missing: true, score: 0, issues: [{ level: "high", msg: "Trang có trong sitemap nhưng không có tệp HTML" }] }); continue; }
    const html = fs.readFileSync(file, "utf8");
    const headHtml = (/<head[\s\S]*?<\/head>/i.exec(html) || [""])[0];
    const mainHtml = (/<main[\s\S]*?<\/main>/i.exec(html) || [html])[0];
    const title = decode((/<title>([\s\S]*?)<\/title>/i.exec(headHtml) || [])[1] || "").trim();
    const desc = attr((/<meta\s+name="description"[^>]*>/i.exec(headHtml) || [""])[0], "content") || "";
    const canonical = attr((/<link\s+rel="canonical"[^>]*>/i.exec(headHtml) || [""])[0], "href") || "";
    const robots = attr((/<meta\s+name="robots"[^>]*>/i.exec(headHtml) || [""])[0], "content") || "";
    const ogImage = attr((/<meta\s+property="og:image"[^>]*>/i.exec(headHtml) || [""])[0], "content") || "";
    const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => text(m[1]));
    const h2s = [...mainHtml.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => text(m[1]));
    const words = text(mainHtml).split(" ").filter(Boolean).length;
    const imgs = [...mainHtml.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
    const imgsNoAlt = imgs.filter((t) => attr(t, "alt") === null).length;
    const imgsNoSize = imgs.filter((t) => !attr(t, "width") || !attr(t, "height")).length;
    const schemaTypes = new Set();
    let schemaError = false;
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
      try {
        const j = JSON.parse(m[1]);
        const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === "object") { if (o["@type"]) [].concat(o["@type"]).forEach((t) => schemaTypes.add(t)); Object.values(o).forEach(walk); } };
        walk(j);
      } catch { schemaError = true; }
    }
    const links = [...mainHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({ href: attr(m[1], "href") || "", anchor: text(m[2]) }));
    const internal = links.filter((l) => l.href.startsWith("/") && !l.href.startsWith("//") || l.href.startsWith(SITE));
    const internalPaths = new Set();
    const broken = [];
    for (const l of internal) {
      const p = l.href.replace(SITE, "").split("#")[0].split("?")[0] || "/";
      if (p.startsWith("/app")) continue;
      if (p === rel) continue;
      internalPaths.add(p);
      if (!fileForPath(PUB, indexPath, p)) broken.push(l.href);
    }
    for (const p of internalPaths) inbound.set(p, (inbound.get(p) || 0) + 1);
    const generic = internal.concat(links.filter((l) => /^https?:/.test(l.href))).filter((l) => GENERIC_ANCHORS.includes(fold(l.anchor).replace(/[^a-z ]/g, "").trim())).map((l) => l.anchor);
    const external = links.filter((l) => /^https?:\/\//.test(l.href) && !l.href.startsWith(SITE)).length;

    const post = postByUrl.get(url);
    const issues = [];
    const add = (level, msg) => issues.push({ level, msg });
    if (!title) add("high", "Thiếu thẻ title");
    else if (title.length > 65) add("medium", `Title dài ${title.length} ký tự, có thể bị cắt trên Google (nên 50–60)`);
    else if (title.length < 25) add("low", `Title ngắn ${title.length} ký tự, nên mô tả cụ thể hơn`);
    if (!desc) add("high", "Thiếu meta description");
    else if (desc.length > 165) add("low", `Mô tả dài ${desc.length} ký tự (nên 120–155)`);
    else if (desc.length < 70) add("medium", `Mô tả ngắn ${desc.length} ký tự (nên 120–155)`);
    if (h1s.length !== 1) add("high", `Có ${h1s.length} thẻ H1 (cần đúng 1)`);
    if (!canonical) add("high", "Thiếu canonical");
    else if (canonical !== url) add("medium", `Canonical trỏ tới ${canonical}`);
    if (/noindex/i.test(robots)) add("info", "Trang đang ẩn khỏi Google (noindex)");
    if (!ogImage) add("low", "Thiếu ảnh chia sẻ (og:image)");
    if (schemaError) add("high", "Dữ liệu có cấu trúc (JSON-LD) lỗi cú pháp");
    if (!schemaTypes.size) add("medium", "Chưa có dữ liệu có cấu trúc (JSON-LD)");
    if (imgsNoAlt) add("medium", `${imgsNoAlt} ảnh thiếu alt`);
    if (imgsNoSize) add("low", `${imgsNoSize} ảnh thiếu width/height (dễ xô lệch bố cục)`);
    if (broken.length) add("high", `${broken.length} liên kết nội bộ gãy: ${[...new Set(broken)].slice(0, 3).join(", ")}`);
    if (generic.length) add("low", `Anchor chung chung: "${generic.slice(0, 3).join('", "')}"`);

    if (post) {
      // chỉ tính phần thân bài (div.prose), không tính khối liên quan / chia sẻ / tác giả
      const bodyHtml = (/<div class="prose"[^>]*>([\s\S]*?)<\/div>\s*<p class="disclaimer/i.exec(mainHtml) || /<div class="prose"[^>]*>([\s\S]*?)<div class="share/i.exec(mainHtml) || [mainHtml, mainHtml])[1];
      const bodyLinks = [...bodyHtml.matchAll(/<a\b([^>]*)>/gi)].map((m) => attr(m[1], "href") || "");
      const bodyPosts = new Set(bodyLinks.filter((h) => /^(\/|https:\/\/www\.medtran\.top\/)bai-viet\/[a-z0-9-]+\//.test(h.replace(SITE, ""))).map((h) => h.replace(SITE, "").split("#")[0]));
      bodyPosts.delete(rel);
      const bodyExternal = bodyLinks.filter((h) => /^https?:\/\//.test(h) && !h.startsWith(SITE)).length;
      const bodyWords = text(bodyHtml).split(" ").filter(Boolean).length;
      if (bodyWords < 500) add("medium", `Thân bài ngắn (${bodyWords} từ), cân nhắc bổ sung nội dung hữu ích`);
      if (h2s.length < 2) add("medium", "Bài có ít hơn 2 tiêu đề H2");
      if (bodyPosts.size < 2) add("medium", `Thân bài chỉ có ${bodyPosts.size} liên kết sang bài viết khác (nên 2–5)`);
      if (!post.reviewer) add("low", "Chưa có người thẩm định chuyên môn (YMYL)");
      if (bodyExternal === 0 && !/tài liệu tham khảo/i.test(text(bodyHtml))) add("low", "Chưa có nguồn tham khảo bên ngoài (hướng dẫn, PubMed…)");
      if (post.updated) {
        const age = (Date.now() - Date.parse(post.updated)) / 86400000;
        if (age > 365) add("medium", `Đã ${Math.floor(age / 30)} tháng chưa cập nhật (nên rà soát mỗi 12 tháng)`);
      }
      const kw = fold(post.keyword || "").trim();
      if (!kw) add("low", "Chưa đặt từ khoá chính");
      else {
        const first = fold(text((/<div class="prose"[^>]*>([\s\S]*?)<\/p>/i.exec(mainHtml) || /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(mainHtml) || [])[1] || "")).slice(0, 600);
        if (!fold(title).includes(kw)) add("medium", "Từ khoá chính không có trong title");
        if (!fold(desc).includes(kw)) add("low", "Từ khoá chính không có trong mô tả");
        if (!fold(h2s.join(" ")).includes(kw) && !fold(h1s.join(" ")).includes(kw)) add("low", "Từ khoá chính không có trong tiêu đề H1/H2");
        if (!first.includes(kw)) add("low", "Từ khoá chính chưa xuất hiện ở đoạn đầu");
        if (!rel.includes(kw.replace(/\s+/g, "-"))) add("info", "Đường dẫn không chứa từ khoá chính (không cần đổi nếu bài đã đăng)");
      }
    }

    pages.push({
      url, path: rel, type: post ? "post" : rel === "/" ? "home" : "page",
      title, titleLen: title.length, description: desc, descLen: desc.length, h1: h1s[0] || "", h1Count: h1s.length, h2Count: h2s.length,
      words, images: imgs.length, imgsNoAlt, internalOut: internalPaths.size, external, schema: [...schemaTypes].sort(),
      keyword: post?.keyword || "", noindex: /noindex/i.test(robots), updated: post?.updated || "", issues,
    });
  }

  // liên kết đến: trang không có trang nào khác trỏ tới (trong nội dung chính) = trang mồ côi
  for (const pg of pages) {
    if (pg.missing) continue;
    pg.internalIn = inbound.get(pg.path) || 0;
    if (pg.type !== "home" && pg.path !== "/so-do-trang.html" && pg.internalIn === 0) pg.issues.push({ level: "medium", msg: "Trang mồ côi: chưa có trang nào khác liên kết tới trong nội dung" });
  }
  const W = { high: 15, medium: 6, low: 2, info: 0 };
  for (const pg of pages) {
    if (pg.missing) continue;
    pg.score = Math.max(0, 100 - pg.issues.reduce((s, i) => s + (W[i.level] || 0), 0));
  }
  // trùng title / mô tả giữa các trang
  const dup = (key, label) => {
    const m = new Map();
    for (const pg of pages) if (pg[key]) m.set(pg[key], [...(m.get(pg[key]) || []), pg]);
    for (const [, list] of m) if (list.length > 1) for (const pg of list) { pg.issues.push({ level: "medium", msg: `${label} trùng với ${list.length - 1} trang khác` }); pg.score = Math.max(0, pg.score - 6); }
  };
  dup("title", "Title"); dup("description", "Mô tả");

  const count = (lv) => pages.reduce((s, p) => s + p.issues.filter((i) => i.level === lv).length, 0);
  const report = {
    generatedAt: new Date().toISOString(),
    site: SITE,
    summary: {
      pages: pages.length,
      avgScore: Math.round(pages.reduce((s, p) => s + (p.score || 0), 0) / Math.max(1, pages.length)),
      high: count("high"), medium: count("medium"), low: count("low"),
      orphans: pages.filter((p) => p.type !== "home" && p.path !== "/so-do-trang.html" && p.internalIn === 0).length,
      posts: pages.filter((p) => p.type === "post").length,
    },
    pages: pages.sort((a, b) => (a.score ?? 0) - (b.score ?? 0)),
  };
  fs.mkdirSync(path.join(PUB, "bai-viet"), { recursive: true });
  fs.writeFileSync(path.join(PUB, "bai-viet", "_seo-audit.json"), JSON.stringify(report));
  return report;
}
