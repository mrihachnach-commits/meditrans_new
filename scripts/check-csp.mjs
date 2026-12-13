// v11.18: kiểm tra sau build — mọi script nội tuyến / thuộc tính on…= trong dist/*.html phải có mã băm trong CSP (vercel.json).
// Thiếu → dừng build (nếu không, trình duyệt sẽ chặn đoạn mã đó trên web thật).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const csp = (JSON.parse(fs.readFileSync("vercel.json", "utf8")).headers || [])
  .find((h) => h.source === "/((?!__/).*)")?.headers?.find((x) => x.key === "Content-Security-Policy")?.value || "";
if (!csp) { console.error("[check-csp] Không thấy CSP cho trang MedTran trong vercel.json"); process.exit(1); }
const hash = (s) => `'sha256-${crypto.createHash("sha256").update(s, "utf8").digest("base64")}'`;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".html") ? [path.join(d, e.name)] : []);
const missing = new Map();
for (const f of walk("dist")) {
  const s = fs.readFileSync(f, "utf8");
  for (const m of s.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/ld\+json|application\/json/.test(m[1])) continue;
    const h = hash(m[2]); if (!csp.includes(h)) missing.set(h, f);
  }
  for (const m of s.matchAll(/\son[a-z]+="([^"]*)"/g)) {
    const h = hash(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")); if (!csp.includes(h)) missing.set(h, `${f} (on…="${m[1]}")`);
  }
}
if (missing.size) {
  console.error("[check-csp] Mã nội tuyến chưa có trong CSP (vercel.json, script-src):");
  for (const [h, f] of missing) console.error(`  ${h}  ← ${f}`);
  process.exit(1);
}
console.log("[check-csp] CSP khớp mọi script nội tuyến.");
