/**
 * v13: Gói "Hỗ trợ lấy key" — kho key hỗ trợ RIÊNG, tách hẳn khỏi key hệ thống (systemShopAiKeys) và key người dùng tự thêm.
 *
 *
 *  supportKeys/{id}: { value, provider, baseUrl, label, isActive, status: "free" | "assigned",
 *                      assignedUid, assignedEmail, assignedAt, requestId, addedBy, createdAt }
 *   - chỉ máy chủ ghi; quản trị có quyền "Key hệ thống" được đọc (firestore.rules); người dùng thường không đọc được
 *   - duyệt gói "keysupport" (luồng nâng cấp) → lấy MỘT key "free", gắn vĩnh viễn cho người mua, không chia cho ai khác
 *   - key đã gắn chạy qua máy chủ như key chia sẻ riêng (api/ai/chat.ts) → mọi Level dùng được, trình duyệt không thấy key
 *
 *  GET  /api/admin/support-keys                                      → danh sách (key che bớt) + số key còn trống
 *  POST /api/admin/support-keys { action:"add", value, provider, baseUrl?, label? }
 *  POST /api/admin/support-keys { action:"toggle", id, isActive }
 *  POST /api/admin/support-keys { action:"delete", id }              → chỉ xoá được key chưa gắn cho ai (cần quyền Xoá)
 */
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminDb, sendApiError } from "../../api/_utils.js";
import { SERVER_PROVIDER_PRESETS, isGoogleKeyValue } from "../../api/_providers.js";

export const SUPPORT_KEYS = "supportKeys";

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, max) : "";
const mask = (v: string) => (v.length <= 10 ? "••••" : `${v.slice(0, 4)}••••${v.slice(-4)}`);

/** Key hỗ trợ đã gắn cho tài khoản (đang bật), dạng giống key hệ thống để api/ai/chat.ts dùng chung đường gọi */
export async function mySupportKeys(db: any, uid: string): Promise<any[]> {
  if (!uid) return [];
  const snap = await db.collection(SUPPORT_KEYS).where("assignedUid", "==", uid).get();
  return snap.docs
    .map((d: any) => ({ id: `support_${d.id}`, ...(d.data() || {}) }))
    .filter((k: any) => k.isActive === true && String(k.value || "").trim())
    .map((k: any) => ({ id: k.id, value: String(k.value), provider: k.provider, baseUrl: k.baseUrl, name: "Key hỗ trợ", isActive: true }));
}

/** Trong transaction duyệt gói: đọc MỘT key còn trống (gọi trước mọi lệnh ghi của transaction) */
export async function pickFreeSupportKey(tx: any, db: any) {
  const q = db.collection(SUPPORT_KEYS).where("status", "==", "free").where("isActive", "==", true).limit(1);
  const snap = await tx.get(q);
  return snap.empty ? null : snap.docs[0];
}

export default async function supportKeysAdminHandler(req: any, res: any) {
  try {
    const db = requireAdminDb();
    const col = db.collection(SUPPORT_KEYS);
    const staff: any = req.staff || {};
    if (String(req.method || "GET").toUpperCase() === "GET") {
      const snap = await col.get();
      const items = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return {
          id: d.id, masked: mask(String(x.value || "")), provider: String(x.provider || ""), label: String(x.label || ""),
          isActive: x.isActive === true, status: x.status === "assigned" ? "assigned" : "free",
          assignedEmail: String(x.assignedEmail || ""), assignedAt: x.assignedAt?.toMillis?.() || 0,
          createdAt: x.createdAt?.toMillis?.() || 0, addedBy: String(x.addedBy || ""),
        };
      }).sort((a: any, b: any) => b.createdAt - a.createdAt);
      return res.status(200).json({ items, free: items.filter((k: any) => k.status === "free" && k.isActive).length });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const action = String(b.action || "");
    const by = String(staff.user?.email || "");

    if (action === "add") {
      const value = clean(b.value, 400);
      const provider = clean(b.provider, 30).toLowerCase();
      if (value.length < 12) return res.status(400).json({ error: "Key quá ngắn." });
      // Kho hỗ trợ không chứa key Google/Gemini
      const baseUrl = clean(b.baseUrl, 300);
      if (!SERVER_PROVIDER_PRESETS[provider] && !baseUrl) return res.status(400).json({ error: "Chọn nhà cung cấp hoặc nhập Base URL." });
      // chỉ kho hỗ trợ: không nhận cổng Google (Key hệ thống không bị chặn)
      let host = "";
      try { host = baseUrl ? new URL(baseUrl).hostname.toLowerCase() : ""; } catch { return res.status(400).json({ error: "Base URL không hợp lệ." }); }
      const dup = await col.where("value", "==", value).limit(1).get();
      if (!dup.empty) return res.status(409).json({ error: "Key này đã có trong kho." });
      const ref = await col.add({
        value, provider, baseUrl, label: clean(b.label, 60), isActive: true, status: "free",
        assignedUid: "", assignedEmail: "", addedBy: by, createdAt: FieldValue.serverTimestamp(),
      });
      req.auditSummary = `Thêm key hỗ trợ ${mask(value)} (${provider || "Base URL riêng"}) vào kho`;
      return res.status(200).json({ ok: true, id: ref.id });
    }
    const id = clean(b.id, 80);
    if (!id) return res.status(400).json({ error: "Thiếu key." });
    const ref = col.doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Key không còn trong kho." });
    const x = snap.data() || {};
    if (action === "toggle") {
      const on = b.isActive === true;
      await ref.update({ isActive: on, updatedAt: FieldValue.serverTimestamp(), updatedBy: by });
      req.auditSummary = `${on ? "Bật" : "Tắt"} key hỗ trợ ${mask(String(x.value || ""))}${x.assignedEmail ? ` của ${x.assignedEmail}` : ""}`;
      if (x.assignedUid) { req.auditTargetUid = String(x.assignedUid); req.auditTargetEmail = String(x.assignedEmail || ""); }
      return res.status(200).json({ ok: true });
    }
    if (action === "delete") {
      if (x.status === "assigned") return res.status(409).json({ error: "Key đã gắn cho người mua, chỉ tắt được, không xoá." });
      await ref.delete();
      req.auditSummary = `Xoá key hỗ trợ ${mask(String(x.value || ""))} (chưa gắn cho ai)`;
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) { return sendApiError(res, err); }
}
