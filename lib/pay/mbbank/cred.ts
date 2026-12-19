import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { memo, forget } from "../../cache/memo.js";

/**
 * v19: tài khoản internet banking MB nhập ở Quản trị → Ngân hàng tự động (thay cho biến môi trường MBBANK_*).
 *
 * Vercel chỉ cần MỘT mã bí mật: BANK_SECRET (chuỗi ngẫu nhiên, ≥ 24 ký tự).
 *  - Tên đăng nhập, mật khẩu, số tài khoản được mã hoá AES-256-GCM bằng khoá suy ra từ BANK_SECRET rồi mới lưu vào
 *    Firestore payConfig/mbbankCred (bộ sưu tập chỉ máy chủ đọc/ghi). Không có BANK_SECRET thì bản lưu vô dụng.
 *  - Mật khẩu không bao giờ gửi ngược về trình duyệt; trang quản trị chỉ thấy "đã lưu", 2 ký tự cuối tên đăng nhập, 4 số cuối tài khoản.
 *  - Khoá cho dịch vụ hẹn giờ (/api/bank?cron=1&key=…) cũng suy ra từ BANK_SECRET (HMAC), không lộ chính BANK_SECRET.
 * Đổi BANK_SECRET → bản lưu cũ không mở được nữa, quản trị nhập lại tài khoản.
 * Biến môi trường MBBANK_USERNAME / MBBANK_PASSWORD của v18 vẫn dùng được khi chưa lưu tài khoản trên web.
 */

export const MIN_SECRET = 24;
export const bankSecret = () => String(process.env.BANK_SECRET || "").trim();
export const secretOk = () => bankSecret().length >= MIN_SECRET;

const AAD = Buffer.from("medtran:payConfig/mbbankCred:v1");
const encKey = (secret: string) => createHash("sha256").update(`medtran-mbcred-v1:${secret}`).digest();
/** dấu vân tay ngắn của mã bí mật: biết được bản lưu có được mã hoá bằng mã hiện tại không (không suy ngược ra mã) */
export const fingerprint = (secret: string) => createHmac("sha256", secret).update("medtran-mbcred-fp").digest("hex").slice(0, 16);

export interface SealedBox { v: 1; iv: string; tag: string; data: string }
/** v19.4: aad cho phép dùng chung cho mã bot Telegram riêng (mỗi loại dữ liệu một nhãn, không đổi chỗ cho nhau được) */
export function seal(obj: unknown, secret: string, aad: Buffer = AAD): SealedBox {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encKey(secret), iv);
  c.setAAD(aad);
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}
export function unseal<T = any>(box: any, secret: string, aad: Buffer = AAD): T | null {
  try {
    if (!box || box.v !== 1) return null;
    const d = createDecipheriv("aes-256-gcm", encKey(secret), Buffer.from(String(box.iv), "base64"));
    d.setAAD(aad);
    d.setAuthTag(Buffer.from(String(box.tag), "base64"));
    const out = Buffer.concat([d.update(Buffer.from(String(box.data), "base64")), d.final()]);
    return JSON.parse(out.toString("utf8")) as T;
  } catch { return null; }
}

