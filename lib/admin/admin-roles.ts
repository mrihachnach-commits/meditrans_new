import { FieldValue } from "firebase-admin/firestore";
import { requireAdminDb, sendApiError, PRIMARY_ADMIN_EMAILS, PRIMARY_ADMIN_UIDS } from "../../api/_utils.js";
import { staffContext, defaultAdminRole } from "./perms.js";
import { PERMS, cleanPerms, FULL_ROLE_NAME, PRIMARY_ONLY } from "../../src/services/adminPerms.js";

/**
 * v12.20: Nhóm quản trị.
 *  GET  ?me=1 → quyền của chính mình (mọi Quản trị)
 *  GET        → { roles, admins, catalog } — chỉ Quản trị viên chính (rà soát quyền)
 *  POST { action: 'save', id?, name, desc, perms } | { action: 'delete', id } | { action: 'assign', uid, roleId }
 *       | { action: 'promote', uid } (v13: lên Quản trị, vào nhóm mặc định) — chỉ Quản trị viên chính
 */
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const str = (v: any, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "");

export default async function handler(req: any, res: any) {
  res.setHeader?.("Cache-Control", "no-store");
  try {
    const ctx = await staffContext(req);
    if (req.method === "GET" && String(req.query?.me || "") === "1") {
      return res.status(200).json({ primary: ctx.primary, perms: ctx.perms, roleId: ctx.roleId, roleName: ctx.roleName });
    }
    if (!ctx.primary) throw { status: 403, error: "Chỉ quản trị viên chính quản lý nhóm quản trị." };
    const db = requireAdminDb();
    const col = db.collection("adminRoles");

    if (req.method === "GET") {
      const [rs, us] = await Promise.all([col.get(), db.collection("users").where("role", "in", ["admin", "deputy"]).get()]);
      const admins = us.docs
        .filter((d: any) => !PRIMARY_ADMIN_UIDS.includes(d.id) && !PRIMARY_ADMIN_EMAILS.includes(String(d.data()?.email || "").toLowerCase()))
        .map((d: any) => { const x = d.data() || {}; return { uid: d.id, email: x.email || "", name: x.displayName || "", role: x.role, adminRole: x.adminRole || "", isBlocked: x.isBlocked === true }; });
      const roles = rs.docs.map((d: any) => {
        const x = d.data() || {};
        return { id: d.id, name: x.name || d.id, desc: x.desc || "", perms: cleanPerms(x.perms), updatedAt: x.updatedAt?.toMillis ? x.updatedAt.toMillis() : null, members: admins.filter((a: any) => a.adminRole === d.id).length };
      }).sort((a: any, b: any) => a.name.localeCompare(b.name, "vi"));
      return res.status(200).json({ roles, admins, catalog: PERMS, primaryOnly: PRIMARY_ONLY, fullRoleName: FULL_ROLE_NAME });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const b = req.body || {};
    const who = { updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.user?.email || ctx.uid };

    if (b.action === "save") {
      const name = str(b.name, 60);
      if (!name) throw { status: 400, error: "Hãy đặt tên nhóm." };
      const data = { name, desc: str(b.desc, 300), perms: cleanPerms(b.perms), ...who };
      if (b.id) {
        if (!ID_RE.test(String(b.id))) throw { status: 400, error: "Mã nhóm không hợp lệ." };
        const ref = col.doc(String(b.id));
        if (!(await ref.get()).exists) throw { status: 404, error: "Không tìm thấy nhóm." };
        await ref.set(data, { merge: true });
        return res.status(200).json({ success: true, id: ref.id, summary: `Sửa nhóm quản trị "${name}": ${data.perms.length} quyền` });
      }
      const ref = await col.add({ ...data, createdAt: FieldValue.serverTimestamp() });
      return res.status(200).json({ success: true, id: ref.id, summary: `Tạo nhóm quản trị "${name}": ${data.perms.length} quyền` });
    }
    if (b.action === "delete") {
      const id = String(b.id || "");
      if (!ID_RE.test(id)) throw { status: 400, error: "Mã nhóm không hợp lệ." };
      const used = await db.collection("users").where("adminRole", "==", id).limit(1).get();
      if (!used.empty) throw { status: 409, error: "Nhóm còn thành viên. Chuyển các quản trị sang nhóm khác trước khi xoá." };
      await col.doc(id).delete();
      return res.status(200).json({ success: true, summary: `Xoá nhóm quản trị ${id}` });
    }
    if (b.action === "assign") {
      const uid = String(b.uid || ""), roleId = String(b.roleId || "");
      if (!ID_RE.test(uid) || (roleId && !ID_RE.test(roleId))) throw { status: 400, error: "Tham số không hợp lệ." };
      if (PRIMARY_ADMIN_UIDS.includes(uid)) throw { status: 400, error: "Quản trị viên chính luôn có mọi quyền." };
      const uref = db.collection("users").doc(uid);
      const u = await uref.get();
      const x: any = u.exists ? u.data() || {} : {};
      if (x.role !== "admin" && x.role !== "deputy") throw { status: 400, error: "Tài khoản này chưa là Quản trị (Level 5). Cấp quyền Quản trị trong mục Tài khoản trước." };
      let roleName = FULL_ROLE_NAME;
      if (roleId) {
        const r = await col.doc(roleId).get();
        if (!r.exists) throw { status: 404, error: "Không tìm thấy nhóm." };
        roleName = String(r.data()?.name || roleId);
      }
      await uref.set({ adminRole: roleId }, { merge: true });
      return res.status(200).json({ success: true, summary: `Gán ${x.email || uid} vào nhóm "${roleName}"` });
    }
    if (b.action === "promote") {
      // v13: lần đầu lên Quản trị → nhóm "Tài khoản & dịch thuật"; đã có nhóm còn tồn tại thì giữ nhóm đó
      const uid = String(b.uid || "");
      if (!ID_RE.test(uid)) throw { status: 400, error: "Tham số không hợp lệ." };
      if (PRIMARY_ADMIN_UIDS.includes(uid) || uid === ctx.uid) throw { status: 400, error: "Không đổi vai trò của tài khoản này được." };
      const uref = db.collection("users").doc(uid);
      const u = await uref.get();
      if (!u.exists) throw { status: 404, error: "Không tìm thấy tài khoản." };
      const x: any = u.data() || {};
      if (x.deletedAt) throw { status: 409, error: "Tài khoản đang ở mục Tài khoản đã xoá. Khôi phục trước." };
      let roleId = String(x.adminRole || ""), roleName = "";
      if (roleId) { const r = ID_RE.test(roleId) ? await col.doc(roleId).get() : null; if (r?.exists) roleName = String(r.data()?.name || roleId); else roleId = ""; }
      if (!roleId) ({ id: roleId, name: roleName } = await defaultAdminRole(db, who.updatedBy));
      await uref.set({ role: "admin", adminRole: roleId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const summary = `Cấp quyền Quản trị cho ${x.email || uid}, nhóm "${roleName}"`;
      req.auditSummary = summary; req.auditTargetUid = uid; req.auditTargetEmail = x.email || "";
      return res.status(200).json({ success: true, roleId, roleName, summary });
    }
    throw { status: 400, error: "Thao tác không hợp lệ." };
  } catch (err: any) { return sendApiError(res, err); }
}
