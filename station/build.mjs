// v19.2: đóng gói Trạm MB ở nhà → tram-mb/ (và tram-mb.zip nếu có lệnh zip).
// Chạy:  node station/build.mjs        (cần npm install trước để có esbuild và onnxruntime-web)
import { build } from "esbuild";
import { mkdirSync, rmSync, copyFileSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const MIT_ORT = `MIT License\n\nCopyright (c) Microsoft Corporation\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n`;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "tram-mb");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "node_modules", "onnxruntime-web", "dist"), { recursive: true });

await build({
  entryPoints: [join(root, "station", "main.ts")],
  outfile: join(out, "tram.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node20",
  external: ["onnxruntime-web"],
  // pngjs/jpeg-js là CommonJS: cho phép require() các mô-đun có sẵn của Node trong tệp .mjs
  banner: { js: "// MedTran - Trạm MB ở nhà (v19.3). Mã nguồn: station/main.ts. Đóng gói bằng esbuild.\nimport { createRequire as __mtRequire } from 'node:module'; const require = __mtRequire(import.meta.url);" },
  legalComments: "eof", logLevel: "warning",
});

// onnxruntime-web: chỉ 3 tệp cần cho Node (bộ đọc captcha), kèm giấy phép MIT
const ort = join(root, "node_modules", "onnxruntime-web");
const ortVer = JSON.parse(readFileSync(join(ort, "package.json"), "utf8")).version;
for (const f of ["ort.node.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) copyFileSync(join(ort, "dist", f), join(out, "node_modules", "onnxruntime-web", "dist", f));
writeFileSync(join(out, "node_modules", "onnxruntime-web", "LICENSE"), existsSync(join(ort, "LICENSE")) ? readFileSync(join(ort, "LICENSE")) : MIT_ORT);
writeFileSync(join(out, "node_modules", "onnxruntime-web", "package.json"), JSON.stringify({
  name: "onnxruntime-web", version: ortVer, license: "MIT", type: "module",
  exports: { ".": { node: "./dist/ort.node.min.mjs", default: "./dist/ort.node.min.mjs" } },
}, null, 2));

// onnxruntime-web cần onnxruntime-common (bản ESM, bỏ tệp .map / .d.ts)
const common = join(root, "node_modules", "onnxruntime-common");
mkdirSync(join(out, "node_modules", "onnxruntime-common", "dist", "esm"), { recursive: true });
for (const f of readdirSync(join(common, "dist", "esm"))) if (/\.js$|^package\.json$/.test(f)) copyFileSync(join(common, "dist", "esm", f), join(out, "node_modules", "onnxruntime-common", "dist", "esm", f));
writeFileSync(join(out, "node_modules", "onnxruntime-common", "LICENSE"), existsSync(join(common, "LICENSE")) ? readFileSync(join(common, "LICENSE")) : MIT_ORT);
writeFileSync(join(out, "node_modules", "onnxruntime-common", "package.json"), JSON.stringify({
  name: "onnxruntime-common", version: JSON.parse(readFileSync(join(common, "package.json"), "utf8")).version, license: "MIT", type: "module",
  exports: { import: "./dist/esm/index.js", default: "./dist/esm/index.js" },
}, null, 2));

// tệp cài cho Windows: .ps1/.txt UTF-8 có BOM (PowerShell 5.1 và Notepad đọc đúng tiếng Việt), xuống dòng kiểu Windows
const crlf = (s) => s.replace(/\r?\n/g, "\r\n");
for (const f of ["cai-dat.ps1", "kiem-tra.ps1", "go-cai-dat.ps1", "DOC-TRUOC.txt"]) writeFileSync(join(out, f), "\uFEFF" + crlf(readFileSync(join(root, "station", "windows", f), "utf8").replace(/^\uFEFF/, "")));
for (const f of ["cai-dat.bat", "kiem-tra.bat", "go-cai-dat.bat"]) writeFileSync(join(out, f), crlf(readFileSync(join(root, "station", "windows", f), "utf8")));
// hướng dẫn đầy đủ (Markdown đọc được bằng Notepad)
writeFileSync(join(out, "HUONG-DAN-TRAM-MB.txt"), "\uFEFF" + crlf(readFileSync(join(root, "HUONG-DAN-TRAM-MB.md"), "utf8")));
for (const f of ["LICENSE-mbbank.txt", "LICENSE-mb-capcha-ocr.txt"]) copyFileSync(join(root, "lib", "pay", "mbbank", f), join(out, f));

try {
  rmSync(join(root, "tram-mb.zip"), { force: true });
  execFileSync("zip", ["-q", "-r", "-X", join(root, "tram-mb.zip"), "tram-mb"], { cwd: root });
  // bản để tải từ trang Quản trị → Ngân hàng tự động (máy ở nhà mở web MedTran rồi bấm Tải)
  copyFileSync(join(root, "tram-mb.zip"), join(root, "public", "tram-mb.zip"));
  console.log("Đã tạo tram-mb/, tram-mb.zip và public/tram-mb.zip");
} catch { console.log("Đã tạo tram-mb/ (không có lệnh zip: tự nén thư mục tram-mb)"); }
