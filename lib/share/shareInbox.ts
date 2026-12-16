import { FieldValue } from "firebase-admin/firestore";
import { verifyUserToken, requireAdminDb, sendApiError } from "../../api/_utils.js";

/**
 * v12.19: Hộp nhận tài liệu được chia sẻ.
 *  POST /api/site { type: 'shareinbox', op: 'get', owners?: string[] }
 *      → { acks: { [docKey]: { s: 'accepted'|'declined', at, copyId? } }, owners: { [uid]: { name, email } } }
 *  POST /api/site { type: 'shareinbox', op: 'ack', docKey, status: 'accepted'|'declined', copyId? }
 * Trạng thái lưu ở Firestore shareInbox/{uid} (chỉ máy chủ ghi). docKey = "<ownerId>_<docId>".
 */
const KEY_RE = /^[A-Za-z0-9_-]{3,200}$/;

export async function shareInboxHandler(req: any, res: any) {
  try {
    const decoded: any = await verifyUserToken(req);
    const uid = String(decoded?.uid || "");
    if (!uid) throw { status: 401, error: "Hãy đăng nhập." };
    const b = req.body || {};
    const db = requireAdminDb();
    const ref = db.collection("shareInbox").doc(uid);

    if (b.op === "ack") {
      const docKey = String(b.docKey || "");
      if (!KEY_RE.test(docKey)) throw { status: 400, error: "Mã tài liệu không hợp lệ." };
      const s = b.status === "declined" ? "declined" : "accepted";
      const entry: any = { s, at: Date.now() };
      const copyId = String(b.copyId || "");
      if (copyId && KEY_RE.test(copyId)) entry.copyId = copyId;
      await ref.set({ acks: { [docKey]: entry }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.status(200).json({ ok: true });
    }

    // get
    const snap = await ref.get();
    const acks = (snap.exists && snap.data()?.acks) || {};
    const owners: Record<string, { name: string; email: string }> = {};
    const ids = (Array.isArray(b.owners) ? b.owners : []).map(String).filter((x: string) => /^[A-Za-z0-9_-]{6,128}$/.test(x));
    const uniq = [...new Set(ids)].slice(0, 30);
    if (uniq.length) {
      const refs = uniq.map((id: string) => db.collection("users").doc(id));
      const docs = await db.getAll(...refs).catch(() => [] as any[]);
      for (const d of docs) {
        if (!d?.exists) continue;
        const x = d.data() || {};
        owners[d.id] = { name: String(x.displayName || "").slice(0, 80), email: String(x.email || "").slice(0, 120) };
      }
    }
    return res.status(200).json({ ok: true, acks, owners });
  } catch (err: any) { return sendApiError(res, err); }
}
