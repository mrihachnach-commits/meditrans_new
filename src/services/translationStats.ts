/**
 * v12.15: Thống kê dịch — gom số trang dịch trên máy rồi gửi theo đợt lên /api/site (type: 'stats').
 *
 * Ghi cho MỌI Level (khác bộ đếm hạn mức usageTracker chỉ dành cho Level 1). Không gửi nội dung tài liệu:
 * chỉ số trang, thời gian, lý do lỗi đã phân loại và số tài liệu khác nhau (đếm bằng mã băm trên máy).
 * Gửi sau 20 giây yên lặng, khi đủ 15 trang, hoặc khi người dùng rời trang (fetch keepalive).
 * Gửi lỗi → giữ lại trong localStorage, gửi bù lần sau.
 */
import { redactKeys } from '../utils/redactKeys';
import { auth } from '../firebase';
import { getTodayDateString } from './usageTracker';

export type StatKind = 'normal' | 'advanced' | 'layout' | 'summary';
export type StatErr = 'quota' | 'key' | 'network' | 'blocked' | 'other';
type Cell = { ok: number; fail: number; ms: number; redo: number };
/** v12.17: chi tiết 1 lỗi để quản trị xem / gửi lại cho người sửa — đã xoá key, token, email trước khi gửi */
export interface ErrDetail { k: StatKind; r: StatErr; st?: number; name?: string; msg: string; stack?: string; pg?: number; eng?: string; lv?: number; at: number }
interface Batch { day: string; c: Partial<Record<StatKind, Cell>>; err: Partial<Record<StatErr, number>>; docs: number; n: number; errs?: ErrDetail[] }

const PENDING_KEY = 'medtran_stats_pending';
const APP_VERSION = '19.7.0';
const DOCS_KEY = 'medtran_stats_docs';
// v19.7: gửi gộp mỗi 60 giây hoặc 40 trang (trước 20 giây / 15 trang) — mỗi lần gửi là 2 lượt ghi Firestore
const FLUSH_AFTER_MS = 60_000;
const FLUSH_AT = 40;

let batch: Batch | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;

const emptyBatch = (day: string): Batch => ({ day, c: {}, err: {}, docs: 0, n: 0 });

function deviceKind(): 'phone' | 'tablet' | 'pc' {
  try {
    const w = Math.min(window.innerWidth, window.screen?.width || window.innerWidth);
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    if (w < 640) return 'phone';
    if (coarse && w < 1100) return 'tablet';
  } catch { /* */ }
  return 'pc';
}

/** Phân loại lỗi thành vài nhóm dễ hiểu cho quản trị (không gửi nội dung lỗi) */
export function classifyError(e: unknown): StatErr {
  const m = String((e as any)?.message || e || '').toLowerCase();
  const st = Number((e as any)?.status || (e as any)?.code) || 0;
  if (st === 429 || /quota|resource_exhausted|rate limit|too many|hạn mức|vượt giới hạn/.test(m)) return 'quota';
  if (st === 401 || st === 403 || /api key|api_key|permission|unauthori|key khả dụng|invalid key|chưa có key/.test(m)) return 'key';
  if (/failed to fetch|network|timeout|timed out|mạng|econn|503|502|504|overloaded|unavailable/.test(m)) return 'network';
  if (/safety|blocked|recitation|prohibited|bị chặn/.test(m)) return 'blocked';
  return 'other';
}

