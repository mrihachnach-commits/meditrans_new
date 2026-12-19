import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import { netError, serverRegion } from "./net.js";

/**
 * v18: đọc mã captcha đăng nhập MB Bank.
 *
 * Model nhận dạng: mb_capcha_ocr 0.1.6 (The DT, giấy phép MIT) — đúng model mà thư viện mbbank (CookieGMVN) dùng.
 * Thư viện gốc chạy model bằng onnxruntime-node (~560 MB) và sharp, vượt giới hạn 250 MB của một hàm Vercel,
 * nên ở đây chạy cùng model bằng onnxruntime-web (WebAssembly) và tự xử lý ảnh theo đúng cách bản Python
 * gốc lúc huấn luyện: chuyển xám kiểu PIL "L", thu về 160×50 bằng bicubic của PIL, chia 255.
 *
 * Model (~47 MB) không nằm trong mã nguồn: lần đầu hàm chạy sẽ tải gói cố định 0.1.6 từ PyPI, kiểm mã băm
 * SHA-256 rồi giữ ở /tmp và trong bộ nhớ cho các lần sau. Muốn tự đặt model ở chỗ khác: biến môi trường
 * MBBANK_OCR_MODEL_URL (tệp .onnx hoặc .whl) — mã băm vẫn phải khớp, trừ khi đặt thêm MBBANK_OCR_MODEL_SHA256.
 */

const WHEEL_URL = "https://files.pythonhosted.org/packages/47/dc/be895a61ab3a4397fae78dafed3fc5d069addad293f980a080aca3be6960/mb_capcha_ocr-0.1.6-py3-none-any.whl";
const MODEL_SHA256 = "02fe22e674b7cc0c7cce7108217d13679173c0fbc46c0e20c165c3a362e73694";
const CHARS = (() => { const c: string[] = []; for (let i = 0; i < 10; i++) c.push(String(i)); for (let i = 97; i <= 122; i++) c.push(String.fromCharCode(i)); for (let i = 65; i <= 90; i++) c.push(String.fromCharCode(i)); return c.sort(); })();
export const OCR_W = 160, OCR_H = 50;

/* ------------------------------ xử lý ảnh giống PIL ------------------------------ */

/** Giải mã PNG/JPEG → RGBA */
export function decodeImage(buf: Buffer): { width: number; height: number; data: Uint8Array } {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) {
    const p = PNG.sync.read(buf);
    return { width: p.width, height: p.height, data: p.data };
  }
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) {
    const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 64 });
    return { width: j.width, height: j.height, data: j.data };
  }
  throw new Error("Ảnh captcha không phải PNG/JPEG");
}

/** RGBA → xám 8 bit, đúng công thức PIL convert("L") (bỏ kênh alpha) */
export function toGrayPIL(img: { width: number; height: number; data: Uint8Array }): Uint8Array {
  const n = img.width * img.height, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = img.data[i * 4], g = img.data[i * 4 + 1], b = img.data[i * 4 + 2];
    out[i] = (r * 19595 + g * 38470 + b * 7471 + 0x8000) >>> 16;
  }
  return out;
}

const bicubic = (x: number) => {
  const a = -0.5; x = Math.abs(x);
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
};
const PRECISION_BITS = 32 - 8 - 2;

/** Hệ số lọc theo một trục, như ImagingResample của PIL (bicubic, có khử răng cưa khi thu nhỏ) */
function coeffs(inSize: number, outSize: number) {
  const scale = inSize / outSize, filterscale = Math.max(scale, 1), support = 2 * filterscale, ss = 1 / filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds: number[] = [], kk: number[][] = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5); if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5); if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    const k: number[] = []; let ww = 0;
    for (let x = 0; x < xmax; x++) { const w = bicubic((x + xmin - center + 0.5) * ss); k.push(w); ww += w; }
    const ki = k.map(w => { const v = ww !== 0 ? w / ww : 0; return v < 0 ? Math.trunc(v * (1 << PRECISION_BITS) - 0.5) : Math.trunc(v * (1 << PRECISION_BITS) + 0.5); });
    bounds.push(xmin, xmax); kk.push(ki);
  }
  return { bounds, kk, ksize };
}
const clip8 = (v: number) => { const x = Math.floor(v / (1 << PRECISION_BITS)); return x < 0 ? 0 : x > 255 ? 255 : x; };

