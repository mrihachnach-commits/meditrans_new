/**
 * v13: Gói "Hỗ trợ lấy key" — kho key hỗ trợ RIÊNG, tách hẳn khỏi key hệ thống (systemShopAiKeys) và key người dùng tự thêm.
 *
 * LƯU Ý CHO THÀNH VIÊN QUẢN TRỊ: kho này KHÔNG chứa key Google/Gemini. Chỉ thêm key của nhà cung cấp cho phép bán lại
 * (OpenRouter, ShopAIKey, Coarena…). Lúc thêm vào kho, máy chủ từ chối key Google (AIza…, AQ.…, nhà cung cấp gemini)
 * và Base URL có host googleapis.com / google.com. Các lần chặn này chỉ áp dụng cho kho hỗ trợ, không áp dụng cho Key hệ thống.
 *
 *  supportKeys/{id}: { value, provider, baseUrl, label, isActive, status: "free" | "assigned",
 *                      assignedUid, assignedEmail, assignedAt, requestId, addedBy, createdAt }
 *   - chỉ máy chủ ghi; quản trị có quyền "Key hệ thống" được đọc (firestore.rules); người dùng thường không đọc được
 *   - duyệt gói "keysupport" (luồng nâng cấp) → lấy MỘT key "free", gắn vĩnh viễn cho người mua, không chia cho ai khác
 *   - key đã gắn chạy qua máy chủ như key chia sẻ riêng (api/ai/chat.ts) → mọi Level dùng được, trình duyệt không thấy key
 *
 *  GET  /api/admin/support-keys                                      → danh sách (key che bớt) + số key còn trống
 *  POST /api/admin/support-keys { action:"add", value, provider, baseUrl?, label? }
 *  POST /api/admin/support-keys { action:"add", …, assignEmail? }   → v16: thêm xong cấp luôn cho tài khoản có email này
 *  POST /api/admin/support-keys { action:"assign", email, id?, reason? } → v16: cấp key cho một tài khoản cụ thể (id trống = key trống bất kỳ)
 *  POST /api/admin/support-keys { action:"toggle", id, isActive }
 *  POST /api/admin/support-keys { action:"delete", id }              → chỉ xoá được key chưa gắn cho ai (cần quyền Xoá)
 *  POST /api/admin/support-keys { action:"revoke", id, reason? }     → thu hồi key đã cấp (cần quyền Xoá): gỡ khỏi người mua ngay,
 *                                                                       key về lại "free" để lần duyệt sau cấp cho người mua khác
 */
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminDb, sendApiError } from "../../api/_utils.js";
import { SERVER_PROVIDER_PRESETS, isGoogleKeyValue } from "../../api/_providers.js";
import { notify, tgEsc, APP_URL } from "../notify/telegram.js";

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
    .filter((k: any) => k.isActive === true && k.status === "assigned" && String(k.value || "").trim())
    .map((k: any) => ({ id: k.id, value: String(k.value), provider: k.provider, baseUrl: k.baseUrl, name: "Key hỗ trợ", isActive: true }));
}

/** Trong transaction duyệt gói: đọc MỘT key còn trống (gọi trước mọi lệnh ghi của transaction) */
export async function pickFreeSupportKey(tx: any, db: any) {
  const q = db.collection(SUPPORT_KEYS).where("status", "==", "free").where("isActive", "==", true).limit(1);
  const snap = await tx.get(q);
  return snap.empty ? null : snap.docs[0];
}

/** v14: Kho key cấp còn 2 key trống trở xuống thì báo Telegram (nút "Kho key cấp sắp hết"). Không bao giờ ném lỗi. */
export const SUPPORT_STOCK_LOW = 2;
export async function notifySupportStock(db: any) {
  try {
    const snap = await db.collection(SUPPORT_KEYS).where("status", "==", "free").where("isActive", "==", true).get();
    const n = snap.size ?? snap.docs?.length ?? 0;
    if (n > SUPPORT_STOCK_LOW) return false;
    return await notify(db, "keystock", n === 0
      ? "⛔ <b>Kho key cấp đã hết key trống</b>\nĐơn Hỗ trợ lấy key mới sẽ chưa cấp được key. Thêm key vào kho rồi duyệt lại các đơn đang chờ."
      : `⚠️ <b>Kho key cấp sắp hết</b>\nCòn <b>${n}</b> key trống đang bật. Thêm key để đơn Hỗ trợ lấy key tiếp theo cấp được ngay.`,
      [{ text: "Mở Kho key cấp", url: `${APP_URL}/app/?admin=supportkeys` }]);
  } catch { return false; }
}

