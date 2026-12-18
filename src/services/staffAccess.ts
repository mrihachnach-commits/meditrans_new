import { useSyncExternalStore } from 'react';

/**
 * v12.23: quyền nhóm quản trị của người đang đăng nhập, dùng chung cho mọi màn hình Quản trị
 * (ẩn nút Xoá khi nhóm không có quyền "delete"…). Máy chủ và quy tắc Firestore vẫn là nơi kiểm tra thật.
 * null = chưa tải → coi như đủ quyền để không khoá nhầm (giữ cách làm của v12.20).
 */
type Access = { primary: boolean; perms: string[] } | null;
let current: Access = null;
const subs = new Set<() => void>();

export function setStaffAccess(v: Access) {
  current = v;
  subs.forEach(f => f());
}
export function staffCan(perm: string): boolean {
  return !current || current.primary || current.perms.includes(perm);
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Hook: true nếu nhóm quản trị của người dùng có quyền `perm`. */
export function useStaffCan(perm: string): boolean {
  return useSyncExternalStore(subscribe, () => staffCan(perm), () => true);
}
