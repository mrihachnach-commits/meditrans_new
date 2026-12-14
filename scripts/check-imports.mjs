// v12.0.1: Vercel chạy api/ và lib/ dạng ES module ("type": "module") — mọi import tương đối trong các tệp máy chủ dùng tới
// (api/, lib/ và các tệp src/ mà chúng import) PHẢI có đuôi .js; thiếu đuôi thì function sập khi khởi động (lỗi 500 trống).
import fs from "node:fs";
import path from "node:path";
const ROOT = process.cwd();
const RE = /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s+['"](\.{1,2}\/[^'"]+)['"]/g;
const bad = [];
const seen = new Set();
const resolve = (from, spec) => {
  const base = path.resolve(path.dirname(from), spec.replace(/\.js$/, ""));
  for (const ext of [".ts", ".tsx", ".js", "/index.ts", "/index.js"]) if (fs.existsSync(base + ext)) return base + ext;
  return fs.existsSync(path.resolve(path.dirname(from), spec)) ? path.resolve(path.dirname(from), spec) : null;
};
const visit = (file) => {
  if (seen.has(file) || file.endsWith(".d.ts")) return;
  seen.add(file);
  const src = fs.readFileSync(file, "utf8");
  for (const m of src.matchAll(RE)) {
    const spec = m[1] || m[2];
    if (!/\.(js|mjs|cjs|json)$/.test(spec)) bad.push(`${path.relative(ROOT, file)}  →  ${spec}`);
    const next = resolve(file, spec);
    if (next && /\.(ts|js|mjs)$/.test(next)) visit(next);
  }
};
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|js|mjs)$/.test(e.name)) visit(p);
  }
};
["api", "lib"].forEach((r) => fs.existsSync(r) && walk(path.join(ROOT, r)));
if (bad.length) {
  console.error("[check-imports] Import thiếu đuôi .js trong mã máy chủ (sẽ lỗi 500 trên Vercel):\n  " + bad.join("\n  "));
  process.exit(1);
}
console.log(`[check-imports] ${seen.size} tệp máy chủ: import hợp lệ.`);