/** v16: tìm tài khoản theo email (users/{uid}.email). Không có → null */
async function findUserByEmail(db: any, raw: string) {
  const email = String(raw || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  for (const e of [...new Set([email.toLowerCase(), email])]) {
    const s = await db.collection("users").where("email", "==", e).limit(1).get();
    if (!s.empty) return s.docs[0];
  }
  return null;
}

/**
 * v16: quản trị cấp key trong Kho key cấp cho MỘT tài khoản cụ thể (không cần đơn Hỗ trợ lấy key).
 * keyId trống → lấy một key còn trống bất kỳ. Ghi nhật ký tài khoản + thông báo chuông cho người được cấp.
 */
async function assignToUser(db: any, keyId: string, email: string, by: string, reason: string) {
  const userDoc = await findUserByEmail(db, email);
  if (!userDoc) throw { status: 404, error: `Không tìm thấy tài khoản có email ${email}. Người này cần đăng nhập MedTran ít nhất một lần.` };
  const uid = userDoc.id;
  const userRef = db.collection("users").doc(uid);
  const out = await db.runTransaction(async (tx: any) => {
    const us = await tx.get(userRef);
    const u = us.data() || {};
    if (u.isBlocked === true) throw { status: 409, error: "Tài khoản này đang bị khoá." };
    let k: any;
    if (keyId) {
      k = await tx.get(db.collection(SUPPORT_KEYS).doc(keyId));
      if (!k.exists) throw { status: 404, error: "Key không còn trong kho." };
      const x = k.data() || {};
      if (x.status === "assigned") throw { status: 409, error: `Key này đã cấp cho ${x.assignedEmail || "người khác"}.` };
      if (x.isActive !== true) throw { status: 409, error: "Key đang tắt. Bật key rồi cấp." };
    } else {
      k = await pickFreeSupportKey(tx, db);
      if (!k) throw { status: 409, error: "Kho đã hết key trống đang bật. Thêm key rồi cấp lại." };
    }
    const userEmail = String(u.email || email).toLowerCase();
    const masked = mask(String(k.data()?.value || ""));
    tx.update(k.ref, {
      status: "assigned", assignedUid: uid, assignedEmail: userEmail, assignedAt: FieldValue.serverTimestamp(),
      assignedVia: "admin", assignedBy: by, assignReason: reason, revokedFromUid: FieldValue.delete(), revokedFromEmail: FieldValue.delete(),
      revokedAt: FieldValue.delete(), revokedBy: FieldValue.delete(), revokeReason: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp(), updatedBy: by,
    });
    tx.create(userRef.collection("history").doc(), {
      type: "keysupport", supportKeyId: k.id, summary: `Quản trị cấp 1 key hỗ trợ (${masked})${reason ? ` · ${reason}` : ""}`,
      by: "admin", byEmail: by, at: FieldValue.serverTimestamp(),
    });
    tx.create(userRef.collection("notifications").doc(), {
      kind: "keysupport", status: "approved", title: "Đã cấp key hỗ trợ",
      body: "Quản trị viên đã cấp cho tài khoản của bạn 1 key hỗ trợ. Key chạy qua máy chủ MedTran, hiện trong Kho API Key với tên Key hỗ trợ, bạn không cần dán key. Nếu chưa thấy, tải lại trang.",
      read: false, createdAt: FieldValue.serverTimestamp(),
    });
    return { uid, email: userEmail, masked, id: k.id };
  });
  await notify(db, "decision", `🔑 <b>Cấp key hỗ trợ</b> cho ${tgEsc(out.email)}\nKey ${tgEsc(out.masked)} từ Kho key cấp${reason ? `\nGhi chú: ${tgEsc(reason)}` : ""}\nNgười cấp: ${tgEsc(by)}`);
  await notifySupportStock(db);
  return out;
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
          assignedEmail: String(x.assignedEmail || ""), assignedAt: x.assignedAt?.toMillis?.() || 0, revokedFromEmail: String(x.revokedFromEmail || ""),
          assignedVia: String(x.assignedVia || (x.requestId ? "order" : "")), assignedBy: String(x.assignedBy || ""),
          revokedAt: x.revokedAt?.toMillis?.() || 0, revokedBy: String(x.revokedBy || ""), revokeReason: String(x.revokeReason || ""),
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
      if (isGoogleKeyValue(value) || provider === "gemini") return res.status(400).json({ error: "Kho key cấp không nhận key Google/Gemini." });
      const baseUrl = clean(b.baseUrl, 300);
      if (!SERVER_PROVIDER_PRESETS[provider] && !baseUrl) return res.status(400).json({ error: "Chọn nhà cung cấp hoặc nhập Base URL." });
      // chỉ kho hỗ trợ: không nhận cổng Google (Key hệ thống không bị chặn)
      let host = "";
      try { host = baseUrl ? new URL(baseUrl).hostname.toLowerCase() : ""; } catch { return res.status(400).json({ error: "Base URL không hợp lệ." }); }
      if (/(^|\.)(googleapis|google)\.com$/.test(host)) return res.status(400).json({ error: "Kho key cấp không nhận Base URL của Google." });
      const dup = await col.where("value", "==", value).limit(1).get();
      if (!dup.empty) return res.status(409).json({ error: "Key này đã có trong kho." });
      const ref = await col.add({
        value, provider, baseUrl, label: clean(b.label, 60), isActive: true, status: "free",
        assignedUid: "", assignedEmail: "", addedBy: by, createdAt: FieldValue.serverTimestamp(),
      });
      req.auditSummary = `Thêm key hỗ trợ ${mask(value)} (${provider || "Base URL riêng"}) vào kho`;
      // v16: thêm xong cấp luôn cho người được chỉ định (key vẫn nằm trong kho nếu cấp lỗi)
      const assignEmail = clean(b.assignEmail, 120);
      if (assignEmail) {
        try {
          const out = await assignToUser(db, ref.id, assignEmail, by, clean(b.reason, 200));
          req.auditSummary += ` và cấp cho ${out.email}`; req.auditTargetUid = out.uid; req.auditTargetEmail = out.email;
          return res.status(200).json({ ok: true, id: ref.id, assignedEmail: out.email });
        } catch (e: any) {
          return res.status(200).json({ ok: true, id: ref.id, assignError: String(e?.error || e?.message || "Chưa cấp được.") });
        }
      }
      return res.status(200).json({ ok: true, id: ref.id });
    }
    if (action === "assign") {
      const email = clean(b.email, 120);
      if (!email) return res.status(400).json({ error: "Nhập email tài khoản cần cấp key." });
      const reason = clean(b.reason, 200);
      const out = await assignToUser(db, clean(b.id, 80), email, by, reason);
      req.auditSummary = `Cấp key hỗ trợ ${out.masked} cho ${out.email}${reason ? ` · ${reason}` : ""}`;
      req.auditTargetUid = out.uid; req.auditTargetEmail = out.email;
      return res.status(200).json({ ok: true, email: out.email, masked: out.masked });
    }
    const id = clean(b.id, 80);
    if (!id) return res.status(400).json({ error: "Thiếu key." });
    const ref = col.doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Key không còn trong kho." });
    const x = snap.data() || {};
    if (action === "revoke") {
      if (x.status !== "assigned" || !x.assignedUid) return res.status(409).json({ error: "Key này chưa cấp cho ai nên không cần thu hồi." });
      const reason = clean(b.reason, 200);
      const uid = String(x.assignedUid), email = String(x.assignedEmail || "");
      const batch = db.batch();
      // gỡ khỏi người mua ngay (assignedUid trống → api/ai/chat.ts không còn thấy key); key về "free" → lần duyệt sau cấp được cho người khác
      batch.update(ref, {
        status: "free", assignedUid: "", assignedEmail: "", assignedAt: FieldValue.delete(), requestId: FieldValue.delete(),
        revokedFromUid: uid, revokedFromEmail: email,
        revokedAt: FieldValue.serverTimestamp(), revokedBy: by, revokeReason: reason, updatedAt: FieldValue.serverTimestamp(), updatedBy: by,
      });
      // chuông thông báo của người mua (cùng dạng userNoticeData ở lib/notify/events.ts; không import để tránh vòng import)
      batch.set(db.collection("users").doc(uid).collection("notifications").doc(), {
        kind: "keysupport", status: "rejected", title: "Key hỗ trợ đã bị thu hồi",
        body: `Quản trị viên đã thu hồi key của gói Hỗ trợ lấy key trên tài khoản của bạn.${reason ? ` Lý do: ${reason}.` : ""} Nếu cần hỏi thêm, bạn liên hệ qua trang Liên hệ.`.slice(0, 600),
        read: false, createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      req.auditSummary = `Thu hồi key hỗ trợ ${mask(String(x.value || ""))} của ${email || uid}${reason ? ` · lý do: ${reason}` : ""}`;
      req.auditTargetUid = uid; req.auditTargetEmail = email;
      await notify(db, "keyrevoke", `↩️ <b>Thu hồi key hỗ trợ</b>\n${tgEsc(email || uid)} · key ${tgEsc(mask(String(x.value || "")))} về lại kho\n` +
        `${reason ? `Lý do: ${tgEsc(reason)}\n` : ""}Người xử lý: ${tgEsc(by)}`);
      return res.status(200).json({ ok: true });
    }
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
