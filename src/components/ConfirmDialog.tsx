/**
 * v11.20: hộp xác nhận / thông báo trong trang, thay cho window.confirm / window.alert.
 * Trình duyệt trong iframe, webview (Zalo, Facebook…) hay chặn confirm() → trả false ngay, làm kẹt thao tác
 * (ví dụ đăng xuất). Hộp này luôn hiện được và dùng được bằng bàn phím (Enter = đồng ý, Esc = huỷ).
 *
 *   if (!(await askConfirm({ message: 'Xoá?', danger: true }))) return;
 *   await showAlert('Không tải được tệp');
 *
 * Cần một <ConfirmHost /> trong cây giao diện (đặt ở App).
 */
import React from 'react';

export interface ConfirmOptions {
  title?: string;
  message: string;
  okText?: string;
  cancelText?: string;
  /** Nút đồng ý màu đỏ (xoá, thao tác không hoàn tác) */
  danger?: boolean;
  /** Chỉ một nút (thông báo) */
  alertOnly?: boolean;
}

type Pending = ConfirmOptions & { resolve: (v: boolean) => void };
const EVENT = 'meditran:confirm';

export function askConfirm(opts: ConfirmOptions | string): Promise<boolean> {
  const o = typeof opts === 'string' ? { message: opts } : opts;
  return new Promise<boolean>(resolve => {
    const host = (window as any).__mtConfirmHost as boolean | undefined;
    if (!host) {
      // Chưa có hộp trong trang (hiếm): dùng hộp của trình duyệt
      try { resolve(o.alertOnly ? (window.alert(o.message), true) : window.confirm(o.message)); } catch { resolve(false); }
      return;
    }
    window.dispatchEvent(new CustomEvent<Pending>(EVENT, { detail: { ...o, resolve } }));
  });
}

export const showAlert = (message: string, title?: string) =>
  askConfirm({ message, title, alertOnly: true, okText: 'Đã hiểu' }).then(() => undefined);

export const ConfirmHost: React.FC = () => {
  const [queue, setQueue] = React.useState<Pending[]>([]);
  const okRef = React.useRef<HTMLButtonElement>(null);
  const current = queue[0];

  React.useEffect(() => {
    (window as any).__mtConfirmHost = true;
    const on = (e: Event) => setQueue(q => [...q, (e as CustomEvent<Pending>).detail]);
    window.addEventListener(EVENT, on);
    return () => { (window as any).__mtConfirmHost = false; window.removeEventListener(EVENT, on); };
  }, []);

  const close = React.useCallback((v: boolean) => {
    setQueue(q => { q[0]?.resolve(v); return q.slice(1); });
  }, []);

  React.useEffect(() => {
    if (!current) return;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(!!current.alertOnly); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, close]);

  if (!current) return null;
  return (
    <div className="fixed inset-0 z-[300] flex items-end sm:items-center justify-center bg-slate-900/40 p-4" role="presentation"
      onMouseDown={e => { if (e.target === e.currentTarget) close(!!current.alertOnly); }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="mt-confirm-title" aria-describedby="mt-confirm-msg"
        className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 p-5">
        <h2 id="mt-confirm-title" className="text-sm font-semibold text-slate-800">
          {current.title || (current.alertOnly ? 'Thông báo' : 'Xác nhận')}
        </h2>
        <p id="mt-confirm-msg" className="mt-2 text-[13px] leading-relaxed text-slate-600 whitespace-pre-line">{current.message}</p>
        <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          {!current.alertOnly && (
            <button type="button" onClick={() => close(false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors">
              {current.cancelText || 'Huỷ'}
            </button>
          )}
          <button type="button" ref={okRef} onClick={() => close(true)}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white transition-colors ${current.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
            {current.okText || 'Đồng ý'}
          </button>
        </div>
      </div>
    </div>
  );
};
