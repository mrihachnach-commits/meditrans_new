import { verifyUserToken, isPrimaryAdminToken, requireAdminDb } from "../../api/_utils.js";
import { PERM_IDS, PERM_LABEL, cleanPerms, FULL_ROLE_NAME } from "../../src/services/adminPerms.js";

/**
 * v12.20: quyền của người gọi theo nhóm quản trị.
 *  - Quản trị viên chính (Level 6): mọi quyền.
 *  - Quản trị (role admin/deputy) chưa gán nhóm (adminRole rỗng): Toàn quyền như trước.
 *  - Đã gán nhóm: chỉ các quyền của nhóm (adminRoles/{id}.perms). Nhóm không còn tồn tại → không có quyền nào.
 */
export interface StaffCtx { user: any; uid: string; primary: boolean; perms: string[]; roleId: string; roleName: string }

export async function staffContext(req: any): Promise<StaffCtx> {
  const user: any = await verifyUserToken(req);
  const uid = String(user?.uid || "");
  if (isPrimaryAdminToken(user)) return { user, uid, primary: true, perms: [...PERM_IDS], roleId: "", roleName: "Quản trị viên chính" };
  const db = requireAdminDb();
  const snap = await db.collection("users").doc(uid).get();
  const p: any = snap.exists ? snap.data() || {} : {};
  if (p.isBlocked === true) throw { status: 403, error: "Tài khoản của bạn đã bị khóa." };
  if (p.role !== "admin" && p.role !== "deputy") throw { status: 403, error: "Bạn không có quyền quản trị." };
  const roleId = String(p.adminRole || "");
  if (!roleId) return { user, uid, primary: false, perms: [...PERM_IDS], roleId: "", roleName: FULL_ROLE_NAME };
  const r = await db.collection("adminRoles").doc(roleId).get();
  if (!r.exists) return { user, uid, primary: false, perms: [], roleId, roleName: "(nhóm đã xoá)" };
  const d: any = r.data() || {};
  return { user, uid, primary: false, perms: cleanPerms(d.perms), roleId, roleName: String(d.name || roleId) };
}

export function assertPerm(ctx: StaffCtx, perm: string | string[]) {
  const need = Array.isArray(perm) ? perm : [perm];
  if (ctx.primary || need.some(p => ctx.perms.includes(p))) return;
  throw { status: 403, error: `Nhóm quản trị "${ctx.roleName}" chưa có quyền: ${need.map(p => PERM_LABEL[p] || p).join(" / ")}. Nhờ quản trị viên chính cấp thêm quyền.` };
}

export async function requirePerm(req: any, perm: string | string[]): Promise<StaffCtx> {
  const ctx = await staffContext(req);
  assertPerm(ctx, perm);
  return ctx;
}
