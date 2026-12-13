/**
 * v11.16: hàng đợi "chưa tải lên" — bản dịch / bản dịch giữ định dạng / tóm tắt lưu lên MySQL bị lỗi (mất mạng, hosting
 * lỗi 5xx, quá tải) được giữ trong IndexedDB của trình duyệt và tự gửi lại:
 *   - khi mở ứng dụng, khi có mạng trở lại, mỗi 2 phút nếu còn mục chờ;
 *   - bấm "Tải lên lại" trong Kiểm tra hệ thống.
 * Lỗi không thể tự hết (403 không có quyền, 400/413 dữ liệu sai) → đánh dấu "lỗi", không gửi lại tự động.
 */
import { auth } from '../firebase';

export type OutboxKind = 'page' | 'layout' | 'summary';
/** v11.20: hàm gửi do translationStore đăng ký (tránh import vòng syncOutbox ⇄ translationStore) */
export interface OutboxSender {
  savePage(ownerId: string, docId: string, page: number, content: string): Promise<'saved' | 'limit' | void>;
  saveLayout(ownerId: string, docId: string, page: number, pairs: any): Promise<'saved' | 'limit' | void>;
  saveSummary(ownerId: string, docId: string, content: string, type: string, range: string): Promise<unknown>;
}
let sender: OutboxSender | null = null;
export function setOutboxSender(s: OutboxSender) { sender = s; }
export interface OutboxItem {
  key: string; kind: OutboxKind; ownerId: string; docId: string; page?: number;
  /** v11.18: tài khoản đã lưu mục này — chỉ gửi lại khi đúng tài khoản đó đăng nhập (máy dùng chung) */
  uid?: string;
  content: string; type?: string; range?: string;
  at: number; tries: number; lastError: string; permanent: boolean;
}
export const OUTBOX_EVENT = 'meditran:outbox-changed';
const DB_NAME = 'MedTranOutbox';
const STORE = 'items';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Trình duyệt không hỗ trợ IndexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req ? (req as IDBRequest<T>).result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const changed = () => { try { window.dispatchEvent(new Event(OUTBOX_EVENT)); } catch { /* */ } };

export const outboxKey = (kind: OutboxKind, ownerId: string, docId: string, page?: number, extra = '') =>
  `${kind}/${ownerId}/${docId}/${page ?? ''}${extra ? '/' + extra : ''}`;

/** Lỗi có thể tự hết sau một lúc (gửi lại được) */
export const isRetryable = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

export async function enqueue(item: Omit<OutboxItem, 'at' | 'tries' | 'permanent'> & { permanent?: boolean }) {
  try {
    const prev = await tx<OutboxItem>('readonly', (s) => s.get(item.key));
    const uid = item.uid || (await currentUid());
    await tx('readwrite', (s) => s.put({ ...item, uid, at: Date.now(), tries: (prev?.tries || 0) + 1, permanent: !!item.permanent }));
    changed();
  } catch (e) { console.warn('[Outbox] Không lưu được hàng đợi:', e); }
}
async function currentUid(): Promise<string> {
  try { return auth.currentUser?.uid || ''; } catch { return ''; }
}
/** Mục của tài khoản đang đăng nhập (mục cũ chưa gắn tài khoản coi như của chủ tài liệu) */
export async function listOutbox(): Promise<OutboxItem[]> {
  try {
    const uid = await currentUid();
    const all = (await tx<OutboxItem[]>('readonly', (s) => s.getAll())) || [];
    return all.filter((i) => uid && (i.uid ? i.uid === uid : i.ownerId === uid)).sort((a, b) => a.at - b.at);
  } catch { return []; }
}
/** v11.18: xoá TOÀN BỘ hàng đợi trên máy này (đăng xuất ở máy dùng chung) */
export async function clearOutboxAll() {
  try { await tx('readwrite', (s) => s.clear()); changed(); } catch { /* */ }
}
export async function removeOutbox(key: string) {
  try { await tx('readwrite', (s) => s.delete(key)); changed(); } catch { /* */ }
}
export async function clearPermanent() {
  for (const it of await listOutbox()) if (it.permanent) await removeOutbox(it.key);
}

let running = false;
/**
 * Gửi lại các mục đang chờ. `includePermanent` = thử cả mục đã đánh dấu lỗi (người dùng bấm tay).
 * Trả số mục đã gửi được / còn lại.
 */
export async function retryOutbox(includePermanent = false): Promise<{ sent: number; left: number; limit: number }> {
  if (running) return { sent: 0, left: (await listOutbox()).length, limit: 0 };
  running = true;
  let sent = 0, limit = 0;
  try {
    const store = sender;
    if (!store) return { sent: 0, left: (await listOutbox()).length, limit: 0 };
    for (const it of await listOutbox()) {
      if (it.permanent && !includePermanent) continue;
      try {
        let r: 'saved' | 'limit' | void = 'saved';
        if (it.kind === 'page') r = await store.savePage(it.ownerId, it.docId, it.page || 1, it.content);
        else if (it.kind === 'layout') r = await store.saveLayout(it.ownerId, it.docId, it.page || 1, JSON.parse(it.content));
        else await store.saveSummary(it.ownerId, it.docId, it.content, it.type || 'page', it.range || '');
        await removeOutbox(it.key);
        if (r === 'limit') limit++; else sent++;
      } catch (e: any) {
        const status = Number(e?.status) || 0;
        await tx('readwrite', (s) => s.put({ ...it, tries: it.tries + 1, lastError: String(e?.message || e).slice(0, 300), permanent: !isRetryable(status) }));
        if (status === 0) break; // mất kết nối: dừng, lần sau thử tiếp
      }
    }
  } finally {
    running = false;
    changed();
  }
  return { sent, left: (await listOutbox()).length, limit };
}

let timer: any = null;
/** Gọi một lần khi người dùng đã đăng nhập */
export function startOutboxAutoRetry() {
  if (timer || typeof window === 'undefined') return;
  const tick = async () => { if ((await listOutbox()).some((i) => !i.permanent)) await retryOutbox(false); };
  setTimeout(tick, 10_000);
  timer = setInterval(tick, 120_000);
  window.addEventListener('online', () => { void tick(); });
}
