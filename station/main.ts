import { hostname } from "node:os";
import { readFileSync, writeFileSync, appendFileSync, statSync, renameSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MbClient } from "../lib/pay/mbbank/client.js";
import { unwrapForStation } from "../lib/pay/mbbank/stationWrap.js";
import { extractCodes } from "../lib/pay/codeScan.js";

/**
 * v19.2: TRẠM MB Ở NHÀ — chạy trên một máy Windows (hoặc máy bất kỳ có Node.js 20+) dùng mạng gia đình.
 *
 * MB Bank chặn địa chỉ máy chủ (Vercel, hosting), nhưng mạng nhà thì vào được như trình duyệt bình thường.
 * Mỗi 60 giây trạm hỏi MedTran "có đơn nào đang chờ tiền không". Có thì trạm đăng nhập MB qua mạng nhà (cùng giao thức của
 * thư viện mbbank như máy chủ v18–v19), đọc lịch sử tiền vào, gửi các giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ
 * về MedTran để đối soát và tự duyệt như v19. Giao dịch riêng khác của anh không gửi đi (chỉ gửi số lượng).
 *
 *  - Chỉ gọi ra ngoài (HTTPS tới MedTran và MB), không mở cổng, không cần IP tĩnh.
 *  - config.json chỉ có địa chỉ MedTran và mã trạm. Tên đăng nhập / mật khẩu MB nhập trên web; MedTran gửi xuống dạng
 *    mã hoá (khoá suy ra từ mã trạm), trạm giải mã trong bộ nhớ khi cần, không ghi ra ổ đĩa, không ghi vào nhật ký.
 *  - MB từ chối đăng nhập → báo MedTran; MedTran tạm dừng hẳn (tránh MB khoá tài khoản) cho tới khi anh sửa ở Quản trị.
 *  - Lỗi mạng / MB chậm: đợi lâu dần (1, 2, 4… tối đa 15 phút) rồi thử lại.
 *
 * Cách chạy:  node tram.mjs            chạy mãi (Task Scheduler gọi lúc Windows khởi động)
 *             node tram.mjs --test     hỏi MedTran một lần, in kết quả dễ hiểu rồi thoát (dùng khi cài)
 *             node tram.mjs --once     chạy đúng một vòng rồi thoát
 */

export const VERSION = "19.3.0";

const HERE = (() => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return process.cwd(); } })();
const argv = process.argv.slice(2);
const flag = (f: string) => argv.includes(f);
const argVal = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };

const DIR = resolve(argVal("--dir") || HERE);
const DATA = join(DIR, "du-lieu");
try { mkdirSync(DATA, { recursive: true }); } catch { /* ổ chỉ đọc: vẫn chạy, chỉ không giữ model */ }
process.env.MBBANK_OCR_CACHE_DIR ||= DATA;
const LOG = join(DIR, "nhat-ky.txt");
const PIDFILE = join(DATA, "dang-chay.txt");

/* ------------------------------ nhật ký ------------------------------ */

const vnTime = (t = Date.now()) => { const d = new Date(t + 7 * 3600_000).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 19)}`; };
const vnDate = (t: number) => { const d = new Date(t + 7 * 3600_000); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`; };
let quiet = false;
// v19.3: cửa sổ cmd của Windows thường vỡ chữ có dấu (bảng mã, phông chữ) → in ra màn hình thì bỏ dấu;
// nhat-ky.txt vẫn ghi đủ dấu (UTF-8).
export const noDau = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/·/g, "-")
  .replace(/[→⇒]/g, "->").replace(/…/g, "...").replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x00-\x7e]/g, "?");
const say = (s: string) => console.log(noDau(s));
export function log(msg: string) {
  const line = `[${vnTime()}] ${msg}`;
  if (!quiet) say(line);
  try {
    if (existsSync(LOG) && statSync(LOG).size > 1_000_000) renameSync(LOG, join(DIR, "nhat-ky-cu.txt")); // giữ tối đa ~2 MB
    appendFileSync(LOG, line + "\r\n", "utf8");
  } catch { /* không ghi được nhật ký thì bỏ qua */ }
}

/* ------------------------------ cấu hình ------------------------------ */

