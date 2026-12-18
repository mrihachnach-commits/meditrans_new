import { FieldValue } from "firebase-admin/firestore";
import { CustomRequest } from "../firebaseAdmin.js";
import { checkStaff, maskKeyServer, requireAdminDb, sendApiError } from "../../api/_utils.js";
import { getEffectiveUserLevel } from "../../src/types.js";
import { accessibleKeys } from "../systemKeys/access.js";

/**
 * Key cá nhân của thành viên — dành cho nhân sự quản trị.
 * Rules đã chặn mọi tài khoản (kể cả quản trị) đọc key của người khác; API này chỉ trả bản ĐÃ CHE (4 ký tự cuối).
 *
 * GET ?summary=1         (Level 4–5) → { map: { [uid]: { freeCount, shopAiCount } } }
 * GET ?uid=<uid>         (Level 4–5) → { keys: [{ id, name, engine, provider, status, masked, createdAt }] }
 * POST { action: 'add', uid, name, value, engine }   (chỉ Level 5)
 * POST { action: 'delete', id }                     (chỉ Level 5)
 * POST { action: 'reveal', id } → { value }         (chỉ Level 5, có ghi dấu)
 */
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const isGeminiRecord = (d: any) => {
  const v = String(d?.value || "").trim();
  return String(d?.engine || "").toLowerCase() === "gemini" || v.startsWith("AIza") || v.startsWith("AQ.");
};