/** Xoá mọi thứ nhạy cảm khỏi nội dung lỗi: API key, token, tham số key=, email; cắt ngắn */
export function sanitizeErrorText(t: unknown, max = 300): string {
  return redactKeys(String(t ?? ''))
    .replace(/AIza[0-9A-Za-z_\-]{20,}/g, '[key]')
    .replace(/\b(sk|pk|rk|gsk|xai)-[A-Za-z0-9_\-]{8,}/g, '[key]')
    .replace(/([?&](?:key|api_key|apikey|token|access_token|auth)=)[^&\s"']+/gi, '$1[ẩn]')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [ẩn]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/[A-Za-z0-9_\-]{40,}/g, '[…]')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

export const isAbortError = (e: unknown): boolean =>
  (e as any)?.name === 'AbortError' || /aborted|abort/i.test(String((e as any)?.message || ''));

function hashDoc(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Lần đầu tài liệu này được dịch trong ngày → true (đếm "số tài liệu") */
function firstDocToday(day: string, doc?: string | null): boolean {
  if (!doc) return false;
  try {
    const raw = JSON.parse(localStorage.getItem(DOCS_KEY) || '{}');
    const list: string[] = raw.day === day && Array.isArray(raw.list) ? raw.list : [];
    const h = hashDoc(doc);
    if (list.includes(h)) return false;
    list.push(h);
    localStorage.setItem(DOCS_KEY, JSON.stringify({ day, list: list.slice(-300) }));
    return true;
  } catch { return false; }
}

export function trackTranslation(kind: StatKind, opts: { ok: boolean; pages?: number; ms?: number; doc?: string | null; redo?: boolean; error?: unknown; page?: number; engine?: string; level?: number }) {
  try {
    if (!auth.currentUser) return;
    const day = getTodayDateString();
    if (batch && batch.day !== day) { void flushStats(); }
    if (!batch) batch = emptyBatch(day);
    const pages = Math.max(1, Math.floor(opts.pages || 1));
    const cell = (batch.c[kind] ||= { ok: 0, fail: 0, ms: 0, redo: 0 });
    if (opts.ok) {
      cell.ok += pages;
      cell.ms += Math.max(0, Math.round(opts.ms || 0));
      if (opts.redo) cell.redo += pages;
      if (firstDocToday(day, opts.doc)) batch.docs += 1;
    } else {
      cell.fail += 1;
      const r = classifyError(opts.error);
      batch.err[r] = (batch.err[r] || 0) + 1;
      // v12.17: lưu chi tiết lỗi (tối đa 40 lỗi mỗi đợt gửi)
      const e: any = opts.error;
      const list = (batch.errs ||= []);
      if (list.length < 40) {
        const st = Number(e?.status || e?.code || (String(e?.message || '').match(/\((\d{3})\)/) || [])[1]) || undefined;
        list.push({
          k: kind, r, st: st && st >= 100 && st < 600 ? st : undefined,
          name: sanitizeErrorText(e?.name, 40) || undefined,
          msg: sanitizeErrorText(e?.message ?? e, 300) || '(không có nội dung lỗi)',
          stack: r === 'other' ? sanitizeErrorText(String(e?.stack || '').split('\n').slice(1, 4).join(' | '), 240) || undefined : undefined,
          pg: opts.page, eng: opts.engine, lv: opts.level, at: Date.now(),
        });
      }
    }
    batch.n += 1;
    if (batch.n >= FLUSH_AT) { void flushStats(); return; }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void flushStats(); }, FLUSH_AFTER_MS);
  } catch { /* thống kê không bao giờ làm hỏng việc dịch */ }
}

function readPending(): Batch[] {
  try { const v = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); return Array.isArray(v) ? v.slice(-20) : []; } catch { return []; }
}
function writePending(list: Batch[]) {
  try {
    if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-20)));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* */ }
}

export async function flushStats(opts?: { keepalive?: boolean }) {
  if (timer) { clearTimeout(timer); timer = null; }
  const queue = readPending();
  if (batch && batch.n) { queue.push(batch); batch = null; }
  if (!queue.length) return;
  writePending(queue);
  if (sending) return;
  const user = auth.currentUser;
  if (!user) return;
  sending = true;
  try {
    const token = await user.getIdToken();
    const dev = deviceKind();
    const left: Batch[] = [];
    for (const b of queue) {
      try {
        const r = await fetch('/api/site', {
          method: 'POST', keepalive: !!opts?.keepalive,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ type: 'stats', day: b.day, c: b.c, err: b.err, docs: b.docs, dev, errs: b.errs || [], v: APP_VERSION }),
        });
        if (!r.ok && (r.status >= 500 || r.status === 429)) left.push(b); // 4xx khác: bỏ (dữ liệu sai, không gửi lại mãi)
      } catch { left.push(b); }
    }
    writePending(left);
  } catch { /* giữ trong hàng đợi */ } finally { sending = false; }
}

if (typeof window !== 'undefined') {
  window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushStats({ keepalive: true }); });
  window.addEventListener('pagehide', () => { void flushStats({ keepalive: true }); });
  // gửi bù đợt còn kẹt từ lần trước
  setTimeout(() => { void flushStats(); }, 15_000);
}