export interface StationConfig { server: string; key: string }
export function loadConfig(): StationConfig {
  const file = resolve(argVal("--config") || join(DIR, "config.json"));
  let c: any = {};
  if (existsSync(file)) {
    try { c = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
    catch { throw new Error(`Tệp ${file} hỏng (không phải JSON). Chạy lại cai-dat.bat để tạo lại.`); }
  }
  const server = String(process.env.MEDTRAN_SERVER || c.server || "https://www.medtran.top").trim().replace(/\/+$/, "");
  const key = String(process.env.MEDTRAN_STATION_KEY || c.key || "").trim();
  if (!/^https:\/\/[^\s/]+/i.test(server) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(server)) throw new Error(`Địa chỉ MedTran "${server}" không đúng (phải bắt đầu bằng https://).`);
  if (!/^tram_[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error("Chưa có mã trạm (hoặc dán thiếu). Lấy mã ở Quản trị → Ngân hàng tự động → MB Bank, rồi chạy lại cai-dat.bat.");
  return { server, key };
}

/* ------------------------------ gọi MedTran ------------------------------ */

export class ServerError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; this.name = "ServerError"; } }

async function callServer(cfg: StationConfig, body: any): Promise<any> {
  let r: Response;
  try {
    r = await fetch(`${cfg.server}/api/bank`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Station ${cfg.key}`, "User-Agent": `MedTran-Tram/${VERSION}` },
      body: JSON.stringify({ ...body, version: VERSION, host: hostname().slice(0, 60) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e: any) {
    const c = String(e?.cause?.code || e?.code || e?.name || "");
    throw new ServerError(0, `Không kết nối được MedTran (${cfg.server})${c ? `: ${c}` : ""}. Kiểm tra mạng của máy này.`);
  }
  let j: any = null;
  try { j = await r.json(); } catch { /* trang lỗi không phải JSON */ }
  if (r.status === 401) throw new ServerError(401, j?.error || "Mã trạm không đúng hoặc đã bị thu hồi.");
  if (!r.ok) throw new ServerError(r.status, j?.error || `MedTran trả lỗi HTTP ${r.status}.`);
  if (!j) throw new ServerError(r.status, "MedTran trả dữ liệu không đọc được.");
  return j;
}

/* ------------------------------ một vòng ------------------------------ */

const parseMbDate = (s: string): number | null => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || "").trim());
  return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0) - 7, +(m[5] || 0), +(m[6] || 0)) : null;
};

export interface StationDeps { makeClient?: (u: string, p: string) => any; now?: () => number }

/** Trạng thái giữ trong bộ nhớ giữa các vòng (không ghi ra ổ đĩa) */
export class Station {
  private client: any = null;
  private clientTag = "";
  private lastRead = 0;
  private nextReadAt = 0;
  private failStreak = 0;
  private sent = new Map<string, number>();   // mã giao dịch đã gửi MedTran (khỏi gửi lại mỗi phút)
  private lastIdle = "";
  private serverDown = 0;
  private updateWarned = false;
  private readMs = 60_000;    // v19.3: MedTran báo nhịp đọc MB (dày khi có khách đang trả tiền)
  private idleSince = 0;      // v19.3: hết đơn từ lúc nào (giữ phiên MB tối đa 15 phút rồi bỏ)
  pullMs = 60_000;

  constructor(private cfg: StationConfig, private deps: StationDeps = {}) {}
  private now() { return this.deps.now ? this.deps.now() : Date.now(); }

  /** Một vòng: hỏi MedTran, cần thì đọc MB và gửi kết quả. Trả tóm tắt để in khi --test. */
  async cycle(): Promise<{ pull: any; read?: any }> {
    let p: any;
    try { p = await callServer(this.cfg, { op: "stationPull" }); }
    catch (e: any) {
      if (e instanceof ServerError && e.status === 401) { log(`LỖI: ${e.message}`); throw e; }
      if (!this.serverDown) log(`Mất liên lạc với MedTran: ${e.message}`);
      else if (this.now() - this.serverDown > 30 * 60_000 && Math.floor((this.now() - this.serverDown) / 60_000) % 30 === 0) log(`Vẫn chưa liên lạc được MedTran: ${e.message}`);
      this.serverDown ||= this.now();
      throw e;
    }
    if (this.serverDown) { log("Đã liên lạc lại được MedTran."); this.serverDown = 0; }
    this.pullMs = Math.min(300_000, Math.max(10_000, Number(p.pullMs) || 60_000));
    this.readMs = Math.min(15 * 60_000, Math.max(15_000, Number(p.readMs) || 60_000));
    if (p.update && !this.updateWarned) { log(`Có bản trạm mới hơn (cần ${p.minVersion}). Chép thư mục trạm mới rồi chạy lại cai-dat.bat.`); this.updateWarned = true; }
    if (!p.run) {
      const line = `Không cần đọc MB: ${p.message || p.why}`;
      if (line !== this.lastIdle) { log(line); this.lastIdle = line; }
      // tắt / tạm dừng / đổi chế độ / máy dự phòng: bỏ phiên MB ngay. Hết đơn: không gọi MB nữa, giữ phiên trong
      // bộ nhớ tối đa 15 phút (khách kế tiếp khỏi phải đăng nhập lại, mỗi lần đăng nhập MB gửi email báo) rồi bỏ.
      if (p.why !== "noorders") { this.client = null; this.clientTag = ""; this.idleSince = 0; }
      else { this.idleSince ||= this.now(); if (this.client && this.now() - this.idleSince > 15 * 60_000) { this.client = null; this.clientTag = ""; } }
      return { pull: p };
    }
    this.lastIdle = ""; this.idleSince = 0;
    const now = this.now();
    if (p.force ? now - this.lastRead < 15_000 : now < Math.max(this.nextReadAt, this.lastRead + this.readMs - 2_000)) return { pull: p };
    return { pull: p, read: await this.readMb(p) };
  }

  private async readMb(p: any) {
    const now = this.now();
    this.lastRead = now;
    const creds = unwrapForStation<{ u: string; p: string; a: string }>(p.box, this.cfg.key);
    if (!creds?.u || !creds?.p || !creds?.a) {
      log("LỖI: không giải mã được tài khoản MB MedTran gửi xuống (mã trạm đã đổi?). Chạy lại cai-dat.bat với mã mới.");
      await callServer(this.cfg, { op: "stationReport", force: !!p.force, error: { code: "UNWRAP", message: "Trạm không giải mã được tài khoản MB (mã trạm không khớp).", auth: false } }).catch(() => {});
      this.nextReadAt = now + 5 * 60_000;
      return { ok: false, code: "UNWRAP" };
    }
    try {
      if (!this.client || this.clientTag !== p.credsTag) {
        const make = this.deps.makeClient || ((u: string, pw: string) => new MbClient(u, pw));
        this.client = await make(creds.u, creds.p); this.clientTag = String(p.credsTag || "");
      }
      this.client.setDeadline?.(now + 120_000);
      const txs: any[] = await this.client.history(creds.a, vnDate(now - 86400_000), vnDate(now));
      const amounts = new Set<number>((Array.isArray(p.amounts) ? p.amounts : []).map((x: any) => Number(x)));
      const cutoff = Number(p.cutoff) || 0;
      const fresh: any[] = []; let others = 0, credits = 0;
      for (const t of txs) {
        if (!(t.creditAmount > 0) || !t.refNo) continue;
        const when = parseMbDate(t.transactionDate) ?? parseMbDate(t.postDate);
        if (when !== null && when < cutoff) continue;
        credits++;
        if (!extractCodes("", t.description).length && !amounts.has(t.creditAmount)) { others++; continue; } // giao dịch riêng: không gửi đi
        if (this.sent.has(t.refNo)) continue;
        fresh.push({ refNo: t.refNo, creditAmount: t.creditAmount, description: t.description, transactionDate: t.transactionDate, postDate: t.postDate, accountNumber: t.accountNumber });
      }
      const r = await callServer(this.cfg, { op: "stationReport", force: !!p.force, txs: fresh, others });
      for (const t of fresh) this.sent.set(t.refNo, now);
      for (const [k, at] of this.sent) if (now - at > 3 * 86400_000) this.sent.delete(k);
      if (this.failStreak) log(`Đọc MB được trở lại sau ${this.failStreak} lần lỗi.`);
      this.failStreak = 0; this.nextReadAt = 0; // nhịp đọc kế tiếp theo readMs MedTran báo
      if (fresh.length || p.force) log(`Đọc MB: ${credits} giao dịch tiền vào, gửi ${fresh.length} giao dịch liên quan đơn hàng${r?.approved ? `, MedTran tự duyệt ${r.approved}` : ""}.`);
      return { ok: true, credits, sent: fresh.length, others, approved: r?.approved || 0 };
    } catch (e: any) {
      if (e instanceof ServerError) { log(`Đọc MB xong nhưng chưa gửi được MedTran: ${e.message}`); this.nextReadAt = now + 60_000; return { ok: false, code: "SERVER" }; }
      const isAuth = e?.name === "MbAuthError";
      const code = String(e?.code || "ERR"), msg = String(e?.message || e).slice(0, 240).replace(/\.+$/, "");
      this.client = null; this.clientTag = "";
      this.failStreak++;
      this.nextReadAt = isAuth ? now + 3600_000 : now + Math.min(15 * 60_000, 60_000 * 2 ** (this.failStreak - 1));
      log(isAuth ? `MB TỪ CHỐI ĐĂNG NHẬP (${code}): ${msg}. MedTran sẽ tạm dừng; sửa tài khoản MB ở Quản trị rồi bấm Thử lại.` : `Đọc MB lỗi (${code}): ${msg}. Thử lại sau ${Math.round((this.nextReadAt - now) / 60_000)} phút.`);
      await callServer(this.cfg, { op: "stationReport", force: !!p.force, error: { code, message: msg, auth: isAuth } }).catch(() => {});
      return { ok: false, code, auth: isAuth };
    }
  }
}

/* ------------------------------ chạy một bản duy nhất ------------------------------ */

function takeLock(): boolean {
  try {
    if (existsSync(PIDFILE)) {
      const [pid, at] = readFileSync(PIDFILE, "utf8").split(/\s+/).map(Number);
      const alive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
      if (pid && pid !== process.pid && alive && Date.now() - (at || 0) < 3 * 60_000) return false; // bản khác đang chạy (vừa báo trong 3 phút)
    }
    writeFileSync(PIDFILE, `${process.pid} ${Date.now()}`);
  } catch { /* không ghi được: vẫn chạy */ }
  return true;
}
const beat = () => { try { writeFileSync(PIDFILE, `${process.pid} ${Date.now()}`); } catch { /* bỏ qua */ } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 20) { console.error(noDau(`Cần Node.js 20 trở lên (máy này đang có ${process.versions.node}). Cài bản LTS ở nodejs.org rồi chạy lại.`)); process.exit(2); }
  let cfg: StationConfig;
  try { cfg = loadConfig(); } catch (e: any) { log(`LỖI: ${e.message}`); process.exit(2); }

  if (flag("--test")) {
    quiet = true;
    const st = new Station(cfg);
    say(`Trạm MB ở nhà ${VERSION} · máy ${hostname()} · Node.js ${process.versions.node}`);
    say(`Đang hỏi MedTran (${cfg.server})...`);
    try {
      const r = await st.cycle();
      say("KẾT NỐI ĐƯỢC: MedTran đã nhận mã trạm.");
      if (r.read) say(r.read.ok ? `Đã đọc thử MB: ${r.read.credits} giao dịch tiền vào.` : `Đọc thử MB chưa được (${r.read.code}). Xem nhat-ky.txt.`);
      else say(`MedTran trả lời: ${r.pull.message || (r.pull.run ? "có đơn đang chờ, trạm sẽ đọc MB" : r.pull.why)}`);
      log(`Kiểm tra khi cài: kết nối được MedTran.`);
      process.exit(0);
    } catch (e: any) {
      say(`CHƯA ĐƯỢC: ${e.message}`);
      process.exit(1);
    }
  }

  if (!takeLock()) { log("Trạm đã chạy ở một cửa sổ khác, bản này thoát."); process.exit(0); }
  const st = new Station(cfg);
  log(`Trạm MB ở nhà ${VERSION} bắt đầu chạy (máy ${hostname()}, Node.js ${process.versions.node}). Gửi về ${cfg.server}.`);
  let badKey = 0;
  for (;;) {
    const t0 = Date.now();
    beat();
    try { await st.cycle(); badKey = 0; }
    catch (e: any) {
      if (e instanceof ServerError && e.status === 401) {
        badKey++;
        // mã bị thu hồi: hỏi thưa dần (tối đa 30 phút) cho tới khi anh chạy lại cai-dat.bat với mã mới
        await sleep(Math.min(30 * 60_000, 60_000 * 2 ** Math.min(badKey, 5)));
        continue;
      }
    }
    if (flag("--once")) break;
    await sleep(Math.max(1_000, st.pullMs - (Date.now() - t0)));
  }
  try { unlinkSync(PIDFILE); } catch { /* bỏ qua */ }
}

const isMain = (() => { try { return resolve(process.argv[1] || "") === fileURLToPath(import.meta.url); } catch { return false; } })();
if (isMain || process.env.MEDTRAN_STATION_MAIN === "1") {
  main().catch(e => { log(`LỖI không mong đợi: ${String(e?.stack || e).slice(0, 500)}`); process.exit(1); });
}
