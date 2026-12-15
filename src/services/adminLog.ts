/**
 * v12.5: ghi Nhật ký quản trị cho các thao tác ứng dụng ghi thẳng Firestore
 * (đổi Level, gói Lưu trữ, khoá, vai trò, cấu hình, trợ lý, hội thoại…).
 * Thao tác qua /api/admin/* do máy chủ tự ghi (lib/notify/adminLog.ts).
 * Quy tắc Firestore: chỉ Quản trị (Level 5+) tạo được, đúng tên mình, không sửa; chỉ Quản trị viên chính xoá.
 * Không bao giờ truyền mật khẩu, key hay nội dung dài vào đây.
 */
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db, auth } from '../firebase';

export function logAdminAction(action: string, summary: string, target?: { uid?: string; email?: string }) {
  const u = auth.currentUser;
  if (!u) return;
  const entry: Record<string, any> = {
    actorUid: u.uid,
    actorEmail: (u.email || '').toLowerCase(),
    action: action.slice(0, 60),
    summary: summary.slice(0, 400),
    source: 'app',
    at: serverTimestamp(),
  };
  if (target?.uid) entry.targetUid = target.uid.slice(0, 128);
  if (target?.email) entry.targetEmail = target.email.toLowerCase().slice(0, 254);
  void addDoc(collection(db, 'adminLogs'), entry).catch(e => console.warn('[adminLog]', e?.code || e?.message));
}
