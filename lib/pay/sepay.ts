import { FieldValue } from "firebase-admin/firestore";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { verifyUserToken, requireAdminDb, isPrimaryAdminToken, sendApiError } from "../../api/_utils.js";
import { decideUpgrade, decisionButtons, PKG_LABEL, periodLabel, type Pkg, type Period } from "../notify/events.js";
import { notify, tgEsc, vnd, APP_URL } from "../notify/telegram.js";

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

export interface SepayConfig { enabled: boolean; autoApprove: boolean; apiKey: string; accountNumber: string; updatedAt?: string; updatedBy?: string }
const DEFAULT_CFG: SepayConfig = { enabled: false, autoApprove: true, apiKey: "", accountNumber: "" };
const CODE_SCAN = /M[TK][A-HJ-NP-Z2-9]{6}/g; // MT… gói Level/Lưu trữ, MK… gói Hỗ trợ lấy key (v13)

export async function loadSepayConfig(db: any): Promise<SepayConfig> {
  const s = await db.collection("payConfig").doc("sepay").get();
  const d = s.exists ? (s.data() || {}) : {};
  return {
    enabled: d.enabled === true,
    autoApprove: d.autoApprove !== false,
    apiKey: typeof d.apiKey === "string" ? d.apiKey : "",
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

/** Lấy các mã MT… có thể có trong giao dịch (ưu tiên trường code SePay đã tách sẵn) */
export function extractCodes(code: unknown, content: unknown): string[] {
  const out = new Set<string>();
  const add = (s: unknown) => {
    const up = String(s || "").toUpperCase();
    for (const m of up.match(CODE_SCAN) || []) out.add(m);
    // một số ngân hàng chèn dấu cách / dấu chấm vào giữa: "MT K7Q2 XP"
    const squashed = up.replace(/[^A-Z0-9]/g, "");
    for (const m of squashed.match(CODE_SCAN) || []) out.add(m);
  };
  add(code); add(content);
  return [...out].slice(0, 5);
}

type Outcome = "approved" | "paid_waiting" | "underpaid" | "unmatched" | "already" | "ignored" | "disabled" | "error";
const OUTCOME_LABEL: Record<Outcome, string> = {
  approved: "Đã tự duyệt", paid_waiting: "Đã nhận tiền, chờ duyệt tay", underpaid: "Thiếu tiền, chờ xem tay",
  unmatched: "Không khớp mã", already: "Yêu cầu đã xử lý trước đó", ignored: "Bỏ qua", disabled: "Đang tắt, chờ duyệt tay", error: "Lỗi xử lý",
};

/** Tìm yêu cầu khớp mã. Trả về yêu cầu đang chờ (nếu có) hoặc trạng thái đã xử lý. */
async function findRequest(db: any, codes: string[]) {
  for (const c of codes) {
    const q = await db.collection("upgradeRequests").where("code", "==", c).limit(5).get();
    if (q.empty) continue;
    // v16: đơn "đã đóng" (đóng tự động vì chưa báo chuyển khoản) vẫn nhận tiền theo mã → mở lại
    const open = q.docs.find((d: any) => ["awaiting", "pending", "closed"].includes(String(d.data()?.status)));
    if (open) return { code: c, doc: open, open: true };
    return { code: c, doc: q.docs[0], open: false };
  }
  return null;
}

/** Phân tích một giao dịch → kết quả dự kiến (dùng cho cả thật và "thử khớp") */
async function analyse(db: any, cfg: SepayConfig, t: { code: string[]; amount: number; transferType: string; accountNumber: string }) {
  if (t.transferType !== "in") return { outcome: "ignored" as Outcome, note: "Giao dịch tiền ra" };
  if (cfg.accountNumber && t.accountNumber && t.accountNumber.replace(/\D/g, "") !== cfg.accountNumber)
    return { outcome: "ignored" as Outcome, note: "Không phải tài khoản nhận tiền nâng cấp" };
  if (!t.code.length) return { outcome: "unmatched" as Outcome, note: "Nội dung không có mã MT…" };
  const found = await findRequest(db, t.code);
  if (!found) return { outcome: "unmatched" as Outcome, note: `Không có yêu cầu nào mang mã ${t.code.join(", ")}` };
  const r = found.doc.data() || {};
  const base = { requestId: found.doc.id, code: found.code, email: String(r.email || ""), pkg: r.pkg as Pkg, period: r.period as Period, due: Number(r.amount || 0) };
  if (!found.open) return { outcome: "already" as Outcome, note: `Yêu cầu ${found.code} đang ở trạng thái ${r.status}`, ...base };
  const before = Math.max(0, Number(r.paidAmount) || 0); // chuyển bù phần thiếu ở giao dịch sau vẫn được cộng dồn
  if (before + t.amount < base.due) return { outcome: "underpaid" as Outcome, note: `Đã nhận ${vnd(before + t.amount)}, cần ${vnd(base.due)}`, ...base };
  if (!cfg.enabled) return { outcome: "disabled" as Outcome, note: "Tự động đang tắt", ...base };
  if (!cfg.autoApprove) return { outcome: "paid_waiting" as Outcome, note: "Chế độ chỉ báo, không tự duyệt", ...base };
  return { outcome: "approved" as Outcome, note: "", ...base };
}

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
  const t = {
    code: extractCodes(b.code, b.content),
    amount: Math.round(Number(b.transferAmount) || 0),
    transferType: String(b.transferType || "").toLowerCase(),
    accountNumber: String(b.accountNumber || ""),
  };
  const evRef = db.collection("payEvents").doc(`sepay_${txId}`);
  const rawInfo = {
    provider: "sepay", txId, gateway: String(b.gateway || "").slice(0, 40), amount: t.amount, transferType: t.transferType,
    accountTail: t.accountNumber.replace(/\D/g, "").slice(-4), content: String(b.content || "").slice(0, 200),
    referenceCode: String(b.referenceCode || "").slice(0, 60), transactionDate: String(b.transactionDate || "").slice(0, 30),
    codes: t.code,
  };
  try {
    await evRef.create({ ...rawInfo, outcome: "processing", receivedAt: FieldValue.serverTimestamp() });
  } catch (e: any) {
    if (e?.code === 6 || /already exists/i.test(String(e?.message || ""))) return res.status(200).json({ success: true, duplicate: true });
    return res.status(500).json({ success: false });
  }

  try {
    const a: any = await analyse(db, cfg, t);
    if (a.outcome === "ignored") { await evRef.update({ outcome: a.outcome, note: a.note }); return res.status(200).json({ success: true }); }

    const reqRef = a.requestId ? db.collection("upgradeRequests").doc(a.requestId) : null;
    if (reqRef && ["approved", "paid_waiting", "underpaid", "disabled"].includes(a.outcome)) {
      // ghi nhận tiền vào yêu cầu; người dùng chưa bấm "Tôi đã chuyển khoản" thì coi như đã báo
      // v12.22.2: mỗi mã giao dịch SePay chỉ cộng tiền MỘT lần (payTxIds) — lần xử lý trước lỗi giữa chừng rồi SePay
      // gửi lại thì không cộng trùng. Số tiền đã nhận đọc trong transaction → hai giao dịch về cùng lúc không đọc lệch.
      const paid: number = await db.runTransaction(async (tx: any) => {
        const s = await tx.get(reqRef); const r = s.data() || {};
        const before = Math.max(0, Number(r.paidAmount) || 0);
        const seen: string[] = Array.isArray(r.payTxIds) ? r.payTxIds.map(String) : [];
        if (seen.includes(txId)) return before; // giao dịch này đã được cộng ở lần xử lý trước
        const patch: any = { paidAmount: FieldValue.increment(t.amount), payTxIds: FieldValue.arrayUnion(txId), paySource: "sepay", payRef: txId, paidAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
        if (r.status === "awaiting" || r.status === "closed") { patch.status = "pending"; patch.reportedAt = FieldValue.serverTimestamp(); }
        tx.update(reqRef, patch);
        return before + t.amount;
      });
      // Tính lại kết quả theo tổng tiền thật sự đã ghi nhận
      if (paid < a.due) {
        a.outcome = "underpaid"; a.note = `Đã nhận ${vnd(paid)}, cần ${vnd(a.due)}`;
      } else if (a.outcome === "underpaid") {
        a.outcome = !cfg.enabled ? "disabled" : !cfg.autoApprove ? "paid_waiting" : "approved";
        a.note = a.outcome === "disabled" ? "Tự động đang tắt" : a.outcome === "paid_waiting" ? "Chế độ chỉ báo, không tự duyệt" : "";
      }
    }

    let summary = "";
    if (a.outcome === "approved") {
      try {
        const out = await decideUpgrade(db, a.requestId, "approve", "", { uid: "sepay", email: "SePay (tự động)" });
        summary = out.outcome;
      } catch (e: any) {
        // v13: kho key hỗ trợ hết key trống → tiền đã nhận, chờ quản trị thêm key rồi duyệt tay
        a.outcome = e?.code === "nokey" ? "paid_waiting" : e?.status === 409 ? "already" : "error";
        a.note = String(e?.error || e?.message || "Không duyệt được").slice(0, 200);
      }
    }
    await evRef.update({ outcome: a.outcome, note: a.note || summary, requestId: a.requestId || "", email: a.email || "", processedAt: FieldValue.serverTimestamp() });

    if (a.outcome !== "approved") {
      const who = a.email ? `${tgEsc(a.email)} · ${tgEsc(PKG_LABEL[a.pkg as Pkg] || a.pkg || "")}, ${tgEsc(periodLabel(a.pkg, a.period))}\n` : "";
      await notify(db, "payment",
        `💰 <b>Tiền về ${vnd(t.amount)}</b> (SePay${rawInfo.gateway ? ` · ${tgEsc(rawInfo.gateway)}` : ""})\n${who}` +
        `Nội dung: <code>${tgEsc(rawInfo.content.slice(0, 120))}</code>\n` +
        `Kết quả: <b>${tgEsc(OUTCOME_LABEL[a.outcome as Outcome])}</b>${a.note ? ` — ${tgEsc(a.note)}` : ""}`,
        [{ text: "Mở Quản trị", url: `${APP_URL}/app/?admin=upgrade` }], undefined,
        a.requestId && ["paid_waiting", "underpaid", "disabled"].includes(a.outcome) ? decisionButtons(a.requestId) : undefined);
    }
    return res.status(200).json({ success: true });
  } catch (err) {
    // cho SePay gửi lại: xoá dấu đã nhận
    await evRef.delete().catch(() => {});
    console.error("[sepay] lỗi xử lý giao dịch", String((err as any)?.message || err).slice(0, 200));
    return res.status(500).json({ success: false });
  }
}

/* --------------------------- Quản trị (Level 6) --------------------------- */
export async function paymentsAdminHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    if (!isPrimaryAdminToken(decoded)) return res.status(403).json({ error: "Chỉ Quản trị viên chính cấu hình được thanh toán tự động." });
    const db = requireAdminDb();
    const ref = db.collection("payConfig").doc("sepay");
    const webhookUrl = `${APP_URL}/api/site?pay=sepay`;

    const state = async () => {
      const cfg = await loadSepayConfig(db);
      const ev = await db.collection("payEvents").orderBy("receivedAt", "desc").limit(30).get().catch(() => ({ docs: [] }));
      const events = ev.docs.map((d: any) => {
        const x = d.data() || {};
        const at = x.receivedAt?.toDate ? x.receivedAt.toDate().toISOString() : null;
        return { id: d.id, at, amount: x.amount || 0, gateway: x.gateway || "", content: x.content || "", outcome: x.outcome || "", outcomeLabel: OUTCOME_LABEL[x.outcome as Outcome] || x.outcome || "", note: x.note || "", email: x.email || "", codes: x.codes || [] };
      });
      return { ...cfg, hasKey: !!cfg.apiKey, webhookUrl, events };
    };

    if (req.method === "GET") return res.status(200).json(await state());
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const by = String(decoded.email || "");
    if (b.op === "save") {
      const cur = await loadSepayConfig(db);
      const enabled = b.enabled === true, autoApprove = b.autoApprove !== false;
      if (enabled && !cur.apiKey) return res.status(400).json({ error: "Tạo khoá API trước khi bật." });
      const accountNumber = String(b.accountNumber || "").replace(/\D/g, "").slice(0, 30);
      await ref.set({ enabled, autoApprove, accountNumber, updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true });
      req.auditSummary = `Thanh toán tự động SePay: ${enabled ? "BẬT" : "tắt"}, ${autoApprove ? "tự duyệt" : "chỉ báo"}${accountNumber ? `, tài khoản …${accountNumber.slice(-4)}` : ""}`;
      return res.status(200).json(await state());
    }
    if (b.op === "genKey") {
      const key = `mt_${randomBytes(24).toString("base64url")}`;
      await ref.set({ apiKey: key, updatedAt: new Date().toISOString(), updatedBy: by }, { merge: true });
      req.auditSummary = "Tạo khoá API SePay mới (khoá cũ hết hiệu lực)";
      return res.status(200).json(await state());
    }
    if (b.op === "simulate") {
      // Chỉ phân tích, KHÔNG duyệt, KHÔNG ghi gì
      const cfg = await loadSepayConfig(db);
      const a: any = await analyse(db, cfg, {
        code: extractCodes("", b.content), amount: Math.round(Number(b.amount) || 0), transferType: "in", accountNumber: "",
      });
      return res.status(200).json({ outcome: a.outcome, label: OUTCOME_LABEL[a.outcome as Outcome], note: a.note || "", email: a.email || "", due: a.due || 0, code: a.code || "" });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) { return sendApiError(res, err); }
}
