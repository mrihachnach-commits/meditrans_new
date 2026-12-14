/**
 * v11.13: Lưu bản dịch trên MySQL (hosting PHP) thay cho Firestore.
 *
 * Bật bằng biến môi trường lúc build: VITE_TRANSLATION_API_URL = https://api.medtran.top/index.php
 * Không đặt biến: trên *.medtran.top tự dùng https://api.medtran.top/index.php; nơi khác (bản xem trước AI Studio,
 * máy cá nhân) chỉ lưu trên máy — Firestore rules đã chặn ghi các nhánh này từ v11.18.
 *
 * Chuyển sang MySQL: bản dịch từng trang, bản dịch giữ định dạng, tóm tắt, suất lưu online Level 1,
 * số trang đã dùng mỗi ngày; v11.15: tài liệu, thư mục, chia sẻ, cài đặt (src/services/docStore.ts). Giữ ở Firebase: đăng nhập, hồ sơ/Level, key.
 * API kiểm tra token Firebase và quyền (chủ tài liệu / được chia sẻ / quản trị viên) — xem hosting-api/index.php.
 */
import { auth, getAppCheckTokenSafe } from '../firebase';
import type { LayoutPair } from './layoutTranslationService';
import { enqueue, setOutboxSender } from './syncOutbox';

// v11.20: thiếu biến lúc build mà đang chạy trên tên miền MedTran → dùng máy chủ mặc định, không rơi về Firestore
// (Firestore rules đã chặn ghi các nhánh này từ v11.18 → nếu rơi về sẽ lỗi "Missing or insufficient permissions").
const DEFAULT_TRANSLATION_API_URL = 'https://api.medtran.top/index.php';
const onMedTranHost = (): boolean => {
  try { return /(^|\.)medtran\.top$/i.test(window.location.hostname); } catch { return false; }
};
export const TRANSLATION_API_URL: string =
  String((import.meta as any).env?.VITE_TRANSLATION_API_URL || '').trim() || (onMedTranHost() ? DEFAULT_TRANSLATION_API_URL : '');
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
async function queueOnFailure<T>(fn: () => Promise<T>, item: () => Parameters<typeof enqueue>[0], opts?: { noQueue?: boolean }): Promise<T> {
  try { return await fn(); }
  catch (e: any) {
    const status = Number(e?.status) || 0;
    if (!opts?.noQueue && (status === 0 || status === 408 || status === 429 || status >= 500)) {
      await enqueue({ ...item(), lastError: String(e?.message || e) });
      try {
        window.dispatchEvent(new CustomEvent('meditran:client-error', { detail: { kind: 'sync', code: String(status), message: 'Chưa tải lên được, đã đưa vào hàng đợi', path: item().key } }));
      } catch { /* */ }
    }
    throw e;
  }
}

/**
 * v12.0.5: hosting / tường lửa có thể chặn MỌI yêu cầu trình duyệt gửi từ trang web tới api.medtran.top
 * (gõ địa chỉ trực tiếp vẫn vào được) → "Failed to fetch". Gặp lỗi mạng thì gửi qua cầu nối cùng tên miền /api/store
 * (máy chủ MedTran chuyển tiếp sang API PHP, kèm mã đăng nhập). Ghi nhớ 12 giờ để không phải thử lại mỗi lần.
 */
const PROXY_URL = '/api/store';
const PROXY_KEY = 'medtran_api_proxy_until';
let proxyMode = (() => { try { return Number(localStorage.getItem(PROXY_KEY) || 0) > Date.now(); } catch { return false; } })();
const rememberProxy = () => { proxyMode = true; try { localStorage.setItem(PROXY_KEY, String(Date.now() + 12 * 3600_000)); } catch { /* */ } };

async function sendRequest(body: Record<string, unknown>, token: string, appCheckToken: string | null, via: 'direct' | 'proxy' | 'simple'): Promise<Response> {
  if (via === 'simple') {
    return fetch(TRANSLATION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...body, _auth: token, ...(appCheckToken ? { _ac: appCheckToken } : {}) }),
    });
  }
  return fetch(via === 'proxy' ? PROXY_URL : TRANSLATION_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(appCheckToken ? { 'X-Firebase-AppCheck': appCheckToken } : {}) },
    body: JSON.stringify(body),
  });
}

