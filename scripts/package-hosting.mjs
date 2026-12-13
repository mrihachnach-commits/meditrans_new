/**
 * v11.20: đóng gói MedTran để chạy trên hosting cPanel có "Setup Node.js App" (không cần Vercel, không cần GitHub).
 *
 *   npm run build:hosting
 *
 * Kết quả: thư mục hosting-app/ — nén thư mục này lại, tải lên hosting rồi giải nén vào thư mục ứng dụng
 * (xem HUONG-DAN-HOSTING-NODE.md). Bên trong:
 *   server.cjs            máy chủ (trang web + toàn bộ /api)
 *   dist/                 trang web đã build
 *   content/, scripts/    để nút "Cập nhật lên web" dựng lại bài viết ngay trên hosting
 *   vercel.json           header bảo mật, chuyển hướng (máy chủ tự đọc)
 *   package.json          chỉ các thư viện máy chủ cần (express, firebase-admin, @google/genai, marked)
 *   .env.mau              mẫu biến môi trường — KHÔNG chứa khoá thật
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "hosting-app");
const DIST = path.join(ROOT, "dist");

if (!fs.existsSync(path.join(DIST, "server.cjs")) || !fs.existsSync(path.join(DIST, "index.html"))) {
  console.error("[package-hosting] Chưa có bản build. Chạy: npm run build:hosting");
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to ?? from), { recursive: true });

// 1) Trang web đã build (bỏ máy chủ ra khỏi dist/)
fs.cpSync(DIST, path.join(OUT, "dist"), {
  recursive: true,
  filter: (src) => !/[\\/]dist[\\/]server\.cjs(\.map)?$/.test(src),
});
// 2) Máy chủ
fs.copyFileSync(path.join(DIST, "server.cjs"), path.join(OUT, "server.cjs"));
// 3) Dựng lại bài viết trên hosting
copy("content");
fs.mkdirSync(path.join(OUT, "scripts"), { recursive: true });
copy("scripts/build-site.mjs");
// 4) Header bảo mật / chuyển hướng
copy("vercel.json");
copy("firebase-applet-config.json"); // cấu hình Firebase công khai (projectId, databaseId…) — không chứa khoá bí mật
copy("HUONG-DAN-HOSTING-NODE.md");

// 5) package.json tối giản cho hosting
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const need = ["express", "firebase-admin", "@google/genai", "marked"];
const deps = {};
for (const n of need) {
  const v = pkg.dependencies?.[n] || pkg.devDependencies?.[n];
  if (!v) { console.error(`[package-hosting] Thiếu phiên bản thư viện ${n} trong package.json`); process.exit(1); }
  deps[n] = v;
}
fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({
  name: "medtran-hosting",
  version: pkg.version,
  private: true,
  description: "MedTran — gói chạy trên hosting cPanel (Setup Node.js App)",
  main: "server.cjs",
  scripts: { start: "node server.cjs", "dung-lai-trang": "node scripts/build-site.mjs" },
  engines: { node: ">=20" },
  dependencies: deps,
}, null, 2) + "\n");

// 6) Mẫu biến môi trường (không chứa khoá)
fs.writeFileSync(path.join(OUT, ".env.mau"), `# MedTran — biến môi trường khi tự host trên cPanel
# Đổi tên tệp này thành ".env" rồi điền giá trị (hoặc nhập từng biến trong cPanel → Setup Node.js App → Environment variables).
# KHÔNG gửi tệp .env cho ai và không để trong public_html.

NODE_ENV=production
SELF_HOSTED=1

# Firebase Admin (Service Account) — chép từ Vercel → Settings → Environment Variables
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----\\n"

# Máy chủ MySQL trên hosting (api.medtran.top) — chép từ Vercel
VITE_TRANSLATION_API_URL=https://api.medtran.top/index.php
TRANSLATION_API_SERVER_SECRET=
TRANSLATION_API_PURGE_SECRET=

# Kho key hệ thống (chép từ Vercel nếu có đặt)
SYSTEM_AI_DEFAULT_MODEL=gpt-4.1-mini
SYSTEM_AI_RATE_PER_MIN=120
SYSTEM_AI_MAX_CONCURRENT=6
SYSTEM_AI_DAILY_TOKENS=5000000
# SYSTEM_AI_BASE_URL=
# SYSTEM_AI_ALLOWED_MODELS=
# SYSTEM_AI_HTTP_REFERER=
# RATE_LIMIT_SALT=
`);

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`[package-hosting] Xong: hosting-app/ (${(size(OUT) / 1048576).toFixed(1)} MB). Nén thư mục này rồi tải lên hosting — xem HUONG-DAN-HOSTING-NODE.md.`);
