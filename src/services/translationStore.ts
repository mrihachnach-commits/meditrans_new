/**
 * v11.13: Lưu bản dịch trên MySQL (hosting PHP) thay cho Firestore.
 *
 * Bật bằng biến môi trường lúc build: VITE_TRANSLATION_API_URL = https://api.medtran.top/index.php
 * Không đặt biến → web dùng Firestore như trước (không đổi gì).
 *
 * Chuyển sang MySQL: bản dịch từng trang, bản dịch giữ định dạng, tóm tắt, suất lưu online Level 1,
 * số trang đã dùng mỗi ngày; v11.15: tài liệu, thư mục, chia sẻ, cài đặt (src/services/docStore.ts). Giữ ở Firebase: đăng nhập, hồ sơ/Level, key.
 * API kiểm tra token Firebase và quyền (chủ tài liệu / được chia sẻ / quản trị viên) — xem hosting-api/index.php.
 */
import { auth } from '../firebase';
import type { LayoutPair } from './layoutTranslationService';

export const TRANSLATION_API_URL: string = String((import.meta as any).env?.VITE_TRANSLATION_API_URL || '').trim();
export const isMysqlStore = (): boolean => /^https?:\/\//.test(TRANSLATION_API_URL);

export class TranslationApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

// v11.16: báo lỗi MySQL cho "Kiểm tra hệ thống" (qua sự kiện, xem errorReport.ts)
function reportMysql(status: number, action: string, message: string) {
  try {
    window.dispatchEvent(new CustomEvent('meditran:client-error', { detail: { kind: 'mysql', code: String(status), message, path: action } }));
  } catch { /* */ }
}

/** v11.16: lưu lỗi tạm thời (mất mạng, 5xx) → đưa vào hàng đợi "chưa tải lên" để tự gửi lại */
async function queueOnFailure<T>(fn: () => Promise<T>, item: () => Parameters<typeof import('./syncOutbox').enqueue>[0], opts?: { noQueue?: boolean }): Promise<T> {
  try { return await fn(); }
  catch (e: any) {
    const status = Number(e?.status) || 0;
    if (!opts?.noQueue && (status === 0 || status === 408 || status === 429 || status >= 500)) {
      const m = await import('./syncOutbox');
      await m.enqueue({ ...item(), lastError: String(e?.message || e) });
      try {
        window.dispatchEvent(new CustomEvent('meditran:client-error', { detail: { kind: 'sync', code: String(status), message: 'Chưa tải lên được, đã đưa vào hàng đợi', path: item().key } }));
      } catch { /* */ }
    }
    throw e;
  }
}

export async function call<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new TranslationApiError(401, 'Chưa đăng nhập.');
  const send = async (force: boolean) => {
    const token = await user.getIdToken(force);
    return fetch(TRANSLATION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...payload }),
    });
  };
  let r: Response;
  try {
    r = await send(false);
    if (r.status === 401) r = await send(true); // token vừa hết hạn → lấy token mới, thử lại một lần
  } catch {
    if (action !== 'logError') reportMysql(0, action, 'Không kết nối được máy chủ lưu bản dịch');
    throw new TranslationApiError(0, 'Không kết nối được máy chủ lưu bản dịch.');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (action !== 'logError' && (r.status >= 500 || r.status === 429)) reportMysql(r.status, action, j?.error || '');
    throw new TranslationApiError(r.status, j?.error || `Máy chủ lưu bản dịch lỗi ${r.status}`);
  }
  return j as T;
}

export interface DocTranslations {
  pages: Record<number, { content: string; status: string }>;
  layout: Record<number, LayoutPair[]>;
  summaries: Array<{ id: number; content: string; type: string; range: string; createdAt: string }>;
}

// Trang dịch thường và bản dịch giữ định dạng cùng tải một lần cho mỗi tài liệu (gộp yêu cầu trong 10 giây)
const inflight = new Map<string, { at: number; p: Promise<DocTranslations> }>();

