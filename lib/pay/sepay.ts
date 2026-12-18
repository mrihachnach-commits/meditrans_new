import { timingSafeEqual, createHash } from "node:crypto";
import { requireAdminDb } from "../../api/_utils.js";
import { processBankTx } from "./bankCore.js";

/**
 * v12.7: Tự động duyệt nâng cấp khi tiền về tài khoản — kết nối SePay (https://sepay.vn).
 *
 *  POST /api/site?pay=sepay      ← SePay gọi mỗi khi có giao dịch (header  Authorization: Apikey <khoá>)
 *  GET/POST /api/admin/payments  ← Quản trị viên chính: bật/tắt, tạo khoá, xem giao dịch, thử khớp mã
 *
 * MẶC ĐỊNH TẮT. Chưa tạo khoá → mọi lời gọi bị từ chối. Có khoá nhưng chưa bật → chỉ ghi nhận và báo Telegram, không tự duyệt.
 *
 * Quy tắc khớp: nội dung chuyển khoản có mã MT hoặc MK + 6 ký tự (mã riêng của từng yêu cầu; MK = gói Hỗ trợ lấy key)
 *   - mã đúng, yêu cầu đang chờ, số tiền ≥ số tiền phải trả → tự duyệt (nếu bật "Tự duyệt")
 *   - thiếu tiền / không tìm thấy mã / đã xử lý → KHÔNG duyệt, báo Telegram để quản trị xem tay
 * Chống trùng: mỗi giao dịch SePay (id) chỉ xử lý một lần (payEvents/sepay_<id>).
 * Dữ liệu cấu hình (payConfig) và nhật ký (payEvents) chỉ máy chủ đọc/ghi.
 */

export interface SepayConfig { enabled: boolean; autoApprove: boolean; apiKey: string; keySource: "env" | "app" | "none"; accountNumber: string; updatedAt?: string; updatedBy?: string }
const DEFAULT_CFG: SepayConfig = { enabled: false, autoApprove: true, apiKey: "", keySource: "none", accountNumber: "" };

/** v18: khoá API đặt ở biến môi trường SEPAY_API_KEY (Vercel) được ưu tiên; khoá tạo trong app (payConfig, chỉ máy chủ đọc) vẫn dùng được như trước */
export async function loadSepayConfig(db: any): Promise<SepayConfig> {
  const s = await db.collection("payConfig").doc("sepay").get();
  const d = s.exists ? (s.data() || {}) : {};
  const envKey = String(process.env.SEPAY_API_KEY || "").trim();
  const appKey = typeof d.apiKey === "string" ? d.apiKey : "";
  return {
    enabled: d.enabled === true,
    autoApprove: d.autoApprove !== false,
    apiKey: envKey || appKey,
    keySource: envKey ? "env" : appKey ? "app" : "none",
    accountNumber: String(d.accountNumber || "").replace(/\D/g, "").slice(0, 30),
    updatedAt: d.updatedAt ? String(d.updatedAt) : undefined,
    updatedBy: d.updatedBy ? String(d.updatedBy) : undefined,
  };
}

const sameKey = (a: string, b: string) => {
  if (!a || !b) return false;
  const x = createHash("sha256").update(a).digest(), y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
};

/* --------------------------- Webhook SePay gọi vào --------------------------- */
export async function sepayWebhookHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ success: false });
  let db: any;
  try { db = requireAdminDb(); } catch { return res.status(503).json({ success: false }); }
  const cfg = await loadSepayConfig(db).catch(() => DEFAULT_CFG);
  const auth = String(req.headers?.authorization || "");
  const m = /^Apikey\s+(.+)$/i.exec(auth.trim());
  // Chưa có khoá / sai khoá → từ chối, không ghi gì. Có khoá nhưng chưa bật: vẫn ghi nhận (để "Gửi thử"), KHÔNG tự duyệt.
  if (!cfg.apiKey || !m || !sameKey(m[1].trim(), cfg.apiKey)) return res.status(401).json({ success: false });

  const b = req.body && typeof req.body === "object" ? req.body : {};
  const txId = String(b.id ?? "").replace(/[^\w-]/g, "").slice(0, 40);
  if (!txId) return res.status(400).json({ success: false });
  try {
    const out = await processBankTx(db, "sepay", cfg, {
      txId, amount: Number(b.transferAmount) || 0, content: String(b.content || ""), codeHint: String(b.code || ""),
      transferType: String(b.transferType || "").toLowerCase(), accountNumber: String(b.accountNumber || ""),
      gateway: String(b.gateway || ""), referenceCode: String(b.referenceCode || ""), transactionDate: String(b.transactionDate || ""),
    });
    return res.status(200).json(out.outcome === "duplicate" ? { success: true, duplicate: true } : { success: true });
  } catch (err) {
    console.error("[sepay] lỗi xử lý giao dịch", String((err as any)?.message || err).slice(0, 200));
    return res.status(500).json({ success: false }); // SePay gửi lại
  }
}

