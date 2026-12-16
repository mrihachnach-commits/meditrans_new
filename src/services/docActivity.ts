/** v12.19: ghi nhật ký thao tác tài liệu (quản trị viên xem được) + kích hoạt thông báo chia sẻ. Không bao giờ ném lỗi. */
import { auth } from '../firebase';

export type DocAction =
  | 'view' | 'upload' | 'save_drive' | 'open_drive' | 'download' | 'rename' | 'move' | 'delete'
  | 'folder_create' | 'folder_rename' | 'folder_move' | 'folder_delete'
  | 'share' | 'accept' | 'decline' | 'copy' | 'export';

export interface DocActInfo { docId?: string; docName?: string; ownerId?: string; target?: string; ok?: boolean; detail?: string }

const dev = () => {
  try {
    const w = window.innerWidth, coarse = matchMedia('(pointer: coarse)').matches;
    return coarse && w < 768 ? 'phone' : coarse && w < 1280 ? 'tablet' : 'pc';
  } catch { return 'pc'; }
};
const short = (e: any) => String(e?.message || e || '').replace(/\s+/g, ' ').slice(0, 300);

export async function logDocAction(action: DocAction, info: DocActInfo = {}): Promise<void> {
  try {
    const u = auth.currentUser;
    if (!u || u.isAnonymous) return;
    const token = await u.getIdToken();
    const body = { type: 'docact', action, ...info, detail: info.detail ? short(info.detail) : undefined, dev: dev() };
    await fetch('/api/site', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  } catch { /* nhật ký không được làm hỏng thao tác chính */ }
}
export const errText = short;