export function loadDocTranslations(ownerId: string, docId: string, fresh = false): Promise<DocTranslations> {
  const key = `${ownerId}/${docId}`;
  const hit = inflight.get(key);
  if (!fresh && hit && Date.now() - hit.at < 10_000) return hit.p;
  const p = call<any>('load', { ownerId, docId }).then((j) => {
    const pages: DocTranslations['pages'] = {};
    for (const [n, v] of Object.entries(j.pages || {})) {
      const page = parseInt(n, 10);
      if (page > 0 && v && typeof (v as any).content === 'string') pages[page] = { content: (v as any).content, status: (v as any).status || 'success' };
    }
    const layout: DocTranslations['layout'] = {};
    for (const [n, v] of Object.entries(j.layout || {})) {
      const page = parseInt(n, 10);
      try {
        const pairs = (JSON.parse(String(v)) as any[]).filter((x) => x && typeof x.s === 'string' && typeof x.v === 'string').map((x) => ({ s: x.s, v: x.v }));
        if (page > 0 && pairs.length) layout[page] = pairs;
      } catch { /* trang hỏng → bỏ qua */ }
    }
    return { pages, layout, summaries: Array.isArray(j.summaries) ? j.summaries : [] };
  });
  inflight.set(key, { at: Date.now(), p });
  p.catch(() => inflight.delete(key));
  return p;
}

const forget = (ownerId: string, docId: string) => inflight.delete(`${ownerId}/${docId}`);

/** Kết quả lưu: 'saved' | 'limit' (Level 1 hết 5 trang lưu online) */
export async function savePageRemote(ownerId: string, docId: string, page: number, content: string, opts?: { noQueue?: boolean }): Promise<'saved' | 'limit'> {
  const j = await queueOnFailure(() => call<any>('savePage', { ownerId, docId, page, content }),
    () => ({ key: `page/${ownerId}/${docId}/${page}`, kind: 'page', ownerId, docId, page, content, lastError: '' }), opts);
  forget(ownerId, docId);
  return j.saved ? 'saved' : 'limit';
}

export async function saveLayoutRemote(ownerId: string, docId: string, page: number, pairs: LayoutPair[], opts?: { noQueue?: boolean }): Promise<'saved' | 'limit'> {
  const content = JSON.stringify(pairs);
  const j = await queueOnFailure(() => call<any>('saveLayout', { ownerId, docId, page, content }),
    () => ({ key: `layout/${ownerId}/${docId}/${page}`, kind: 'layout', ownerId, docId, page, content, lastError: '' }), opts);
  forget(ownerId, docId);
  return j.saved ? 'saved' : 'limit';
}

export async function saveSummaryRemote(ownerId: string, docId: string, content: string, type: string, range: string, opts?: { noQueue?: boolean }): Promise<void> {
  await queueOnFailure(() => call('saveSummary', { ownerId, docId, content, type, range }),
    () => ({ key: `summary/${ownerId}/${docId}/${range}/${Date.now()}`, kind: 'summary', ownerId, docId, content, type, range, lastError: '' }), opts);
  forget(ownerId, docId);
}

export async function getCloudSlots(): Promise<string[]> {
  const j = await call<any>('slots');
  return Array.isArray(j.keys) ? j.keys : [];
}

export async function copyDocRemote(srcOwner: string, srcDoc: string, dstDoc: string): Promise<number> {
  const j = await call<any>('copyDoc', { srcOwner, srcDoc, dstDoc });
  return Number(j.copied) || 0;
}

export async function deleteDocRemote(ownerId: string, docId: string): Promise<void> {
  await call('deleteDoc', { ownerId, docId });
  forget(ownerId, docId);
}

export interface DailyCounts { normal: number; layout: number; summary: number }
export const usageGetRemote = (day: string) => call<DailyCounts>('usageGet', { day });
export const usageSetRemote = (day: string, c: DailyCounts) => call<DailyCounts>('usageSet', { day, ...c });