export default async function handler(req: CustomRequest, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const { level, user: caller } = await checkStaff(req);
    const db = requireAdminDb();
    const col = db.collection("apiKeys");

    if (req.method === "GET") {
      if (String(req.query?.summary || "") === "1") {
        const snap = await col.select("ownerId", "engine", "value").get();
        const map: Record<string, { freeCount: number; shopAiCount: number; supportCount?: number }> = {};
        snap.docs.forEach((d: any) => {
          const x = d.data();
          if (!x?.ownerId) return;
          const m = (map[x.ownerId] ||= { freeCount: 0, shopAiCount: 0 });
          if (isGeminiRecord(x)) m.freeCount++; else m.shopAiCount++;
        });
        // v13: key từ gói Hỗ trợ lấy key (kho riêng supportKeys)
        try {
          const sk = await db.collection("supportKeys").where("status", "==", "assigned").select("assignedUid").get();
          sk.docs.forEach((d: any) => {
            const u = String(d.data()?.assignedUid || "");
            if (!u) return;
            const m = (map[u] ||= { freeCount: 0, shopAiCount: 0 });
            m.supportCount = (m.supportCount || 0) + 1;
          });
        } catch (e: any) { console.warn("[user-keys] support summary", e?.message); }
        return res.status(200).json({ map });
      }
      const uid = String(req.query?.uid || "");
      if (!UID_RE.test(uid)) return res.status(400).json({ error: "Thiếu UID người dùng." });
      const snap = await col.where("ownerId", "==", uid).get();
      const keys = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return {
          id: d.id,
          name: String(x.name || "API Key"),
          engine: isGeminiRecord(x) ? "gemini" : "shopaikey",
          provider: String(x.provider || ""),
          status: x.status === "error" ? "error" : "active",
          masked: maskKeyServer(x.value),
          createdAt: x.createdAt?.toDate ? x.createdAt.toDate().toISOString() : (typeof x.createdAt === "string" ? x.createdAt : null),
        };
      });
      // v12.20.2: key hệ thống người này đang được dùng (chỉ quản trị thấy; người dùng không biết số key)
      let system: any = null;
      try {
        const db = requireAdminDb();
        const [sk, us] = await Promise.all([db.collection("systemShopAiKeys").get(), db.collection("users").doc(uid).get()]);
        const level = getEffectiveUserLevel((us.exists ? us.data() : null) as any, false);
        const docs = sk.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
        const priv = docs.filter((d: any) => d.scope === "users" && Array.isArray(d.assignees) && d.assignees.includes(uid));
        const { pool } = accessibleKeys(docs as any, uid, level);
        system = {
          privateKeys: priv.map((d: any) => ({ id: d.id, name: String(d.name || "Key hệ thống"), masked: maskKeyServer(d.value), active: d.isActive === true, status: d.status === "error" ? "error" : "active", shared: Array.isArray(d.assignees) ? d.assignees.length : 0 })),
          poolCount: pool.length,
        };
      } catch (e: any) { console.warn("[user-keys] system", e?.message); }
      // v13: key từ gói Hỗ trợ lấy key đã cấp cho tài khoản này (che bớt)
      let support: any[] = [];
      try {
        const sk = await db.collection("supportKeys").where("assignedUid", "==", uid).get();
        support = sk.docs.map((d: any) => {
          const x = d.data() || {};
          return { id: d.id, name: String(x.label || "Key hỗ trợ"), masked: maskKeyServer(x.value), provider: String(x.provider || ""), active: x.isActive === true,
            assignedAt: x.assignedAt?.toDate ? x.assignedAt.toDate().toISOString() : null };
        });
      } catch (e: any) { console.warn("[user-keys] support", e?.message); }
      return res.status(200).json({ keys, system, support });
    }

    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    if (level < 5) return res.status(403).json({ error: "Chỉ Quản trị viên (Level 5) mới được thêm/xóa key của thành viên." });

    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const action = String(body.action || "");

    if (action === "reveal") {
      const id = String(body.id || "");
      if (!UID_RE.test(id)) return res.status(400).json({ error: "Thiếu mã key." });
      const ref = col.doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: "Không tìm thấy key." });
      await ref.update({ lastRevealedAt: FieldValue.serverTimestamp(), lastRevealedBy: String((caller as any)?.uid || "") });
      console.info(`[user-keys] Key ${id} được xem bởi ${(caller as any)?.uid || "?"}`);
      return res.status(200).json({ value: String(snap.data()?.value || "") });
    }

    if (action === "delete") {
      const id = String(body.id || "");
      if (!UID_RE.test(id)) return res.status(400).json({ error: "Thiếu mã key." });
      await col.doc(id).delete();
      return res.status(200).json({ success: true });
    }

    if (action === "add") {
      const uid = String(body.uid || "");
      if (!UID_RE.test(uid)) return res.status(400).json({ error: "Thiếu UID người dùng." });
      const value = typeof body.value === "string" ? body.value.trim() : "";
      if (!value || value.length < 16 || value.length > 4096 || /\s/.test(value)) {
        return res.status(400).json({ error: "API Key không hợp lệ (quá ngắn hoặc có khoảng trắng)." });
      }
      const owner = await db.collection("users").doc(uid).get();
      if (!owner.exists) return res.status(404).json({ error: "Không tìm thấy tài khoản." });
      // v13: không thêm trùng key; Level 1–2 chỉ dùng 1 key (key cũ nhất) → không thêm key thứ hai bị khoá
      const existing = await col.where("ownerId", "==", uid).get();
      if (existing.docs.some(d => String(d.data()?.value || "").trim() === value)) {
        return res.status(409).json({ error: "Tài khoản này đã có đúng key này rồi." });
      }
      const ownerLevel = getEffectiveUserLevel(owner.data() as any, false);
      const ownCount = existing.docs.filter(d => String(d.data()?.value || "").trim()).length;
      if (ownerLevel <= 2 && ownCount >= 1 && body.replace !== true) {
        return res.status(409).json({ error: `Tài khoản Level ${ownerLevel} chỉ dùng 1 key. Xoá key cũ của họ trước rồi thêm lại.`, code: "LEVEL_KEY_CAP" });
      }
      if (ownerLevel <= 2 && body.replace === true) {
        await Promise.all(existing.docs.map(d => d.ref.delete()));
      }
      const gem = body.engine === "gemini" || value.startsWith("AIza") || value.startsWith("AQ.");
      const ref = await col.add({
        ownerId: uid,
        ownerEmail: String(owner.data()?.email || ""),
        name: (typeof body.name === "string" && body.name.trim().slice(0, 128)) || (gem ? "Gemini Free" : "Proxy Key"),
        value,
        engine: gem ? "gemini" : "shopaikey",
        status: "active",
        sharedWith: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return res.status(200).json({ success: true, id: ref.id });
    }

    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (err: any) {
    return sendApiError(res, err);
  }
}