/** Khoá cho địa chỉ hẹn giờ, suy ra từ BANK_SECRET */
export const cronKey = (secret = bankSecret()) => (secret.length >= MIN_SECRET ? createHmac("sha256", secret).update("medtran-bank-cron").digest("base64url").slice(0, 32) : "");
export function sameSecret(a: string, b: string) {
  if (!a || !b) return false;
  const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

export interface MbCreds {
  username: string; password: string; accountNo: string; hasCreds: boolean;
  source: "web" | "env" | "none";
  /** tài khoản đã lưu trên web nhưng chưa mở được: thiếu BANK_SECRET hoặc BANK_SECRET đã đổi */
  issue: "" | "nosecret" | "badsecret";
  stored: { userTail: string; accountTail: string; savedAt: string; savedBy: string } | null;
}

const credRef = (db: any) => db.collection("payConfig").doc("mbbankCred");

function envCreds() {
  const username = String(process.env.MBBANK_USERNAME || "").trim();
  const password = String(process.env.MBBANK_PASSWORD || "");
  const accountNo = String(process.env.MBBANK_ACCOUNT_NO || "").replace(/\D/g, "");
  return { username, password, accountNo };
}

/** Tài khoản MB dùng để đăng nhập: bản lưu trên web (giải mã bằng BANK_SECRET), nếu không có thì biến môi trường MBBANK_* */
export async function getMbCreds(db: any): Promise<MbCreds> {
  const snap = await credRef(db).get().catch(() => null);
  const d = snap?.exists ? (snap.data() || {}) : null;
  const env = envCreds();
  let issue: MbCreds["issue"] = "";
  const stored = d?.box ? { userTail: String(d.userTail || ""), accountTail: String(d.accountTail || ""), savedAt: String(d.savedAt || ""), savedBy: String(d.savedBy || "") } : null;
  if (d?.box) {
    const secret = bankSecret();
    if (secret.length < MIN_SECRET) issue = "nosecret";
    else {
      const v = d.fp && d.fp !== fingerprint(secret) ? null : unseal<{ u: string; p: string; a: string }>(d.box, secret);
      if (v && v.u && v.p) return { username: v.u, password: v.p, accountNo: String(v.a || "").replace(/\D/g, "") || env.accountNo, hasCreds: true, source: "web", issue: "", stored };
      issue = "badsecret";
    }
  }
  if (env.username && env.password) return { ...env, hasCreds: true, source: "env", issue, stored };
  return { username: "", password: "", accountNo: env.accountNo, hasCreds: false, source: "none", issue, stored };
}

/** v19.7: bản đọc qua bộ nhớ đệm 5 phút cho trạm hỏi việc (chỉ trong bộ nhớ máy chủ, không ghi ra đâu) */
export const getMbCredsCached = (db: any) => memo("mb:cred", 5 * 60_000, () => getMbCreds(db));

/**
 * Lưu tài khoản nhập trên web. Mật khẩu để trống = giữ mật khẩu đã lưu (chỉ đổi tên đăng nhập hoặc số tài khoản).
 * Trả lỗi dạng chuỗi tiếng Việt, hoặc "" khi lưu xong.
 */
export async function saveMbCreds(db: any, input: { username: any; password: any; accountNo: any }, by: string): Promise<string> {
  const secret = bankSecret();
  if (secret.length < MIN_SECRET) return `Chưa có BANK_SECRET trên Vercel (chuỗi ngẫu nhiên từ ${MIN_SECRET} ký tự). Đặt rồi Redeploy, sau đó lưu lại.`;
  const username = String(input.username ?? "").trim();
  let password = String(input.password ?? "");
  const accountNo = String(input.accountNo ?? "").replace(/\D/g, "").slice(0, 30);
  if (username.length < 3 || username.length > 64 || /\s/.test(username)) return "Tên đăng nhập MB chưa đúng (3–64 ký tự, không có dấu cách).";
  if (password.length > 128) return "Mật khẩu quá dài.";
  if (!password) {
    const cur = await getMbCreds(db);
    if (cur.source !== "web") return "Nhập mật khẩu internet banking MB.";
    password = cur.password;
  }
  await credRef(db).set({
    box: seal({ u: username, p: password, a: accountNo }, secret), fp: fingerprint(secret),
    userTail: username.slice(-2), accountTail: accountNo ? accountNo.slice(-4) : "",
    savedAt: new Date().toISOString(), savedBy: by,
  });
  // tài khoản mới → bỏ tạm dừng do MB từ chối đăng nhập trước đó
  await db.collection("payConfig").doc("mbbank").set({ authBlock: FieldValue.delete(), updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true });
  await db.collection("payConfig").doc("mbbankRun").set({ errorStreak: 0 }, { merge: true });
  forget("mb:");
  return "";
}

export async function deleteMbCreds(db: any) {
  await credRef(db).delete();
  forget("mb:");
}

/** dùng để biết phiên MB đang giữ trong bộ nhớ còn đúng tài khoản không (đổi mật khẩu → đăng nhập lại) */
export const credsTag = (c: { username: string; password: string }) => createHash("sha256").update(`${c.username}\u0000${c.password}`).digest("hex");