/** Thu ảnh xám về outW×outH bằng bicubic giống Image.resize của PIL (ngang trước, dọc sau, làm tròn 8 bit giữa hai lượt) */
export function resizePIL(src: Uint8Array, w: number, h: number, outW: number, outH: number): Uint8Array {
  let cur = src, cw = w;
  if (outW !== w) {
    const { bounds, kk } = coeffs(w, outW);
    const tmp = new Uint8Array(outW * h);
    for (let y = 0; y < h; y++) for (let xx = 0; xx < outW; xx++) {
      const xmin = bounds[xx * 2], xmax = bounds[xx * 2 + 1], k = kk[xx];
      let ss0 = 1 << (PRECISION_BITS - 1);
      for (let x = 0; x < xmax; x++) ss0 += src[y * w + x + xmin] * k[x];
      tmp[y * outW + xx] = clip8(ss0);
    }
    cur = tmp; cw = outW;
  }
  if (outH !== h) {
    const { bounds, kk } = coeffs(h, outH);
    const out = new Uint8Array(cw * outH);
    for (let yy = 0; yy < outH; yy++) {
      const ymin = bounds[yy * 2], ymax = bounds[yy * 2 + 1], k = kk[yy];
      for (let x = 0; x < cw; x++) {
        let ss0 = 1 << (PRECISION_BITS - 1);
        for (let y = 0; y < ymax; y++) ss0 += cur[(y + ymin) * cw + x] * k[y];
        out[yy * cw + x] = clip8(ss0);
      }
    }
    cur = out;
  }
  return cur;
}

/** Ảnh captcha → tensor [1,1,50,160] (giá trị 0..1) */
export function captchaTensorData(buf: Buffer): Float32Array {
  const img = decodeImage(buf);
  const g = resizePIL(toGrayPIL(img), img.width, img.height, OCR_W, OCR_H);
  const f = new Float32Array(g.length);
  for (let i = 0; i < g.length; i++) f[i] = g[i] / 255;
  return f;
}

/* ------------------------------ model ------------------------------ */

let sessionP: Promise<any> | null = null;

async function loadModelBytes(timeoutMs: number): Promise<Uint8Array> {
  const want = String(process.env.MBBANK_OCR_MODEL_SHA256 || MODEL_SHA256).toLowerCase();
  // v19.2: trạm ở nhà giữ model cạnh chương trình (MBBANK_OCR_CACHE_DIR), khỏi tải lại mỗi lần khởi động máy
  const cache = join(String(process.env.MBBANK_OCR_CACHE_DIR || "") || tmpdir(), `mb-captcha-${want.slice(0, 16)}.onnx`);
  const ok = (b: Uint8Array) => createHash("sha256").update(b).digest("hex") === want;
  if (existsSync(cache)) { const b = readFileSync(cache); if (ok(b)) return b; }
  const url = String(process.env.MBBANK_OCR_MODEL_URL || WHEEL_URL);
  let r: Response;
  // v19.1: lỗi mạng ghi rõ là bước tải model (lần chạy đầu của mỗi máy chủ mới, khoảng 2 MB từ PyPI)
  try { r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e: any) {
    const n = netError(e, "tải model đọc captcha", timeoutMs);
    const where = serverRegion() ? ` (máy chủ Vercel đang chạy ở ${serverRegion()})` : "";
    const msg = n.code === "TIMEOUT" ? `Tải model đọc captcha quá ${Math.round(timeoutMs / 1000)} giây${where}.` : `Không tải được model đọc captcha${where}: ${String(e?.message || e).slice(0, 80)}`;
    throw Object.assign(new Error(msg), { code: "MODEL" });
  }
  if (!r.ok) throw Object.assign(new Error(`Không tải được model captcha (HTTP ${r.status})`), { code: "MODEL" });
  let bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) { // gói .whl (zip) → lấy model.onnx
    const files = unzipSync(bytes, { filter: f => f.name.endsWith("model.onnx") });
    const name = Object.keys(files)[0];
    if (!name) throw new Error("Gói model captcha không có model.onnx");
    bytes = files[name];
  }
  if (!ok(bytes)) throw new Error("Model captcha tải về không đúng mã băm, đã bỏ.");
  try { writeFileSync(cache, bytes); } catch { /* /tmp đầy thì chỉ giữ trong bộ nhớ */ }
  return bytes;
}

async function getSession(timeoutMs: number) {
  if (!sessionP) {
    sessionP = (async () => {
      const ort: any = await import("onnxruntime-web");
      ort.env.wasm.numThreads = 1; // hàm Vercel 1 vCPU; tránh worker
      ort.env.logLevel = "error";
      const bytes = await loadModelBytes(timeoutMs);
      return { ort, session: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] }) };
    })().catch(e => { sessionP = null; throw e; });
  }
  return sessionP;
}

/** Đọc captcha: trả 6 ký tự, hoặc null nếu model không chắc (sai độ dài) */
export async function solveCaptcha(buf: Buffer, timeoutMs = 45_000): Promise<string | null> {
  const { ort, session } = await getSession(timeoutMs);
  const data = captchaTensorData(buf);
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", data, [1, 1, OCR_H, OCR_W]) });
  const t: any = Object.values(out)[0];
  const [, seq, cls] = t.dims as number[];
  let text = "";
  for (let s = 0; s < seq; s++) {
    let best = 0, bv = -Infinity;
    for (let c = 0; c < cls; c++) { const v = t.data[s * cls + c]; if (v > bv) { bv = v; best = c; } }
    if (best >= 0 && best < CHARS.length) text += CHARS[best];
  }
  return text.length === 6 ? text : null;
}
