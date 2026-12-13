/**
 * v11.20 (tự host trên cPanel): đọc tệp `.env` cạnh máy chủ nếu có, KHÔNG ghi đè biến đã đặt sẵn
 * (biến đặt trong cPanel → Setup Node.js App → Environment variables luôn được ưu tiên).
 * Hỗ trợ KEY=giá trị, giá trị trong "..." (có \n) hoặc '...'; bỏ dòng trống và dòng bắt đầu bằng #.
 */
import fs from "fs";
import path from "path";

export function appRoot(): string {
  if (process.env.APP_ROOT) return process.env.APP_ROOT;
  const here = typeof __dirname !== "undefined" ? __dirname : process.cwd();
  if (fs.existsSync(path.join(here, "dist", "index.html"))) return here;          // gói hosting: server.cjs cạnh dist/
  if (path.basename(here) === "dist") return path.dirname(here);                  // npm run build: dist/server.cjs
  return process.cwd();
}

function loadDotEnv() {
  const file = path.join(appRoot(), ".env");
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return; }
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let v = m[2];
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"');
    else if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    if (process.env[key] === undefined || process.env[key] === "") process.env[key] = v;
  }
}

loadDotEnv();