export async function call<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new TranslationApiError(401, 'Chưa đăng nhập.');
  const send = async (force: boolean) => {
    const token = await user.getIdToken(force);
    const appCheckToken = await getAppCheckTokenSafe();
    const body = { action, ...payload };
    if (proxyMode) return sendRequest(body, token, appCheckToken, 'proxy');
    try {
      return await sendRequest(body, token, appCheckToken, 'direct');
    } catch (e) {
      const r = await sendRequest(body, token, appCheckToken, 'proxy'); // bị chặn → đi qua máy chủ MedTran
      rememberProxy();
      console.warn('[MySQL] Trình duyệt không gọi thẳng được API lưu bản dịch; chuyển sang cầu nối /api/store.', e);
      return r;
    }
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

/**
 * v11.18: phiên bản (thời điểm lưu, giây) của từng trang đã biết trên máy này — gửi kèm khi lưu để máy chủ từ chối (409)
 * nếu trang đã được lưu từ máy khác sau đó, thay vì ghi đè im lặng.
 */
const versions = new Map<string, number>();
const vKey = (ownerId: string, docId: string, kind: 'text' | 'layout', page: number) => `${ownerId}/${docId}/${kind}/${page}`;
export const PAGE_CONFLICT_EVENT = 'meditran:page-conflict';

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
    for (const [k, v] of Object.entries(j.versions || {})) {
      const [kind, n] = k.split('/');
      const page = parseInt(n, 10);
      if ((kind === 'text' || kind === 'layout') && page > 0 && Number.isFinite(Number(v))) versions.set(vKey(ownerId, docId, kind, page), Number(v));
    }
    return { pages, layout, summaries: Array.isArray(j.summaries) ? j.summaries : [] };
  });
  inflight.set(key, { at: Date.now(), p });
  p.catch(() => inflight.delete(key));
  return p;
}

const forget = (ownerId: string, docId: string) => inflight.delete(`${ownerId}/${docId}`);

/** 409 = trang đã được lưu từ máy khác → báo giao diện (không đưa vào hàng đợi gửi lại) */
async function withConflict<T>(p: Promise<T>, ownerId: string, docId: string, page: number): Promise<T> {
  try { return await p; }
  catch (e: any) {
    if (Number(e?.status) === 409) {
      try { window.dispatchEvent(new CustomEvent(PAGE_CONFLICT_EVENT, { detail: { ownerId, docId, page, message: e?.message } })); } catch { /* */ }
    }
    throw e;
  }
}

/** Kết quả lưu: 'saved' | 'limit' (Level 1 hết 5 trang lưu online) */
export async function savePageRemote(ownerId: string, docId: string, page: number, content: string, opts?: { noQueue?: boolean }): Promise<'saved' | 'limit'> {
  const vk = vKey(ownerId, docId, 'text', page);
  const j = await queueOnFailure(() => withConflict(call<any>('savePage', { ownerId, docId, page, content, ...(versions.has(vk) ? { baseVersion: versions.get(vk) } : {}) }), ownerId, docId, page),
    () => ({ key: `page/${ownerId}/${docId}/${page}`, kind: 'page', ownerId, docId, page, content, lastError: '' }), opts);
  forget(ownerId, docId);
  if (Number.isFinite(Number(j.version))) versions.set(vk, Number(j.version));
  return j.saved ? 'saved' : 'limit';
}

