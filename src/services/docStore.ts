/**
 * v11.15: tài liệu, thư mục, chia sẻ, cài đặt trên MySQL (hosting PHP) — dùng khi đã bật VITE_TRANSLATION_API_URL.
 * Chưa bật → các màn hình vẫn dùng Firestore như trước.
 *
 * MySQL không tự "đẩy" thay đổi như Firestore onSnapshot: sau mỗi thao tác, màn hình gọi lại danh sách;
 * các màn hình khác nghe sự kiện `meditran:docs-changed` để tải lại.
 */
import { call, isMysqlStore } from './translationStore';

export { isMysqlStore };

export interface StoredFolder { id: string; name: string; parentId: string | null; ownerId: string; createdAt: string | null }
export interface StoredDoc {
  id: string; name: string; folderId: string | null; ownerId: string; sharedWith: string[];
  driveFileId?: string; token?: string; downloadUrl: string; size: number; type: string; createdAt: string | null; clonedFrom?: string;
}

export const DOCS_CHANGED_EVENT = 'meditran:docs-changed';
/** Báo cho các màn hình khác (cây thư mục, danh sách tài liệu) tải lại */
export const notifyDocsChanged = () => { try { window.dispatchEvent(new Event(DOCS_CHANGED_EVENT)); } catch { /* SSR */ } };
/** Nghe thay đổi: sự kiện trong trang + khi quay lại tab (thiết bị khác có thể đã sửa) */
export function onDocsChanged(cb: () => void): () => void {
  const vis = () => { if (document.visibilityState === 'visible') cb(); };
  window.addEventListener(DOCS_CHANGED_EVENT, cb);
  document.addEventListener('visibilitychange', vis);
  return () => { window.removeEventListener(DOCS_CHANGED_EVENT, cb); document.removeEventListener('visibilitychange', vis); };
}

export const listDocs = (folderId: string | null) =>
  call<{ folders: StoredFolder[]; documents: StoredDoc[] }>('docsList', { folderId });
export const listAllFolders = async () => (await call<{ folders: StoredFolder[] }>('foldersAll')).folders;
export const listSharedDocs = async () => (await call<{ documents: StoredDoc[] }>('sharedList')).documents;
/** v11.20: tài liệu của chính mình đã gắn với tệp Google Drive này (mở từ Drive vẫn lưu/tải bản dịch trên tài khoản) */
export const findDocByDrive = async (driveFileId: string) => (await call<{ document: StoredDoc | null }>('docFindByDrive', { driveFileId })).document;
export const getStoredDoc = async (ownerId: string, docId: string) => (await call<{ document: StoredDoc }>('docGet', { ownerId, docId })).document;

export async function createDoc(d: {
  name: string; folderId: string | null; driveFileId?: string; token?: string; downloadUrl: string; size: number; type: string; clonedFrom?: string;
}): Promise<StoredDoc> {
  const r = await call<{ document: StoredDoc }>('docCreate', d);
  notifyDocsChanged();
  return r.document;
}
export async function updateDoc2(id: string, patch: { name?: string; folderId?: string | null }): Promise<StoredDoc> {
  const r = await call<{ document: StoredDoc }>('docUpdate', { id, ...patch });
  notifyDocsChanged();
  return r.document;
}
export const shareDoc = (id: string, email: string) =>
  call<{ status: 'added' | 'exists' | 'limit'; document: StoredDoc }>('docShare', { id, email });

export async function createFolder(name: string, parentId: string | null): Promise<StoredFolder> {
  const r = await call<{ folder: StoredFolder }>('folderCreate', { name, parentId });
  notifyDocsChanged();
  return r.folder;
}
export async function updateFolder(id: string, patch: { name?: string; parentId?: string | null }): Promise<StoredFolder> {
  const r = await call<{ folder: StoredFolder }>('folderUpdate', { id, ...patch });
  notifyDocsChanged();
  return r.folder;
}
export async function deleteFolder(id: string): Promise<void> {
  await call('folderDelete', { id });
  notifyDocsChanged();
}

export const getSetting = async <T = any>(id: 'proxyEngine'): Promise<T | null> => (await call<{ data: T | null }>('settingGet', { id })).data;
export const setSetting = async <T = any>(id: 'proxyEngine', data: T): Promise<T> => (await call<{ data: T }>('settingSet', { id, data })).data;
