import { createHash } from "node:crypto";
import { mbEncrypt } from "./mbWasm.js";
import { solveCaptcha } from "./ocr.js";

/**
 * v18: client đọc lịch sử giao dịch MB Bank, viết lại gọn từ thư viện mbbank 1.8.10 (CookieGMVN, MIT).
 * Giữ nguyên giao thức của thư viện (các đường dẫn API, header, mã hoá đăng nhập bằng main.wasm của MB),
 * chỉ đổi để chạy an toàn trên máy chủ MedTran:
 *   - sai captcha: thử lại tối đa MAX_CAPTCHA lần (thư viện gốc thử mãi không dừng)
 *   - MB từ chối đăng nhập vì lý do khác (sai mật khẩu, tài khoản bị khoá…) → ném MbAuthError, KHÔNG thử lại,
 *     để nơi gọi dừng hẳn và tránh MB khoá tài khoản vì đăng nhập sai nhiều lần
 *   - chỉ đọc (lịch sử giao dịch); không có hàm chuyển tiền; bỏ bước kiểm tra sinh trắc học chỉ cần cho chuyển tiền
 * Không lưu tên đăng nhập/mật khẩu ở đâu cả: nơi gọi đọc từ biến môi trường và truyền vào.
 */

const MB_BASE = "https://online.mbbank.com.vn";
const MAX_CAPTCHA = 6;
const DEFAULT_HEADERS: Record<string, string> = {
  "Cache-Control": "max-age=0",
  "Accept": "application/json, text/plain, */*",
  // Khoá "Basic" công khai mà trang online.mbbank.com.vn gửi kèm mọi lời gọi (không phải thông tin của anh)
  "Authorization": "Basic RU1CUkVUQUlMV0VCOlNEMjM0ZGZnMzQlI0BGR0AzNHNmc2RmNDU4NDNm",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
  "Origin": "https://online.mbbank.com.vn",
  "Referer": "https://online.mbbank.com.vn/pl/login?returnUrl=%2F",
  "Content-Type": "application/json; charset=UTF-8",
  "app": "MB_WEB",
  "elastic-apm-traceparent": "00-55b950e3fcabc785fa6db4d7deb5ef73-8dbd60b04eda2f34-01",
  "Sec-Ch-Ua": '"Not.A/Brand";v="8", "Chromium";v="134", "Google Chrome";v="134"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"Windows"',
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
};
const FPR = "c7a1beebb9400375bb187daa33de9659"; // dấu vân tay trình duyệt cố định như thư viện gốc

/** MB từ chối đăng nhập (không phải lỗi captcha/mạng) — không được tự thử lại */
export class MbAuthError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; this.name = "MbAuthError"; } }
/** Lỗi tạm thời (mạng, MB bảo trì, đọc captcha mãi không được) — lần sau thử lại */
export class MbTempError extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; this.name = "MbTempError"; } }

