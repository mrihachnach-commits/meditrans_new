/**
 * v11.16: gom lỗi phía trình duyệt (Firestore, hết hạn mức, MySQL, đồng bộ) về nhật ký lỗi trên MySQL
 * để Quản trị viên xem trong "Kiểm tra hệ thống".
 *
 * Các nơi phát hiện lỗi chỉ cần phát sự kiện `meditran:client-error` (không phụ thuộc module này → tránh vòng import):
 *   window.dispatchEvent(new CustomEvent('meditran:client-error', { detail: { kind, code, message, path } }))
 * Cùng một lỗi chỉ gửi 1 lần / 10 phút; tối đa 30 lần mỗi phiên.
 */
import { redactKeys } from '../utils/redactKeys';
import { auth } from '../firebase';
import { call, isMysqlStore } from './translationStore';

export const CLIENT_ERROR_EVENT = 'meditran:client-error';
export type ClientErrorKind = 'firestore' | 'quota' | 'permission' | 'mysql' | 'sync' | 'auth' | 'other';
export interface ClientErrorInfo { kind: ClientErrorKind; code?: string; message?: string; path?: string }

const sent = new Map<string, number>();
let total = 0;

export function emitClientError(info: ClientErrorInfo) {
  try { window.dispatchEvent(new CustomEvent(CLIENT_ERROR_EVENT, { detail: info })); } catch { /* không có window */ }
}

async function send(info: ClientErrorInfo) {
  if (!isMysqlStore() || !auth.currentUser) return;
  const key = `${info.kind}|${info.code || ''}|${info.path || ''}|${(info.message || '').slice(0, 120)}`;
  const last = sent.get(key) || 0;
  if (Date.now() - last < 10 * 60_000 || total >= 30) return;
  sent.set(key, Date.now());
  total++;
  try {
    await call('logError', {
      kind: info.kind, code: String(info.code || '').slice(0, 64),
      message: redactKeys(String(info.message || '')).slice(0, 500), path: redactKeys(String(info.path || '')).slice(0, 200),
    });
  } catch { /* máy chủ lỗi: thôi */ }
}

let started = false;
/** Gọi một lần khi mở ứng dụng */
export function startErrorReporting() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener(CLIENT_ERROR_EVENT, (e: Event) => {
    const d = (e as CustomEvent).detail as ClientErrorInfo | undefined;
    if (d && d.kind) void send(d);
  });
}
