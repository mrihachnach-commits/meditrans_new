/**
 * v16.1: thông báo gửi riêng (không phải toàn hệ thống).
 *  - Người nhận: một vài tài khoản theo email, nhóm người dùng theo Level, hoặc nhóm quản trị.
 *  - Máy chủ tạo thông báo trong chuông của từng người (users/{uid}/notifications/ann_<id>), người khác không đọc được.
 *  - Bản ghi gốc ở targetedAnnouncements/{id} (chỉ máy chủ đọc/ghi) giữ danh sách người nhận để XOÁ được về sau:
 *    xoá thông báo thì xoá luôn bản trong chuông của từng người nhận.
 *  - Thông báo toàn hệ thống vẫn lưu ở appConfig/settings.announcements như cũ (ai cũng thấy, kể cả tài khoản mới).
 * Không cần sửa firestore.rules: mọi thao tác ghi do máy chủ (firebase-admin) thực hiện.
 */
import { FieldValue } from "firebase-admin/firestore";
import { requireAdminDb, PRIMARY_ADMIN_EMAILS, PRIMARY_ADMIN_UIDS } from "../../api/_utils.js";

export const TARGETED_COL = "targetedAnnouncements";
const KINDS = ["info", "promo", "warning", "success"] as const;
type Kind = typeof KINDS[number];
export type AudienceType = "users" | "levels" | "admins";
const MAX_EMAILS = 50;
const MAX_RECIPIENTS = 20000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