/** Giờ Việt Nam dạng YYYYMMDDHHmmss + 2 số mili giây, giống getTimeNow() của thư viện */
function timeNow() {
  const d = new Date(Date.now() + 7 * 3600_000);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${String(d.getUTCMilliseconds()).slice(0, -1)}`;
}

export interface MbTransaction {
  refNo: string; postDate: string; transactionDate: string; accountNumber: string;
  creditAmount: number; debitAmount: number; currency: string; description: string;
}

let wasmCache: { bytes: Uint8Array; at: number } | null = null;

export class MbClient {
  private sessionId: string | null = null;
  private deviceId = `s1rmi184-mbib-0000-0000-${timeNow()}`;
  constructor(private username: string, private password: string, private base = MB_BASE, private timeoutMs = 20_000) {
    if (!username || !password) throw new MbAuthError("NOCREDS", "Chưa đặt tên đăng nhập / mật khẩu MB Bank trong biến môi trường.");
  }
  get loggedIn() { return !!this.sessionId; }

  private async post(path: string, body: any, extraHeaders: Record<string, string> = {}) {
    let r: Response;
    try {
      r = await fetch(this.base + path, { method: "POST", headers: { ...DEFAULT_HEADERS, ...extraHeaders }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (e: any) { throw new MbTempError("NET", `Không kết nối được MB Bank: ${String(e?.message || e).slice(0, 120)}`); }
    if (!r.ok) throw new MbTempError(`HTTP${r.status}`, `MB Bank trả lỗi HTTP ${r.status}`);
    try { return await r.json(); } catch { throw new MbTempError("BADJSON", "MB Bank trả dữ liệu không đọc được"); }
  }

  private async wasm(): Promise<Uint8Array> {
    // main.wasm của MB đổi theo phiên bản trang; giữ 6 giờ trong bộ nhớ
    if (wasmCache && Date.now() - wasmCache.at < 6 * 3600_000) return wasmCache.bytes;
    let r: Response;
    try { r = await fetch(this.base + "/assets/wasm/main.wasm", { headers: DEFAULT_HEADERS, signal: AbortSignal.timeout(this.timeoutMs) }); }
    catch (e: any) { throw new MbTempError("NET", `Không tải được main.wasm của MB: ${String(e?.message || e).slice(0, 120)}`); }
    if (!r.ok) throw new MbTempError(`HTTP${r.status}`, `Không tải được main.wasm của MB (HTTP ${r.status})`);
    wasmCache = { bytes: new Uint8Array(await r.arrayBuffer()), at: Date.now() };
    return wasmCache.bytes;
  }

  async login(): Promise<void> {
    for (let attempt = 1; attempt <= MAX_CAPTCHA; attempt++) {
      const rId = timeNow();
      const hdr = { "X-Request-Id": rId, "Deviceid": this.deviceId, "Refno": rId };
      const cap = await this.post("/api/retail-internetbankingms/getCaptchaImage", { sessionId: "", refNo: rId, deviceIdCommon: this.deviceId }, hdr);
      if (!cap?.imageString) throw new MbTempError("NOCAPTCHA", "MB không trả ảnh captcha");
      const text = await solveCaptcha(Buffer.from(String(cap.imageString), "base64"));
      if (!text) continue; // model không chắc → lấy captcha khác
      const requestData = {
        userId: this.username,
        password: createHash("md5").update(this.password).digest("hex"),
        captcha: text, ibAuthen2faString: FPR, sessionId: null, refNo: timeNow(), deviceIdCommon: this.deviceId,
      };
      const dataEnc = await this.wasm().then(w => mbEncrypt(w, requestData, "0"));
      const res = await this.post("/api/retail_web/internetbanking/v2.0/doLogin", { dataEnc }, hdr);
      const result = res?.result;
      if (!result) throw new MbTempError("BADLOGIN", "MB trả kết quả đăng nhập không rõ");
      if (result.ok) { this.sessionId = String(res.sessionId || ""); if (!this.sessionId) throw new MbTempError("NOSESSION", "MB không trả phiên đăng nhập"); return; }
      if (result.responseCode === "GW283") continue; // sai captcha → thử captcha khác
      throw new MbAuthError(String(result.responseCode || "?"), String(result.message || "MB từ chối đăng nhập").slice(0, 200));
    }
    throw new MbTempError("CAPTCHA", `Đọc captcha sai ${MAX_CAPTCHA} lần liền, sẽ thử lại lần sau`);
  }

  private async request(path: string, json: any, retried = false): Promise<any> {
    if (!this.sessionId) await this.login();
    const rId = `${this.username}-${timeNow()}`;
    const res = await this.post(path, { sessionId: this.sessionId, refNo: rId, deviceIdCommon: this.deviceId, ...json }, { "X-Request-Id": rId, "Deviceid": this.deviceId, "Refno": rId });
    const result = res?.result;
    if (!result) throw new MbTempError("BADRES", "MB trả dữ liệu không rõ");
    if (result.ok) return res;
    if (result.responseCode === "GW200" && !retried) { this.sessionId = null; return this.request(path, json, true); } // hết phiên → đăng nhập lại một lần
    throw new MbTempError(String(result.responseCode || "?"), String(result.message || "MB từ chối yêu cầu").slice(0, 200));
  }

  /** Lịch sử giao dịch của một tài khoản, ngày dạng DD/MM/YYYY (tối đa 90 ngày theo MB) */
  async history(accountNo: string, fromDate: string, toDate: string): Promise<MbTransaction[]> {
    const res = await this.request("/api/retail-transactionms/transactionms/get-account-transaction-history", { accountNo, fromDate, toDate });
    const list: any[] = Array.isArray(res?.transactionHistoryList) ? res.transactionHistoryList : [];
    return list.map(t => ({
      refNo: String(t.refNo || ""), postDate: String(t.postingDate || ""), transactionDate: String(t.transactionDate || ""),
      accountNumber: String(t.accountNo || accountNo), creditAmount: parseMbAmount(t.creditAmount), debitAmount: parseMbAmount(t.debitAmount),
      currency: String(t.currency || "VND"), description: String(t.description || ""),
    }));
  }
}

/** Số tiền MB trả về dạng chuỗi: "50000", "50000.00", "50,000" hoặc "50.000" → 50000 (đồng) */
export function parseMbAmount(v: any): number {
  let s = String(v ?? "").trim().replace(/\s/g, "");
  if (!s) return 0;
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");        // 50.000 (dấu chấm ngăn nghìn)
  else s = s.replace(/,/g, "");                                       // 50,000 hoặc 50,000.00
  const n = Number(s.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : 0;
}