export async function saveLayoutRemote(ownerId: string, docId: string, page: number, pairs: LayoutPair[], opts?: { noQueue?: boolean }): Promise<'saved' | 'limit'> {
  const content = JSON.stringify(pairs);
  const vk = vKey(ownerId, docId, 'layout', page);
  const j = await queueOnFailure(() => withConflict(call<any>('saveLayout', { ownerId, docId, page, content, ...(versions.has(vk) ? { baseVersion: versions.get(vk) } : {}) }), ownerId, docId, page),
    () => ({ key: `layout/${ownerId}/${docId}/${page}`, kind: 'layout', ownerId, docId, page, content, lastError: '' }), opts);
  forget(ownerId, docId);
  if (Number.isFinite(Number(j.version))) versions.set(vk, Number(j.version));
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

/** v11.18: quản trị viên đổi Level / vai trò / khoá tài khoản → xoá bộ đệm quyền (5 phút) của tài khoản đó trên hosting. */
export async function clearUserPermissionCache(uid: string): Promise<void> {
  if (!isMysqlStore()) return;
  try { await call('clearUserCache', { uid }); } catch (e) { console.warn('[MySQL] Không xoá được bộ đệm quyền:', e); }
}

// v11.20: đăng ký hàm gửi cho hàng đợi "chưa tải lên" (gửi lại thì không đưa vào hàng đợi lần nữa)
setOutboxSender({
  savePage: (o, d, p, c) => savePageRemote(o, d, p, c, { noQueue: true }),
  saveLayout: (o, d, p, pairs) => saveLayoutRemote(o, d, p, pairs, { noQueue: true }),
  saveSummary: (o, d, c, t, r) => saveSummaryRemote(o, d, c, t, r, { noQueue: true }),
});

/** v12.0.4: dò từng bước kết nối từ trình duyệt này tới máy chủ lưu bản dịch (Quản trị → Kiểm tra hệ thống) */
export type ConnStep = { label: string; ok: boolean; detail: string };
export async function browserConnectionTest(): Promise<{ origin: string; url: string; steps: ConnStep[] }> {
  const steps: ConnStep[] = [];
  const origin = (() => { try { return window.location.origin; } catch { return ''; } })();
  const url = TRANSLATION_API_URL;
  const run = async (label: string, fn: () => Promise<string>) => {
    const t0 = performance.now();
    try { const d = await fn(); steps.push({ label, ok: true, detail: `${d} · ${Math.round(performance.now() - t0)} ms` }); return true; }
    catch (e: any) { steps.push({ label, ok: false, detail: String(e?.message || e) }); return false; }
  };
  if (!/^https:\/\//.test(url)) {
    steps.push({ label: 'Địa chỉ máy chủ', ok: false, detail: url ? `Không phải https: ${url} (trình duyệt chặn khi trang chạy https)` : 'Chưa cấu hình VITE_TRANSLATION_API_URL' });
    return { origin, url, steps };
  }
  const readJson = async (r: Response) => {
    const txt = await r.text();
    try { const j = JSON.parse(txt); return `HTTP ${r.status} ${JSON.stringify(j).slice(0, 120)}`; }
    catch { return `HTTP ${r.status}, không phải JSON (có thể là trang chặn của tường lửa): ${txt.replace(/\s+/g, ' ').slice(0, 120)}`; }
  };
  await run('1. Gọi thử (GET, có kiểm tra nguồn gọi)', async () => readJson(await fetch(url, { cache: 'no-store' })));
  await run('2. Gửi JSON (trình duyệt gửi OPTIONS trước)', async () => readJson(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'health' }) })));
  await run('3. Gửi dạng đơn giản (không OPTIONS)', async () => readJson(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ action: 'health' }) })));
  const user = auth.currentUser;
  let token = '';
  await run('4. Lấy mã đăng nhập Firebase', async () => { if (!user) throw new Error('Chưa đăng nhập'); token = await user.getIdToken(); return `dài ${token.length} ký tự`; });
  const ac = await getAppCheckTokenSafe();
  steps.push({ label: '5. Mã App Check', ok: true, detail: ac ? 'có' : 'không có (chưa bật App Check — bình thường)' });
  if (token) {
    await run('6. Gọi có đăng nhập (header Authorization)', async () => readJson(await sendRequest({ action: 'usageGet', day: new Date().toISOString().slice(0, 10) }, token, ac, 'direct')));
    await run('7. Gọi có đăng nhập (dạng đơn giản)', async () => readJson(await sendRequest({ action: 'usageGet', day: new Date().toISOString().slice(0, 10) }, token, ac, 'simple')));
    await run('8. Qua cầu nối máy chủ MedTran (/api/store)', async () => readJson(await sendRequest({ action: 'usageGet', day: new Date().toISOString().slice(0, 10) }, token, ac, 'proxy')));
  }
  steps.push({ label: 'Cách ứng dụng đang dùng', ok: true, detail: proxyMode ? 'qua cầu nối /api/store' : 'gọi thẳng api.medtran.top' });
  return { origin, url, steps };
}