const clean = (v: any, max: number) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
const toMillis = (v: any): number | null => {
  if (v == null) return null;
  if (typeof v?.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  if (typeof v?._seconds === "number") return v._seconds * 1000;
  if (typeof v?.seconds === "number") return v.seconds * 1000;
  return null;
};
/** Giống getEffectiveUserLevel ở ứng dụng: có hạn mà hạn đã qua hoặc không đọc được → Level 1 */
const effLevel = (u: any, now = Date.now()) => {
  const lv = Math.min(4, Math.max(1, Math.floor(Number(u?.level ?? 1)) || 1));
  if (lv <= 1) return 1;
  if (u?.levelExpiresAt) { const exp = toMillis(u.levelExpiresAt); if (exp === null || exp < now) return 1; }
  return lv;
};
const isAdminUser = (uid: string, u: any) =>
  u?.role === "admin" || u?.role === "deputy" || PRIMARY_ADMIN_UIDS.includes(uid) ||
  PRIMARY_ADMIN_EMAILS.includes(String(u?.email || "").toLowerCase());

export function audienceText(a: any): string {
  if (a?.type === "users") return `Người dùng cụ thể: ${(a.emails || []).join(", ")}`;
  if (a?.type === "levels") return `Nhóm người dùng ${(a.levels || []).map((l: number) => `Level ${l}`).join(", ")}`;
  if (a?.type === "admins") return "Nhóm quản trị";
  return "";
}

function readAudience(b: any): { type: AudienceType; emails: string[]; levels: number[] } {
  const type = String(b?.audience?.type || b?.audienceType || "");
  if (type === "users") {
    const raw = Array.isArray(b?.audience?.emails) ? b.audience.emails : String(b?.audience?.emails || "").split(/[\s,;]+/);
    const emails = [...new Set(raw.map((e: any) => String(e || "").trim().toLowerCase()).filter(Boolean))] as string[];
    if (!emails.length) throw { status: 400, error: "Nhập ít nhất một email người nhận." };
    if (emails.length > MAX_EMAILS) throw { status: 400, error: `Tối đa ${MAX_EMAILS} email mỗi lần gửi. Muốn gửi nhiều hơn, chọn nhóm theo Level.` };
    const bad = emails.filter(e => !EMAIL_RE.test(e));
    if (bad.length) throw { status: 400, error: `Email chưa đúng: ${bad.slice(0, 5).join(", ")}` };
    return { type, emails, levels: [] };
  }
  if (type === "levels") {
    const levels = [...new Set((Array.isArray(b?.audience?.levels) ? b.audience.levels : []).map((x: any) => Math.floor(Number(x))).filter((x: number) => x >= 1 && x <= 4))].sort() as number[];
    if (!levels.length) throw { status: 400, error: "Chọn ít nhất một Level." };
    return { type, emails: [], levels };
  }
  if (type === "admins") return { type, emails: [], levels: [] };
  throw { status: 400, error: "Chọn người nhận." };
}

/** Tìm danh sách uid người nhận. Tài khoản bị khoá không nhận. */
async function resolveRecipients(db: any, aud: { type: AudienceType; emails: string[]; levels: number[] }) {
  const uids: string[] = [];
  const missing: string[] = [];
  if (aud.type === "users") {
    for (const email of aud.emails) {
      let found: any = null;
      for (const e of [...new Set([email, email.toLowerCase()])]) {
        const s = await db.collection("users").where("email", "==", e).limit(1).get();
        if (!s.empty) { found = s.docs[0]; break; }
      }
      if (!found || found.data()?.isBlocked === true) { missing.push(email); continue; }
      if (!uids.includes(found.id)) uids.push(found.id);
    }
    return { uids, missing };
  }
  const snap = await db.collection("users").select("email", "level", "levelExpiresAt", "role", "isBlocked").get();
  const now = Date.now();
  for (const d of snap.docs) {
    const u = d.data() || {};
    if (u.isBlocked === true) continue;
    const admin = isAdminUser(d.id, u);
    if (aud.type === "admins" ? admin : (!admin && aud.levels.includes(effLevel(u, now)))) uids.push(d.id);
    if (uids.length > MAX_RECIPIENTS) throw { status: 400, error: `Nhóm này quá ${MAX_RECIPIENTS} người. Dùng thông báo toàn hệ thống.` };
  }
  return { uids, missing };
}

function readContent(b: any) {
  const title = clean(b?.title, 120);
  if (!title) throw { status: 400, error: "Nhập tiêu đề thông báo." };
  const body = clean(b?.body, 2000);
  const kind: Kind = (KINDS as readonly string[]).includes(b?.kind) ? b.kind : "info";
  const expiresAt = clean(b?.expiresAt, 10);
  if (expiresAt && !DATE_RE.test(expiresAt)) throw { status: 400, error: "Ngày hết hạn không hợp lệ." };
  return { title, body, kind, expiresAt };
}

async function commitInChunks(db: any, ops: Array<(batch: any) => void>) {
  for (let i = 0; i < ops.length; i += 450) {
    const batch = db.batch();
    ops.slice(i, i + 450).forEach(fn => fn(batch));
    await batch.commit();
  }
}

export default async function targetedAnnouncementsHandler(req: any, res: any) {
  try {
    const db = requireAdminDb();
    const col = db.collection(TARGETED_COL);
    const by = String(req.staff?.user?.email || "");
    if (String(req.method || "GET").toUpperCase() === "GET") {
      const snap = await col.orderBy("createdAt", "desc").limit(100).get();
      const items = snap.docs.map((d: any) => {
        const x = d.data() || {};
        return {
          id: d.id, title: x.title || "", body: x.body || "", kind: x.kind || "info", expiresAt: x.expiresAt || "",
          audience: x.audience || {}, audienceText: audienceText(x.audience), count: Number(x.count) || 0,
          missing: Array.isArray(x.missing) ? x.missing : [], createdAt: toMillis(x.createdAt) || 0, createdBy: x.createdBy || "",
        };
      });
      return res.status(200).json({ items });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const action = String(b.action || "");

    if (action === "preview" || action === "send") {
      const aud = readAudience(b);
      const content = action === "send" ? readContent(b) : null;
      const { uids, missing } = await resolveRecipients(db, aud);
      if (action === "preview") return res.status(200).json({ ok: true, count: uids.length, missing });
      if (!uids.length) return res.status(400).json({ error: missing.length ? `Không tìm thấy tài khoản: ${missing.join(", ")}` : "Không có ai trong nhóm này." });
      const ref = col.doc();
      const id = ref.id;
      const audience = aud.type === "users" ? { type: aud.type, emails: aud.emails } : aud.type === "levels" ? { type: aud.type, levels: aud.levels } : { type: aud.type };
      await ref.set({ ...content, audience, uids, count: uids.length, missing, createdBy: by, createdAt: FieldValue.serverTimestamp() });
      const notice = {
        kind: "announce", status: content!.kind, title: content!.title, body: content!.body,
        expiresAt: content!.expiresAt, annId: id, read: false, createdAt: FieldValue.serverTimestamp(),
      };
      await commitInChunks(db, uids.map(uid => (batch: any) => batch.set(db.collection("users").doc(uid).collection("notifications").doc(`ann_${id}`), notice)));
      req.auditSummary = `Gửi thông báo "${content!.title}" tới ${audienceText(audience)} (${uids.length} người${missing.length ? `, không tìm thấy ${missing.length} email` : ""})`;
      return res.status(200).json({ ok: true, id, count: uids.length, missing });
    }

    if (action === "delete") {
      const id = clean(b.id, 60).replace(/[^A-Za-z0-9_-]/g, "");
      if (!id) return res.status(400).json({ error: "Thiếu mã thông báo." });
      const ref = col.doc(id);
      const s = await ref.get();
      if (!s.exists) return res.status(404).json({ error: "Thông báo không còn tồn tại." });
      const x = s.data() || {};
      const uids: string[] = Array.isArray(x.uids) ? x.uids : [];
      await commitInChunks(db, uids.map(uid => (batch: any) => batch.delete(db.collection("users").doc(uid).collection("notifications").doc(`ann_${id}`))));
      await ref.delete();
      req.auditSummary = `Xoá thông báo "${x.title || id}" đã gửi tới ${audienceText(x.audience)} (${uids.length} người)`;
      return res.status(200).json({ ok: true, removed: uids.length });
    }
    return res.status(400).json({ error: "Thao tác không hợp lệ." });
  } catch (e: any) {
    const status = Number(e?.status) || 500;
    return res.status(status).json({ error: e?.error || String(e?.message || e).slice(0, 300) });
  }
}
