/**
 * v11.20: nhật ký một tài khoản — ngày tạo, đổi Level, cộng/bớt thời hạn, gói Lưu trữ, khoá, vai trò, mật khẩu.
 * Đọc users/{uid}/history (chỉ Quản trị đọc được; không ai sửa/xoá được mục đã ghi).
 */
import React from 'react';
import { X, Loader2, UserPlus, Sparkles, HardDrive, Lock, ShieldCheck, KeyRound, Clock, Gift } from 'lucide-react';
import { db, collection, getDocs, query, orderBy } from '../../firebase';
import { UserProfile } from '../../types';

interface Entry { id: string; type: string; summary: string; byEmail?: string; at: Date | null }

const toDate = (v: any): Date | null => {
  if (!v) return null;
  if (typeof v?.toDate === 'function') return v.toDate();
  if (typeof v === 'string') { const d = new Date(v); return isNaN(d.getTime()) ? null : d; }
  if (v?.seconds) return new Date(v.seconds * 1000);
  return null;
};
const fmt = (d: Date | null) => d ? d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

const ICON: Record<string, { icon: React.ElementType; cls: string }> = {
  create: { icon: UserPlus, cls: 'bg-indigo-50 text-indigo-600' },
  level: { icon: Sparkles, cls: 'bg-violet-50 text-violet-600' },
  storage: { icon: HardDrive, cls: 'bg-emerald-50 text-emerald-600' },
  block: { icon: Lock, cls: 'bg-rose-50 text-rose-600' },
  role: { icon: ShieldCheck, cls: 'bg-amber-50 text-amber-600' },
  password: { icon: KeyRound, cls: 'bg-slate-100 text-slate-600' },
  launch: { icon: Gift, cls: 'bg-orange-50 text-orange-600' }, // v11.21: ưu đãi chạy thử do hệ thống tự cấp
};

export const UserHistoryModal: React.FC<{ user: UserProfile; onClose: () => void }> = ({ user, onClose }) => {
  const [rows, setRows] = React.useState<Entry[] | null>(null);
  const [error, setError] = React.useState('');

  React.useEffect(() => {
    let alive = true;
    getDocs(query(collection(db, 'users', user.uid, 'history'), orderBy('at', 'desc')))
      .then(snap => { if (alive) setRows(snap.docs.map(d => ({ id: d.id, ...(d.data() as any), at: toDate(d.data().at) }))); })
      .catch(e => { if (alive) { setRows([]); setError(e?.code === 'permission-denied' ? 'Chưa đọc được nhật ký: cần đăng quy tắc Firestore mới (v11.20).' : 'Không tải được nhật ký.'); } });
    return () => { alive = false; };
  }, [user.uid]);

  React.useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const created = toDate((user as any).createdAt);
  const items: Entry[] = [...(rows || [])];
  // Ngày tạo tài khoản luôn có (từ hồ sơ), kể cả tài khoản tạo trước khi có nhật ký
  if (created && !items.some(i => i.type === 'create')) items.push({ id: '_created', type: 'create', summary: 'Tạo tài khoản', at: created });

  return (
    <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50" role="presentation"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="history-title"
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[85dvh]">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="history-title" className="text-sm font-semibold text-slate-900">Nhật ký tài khoản</h3>
            <p className="text-xs text-slate-500 truncate">{user.displayName ? `${user.displayName} · ` : ''}{user.email}</p>
            <p className="text-[11px] text-slate-500 mt-1 inline-flex items-center gap-1"><Clock className="w-3 h-3" />Tạo ngày {fmt(created)}</p>
          </div>
          <button type="button" aria-label="Đóng" onClick={onClose} className="p-2 -m-1 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {rows === null ? (
            <div className="py-10 flex justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
          ) : (
            <>
              {error && <p className="mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">{error}</p>}
              {items.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">Chưa có thay đổi nào được ghi lại.</p>
              ) : (
                <ol className="relative space-y-4 before:absolute before:left-[15px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                  {items.map(it => {
                    const ic = ICON[it.type] || ICON.password;
                    return (
                      <li key={it.id} className="relative flex gap-3">
                        <span className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center shrink-0 ring-4 ring-white ${ic.cls}`}><ic.icon className="w-3.5 h-3.5" /></span>
                        <div className="min-w-0 pt-0.5">
                          <p className="text-[13px] text-slate-800 leading-snug">{it.summary}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{fmt(it.at)}{it.byEmail ? ` · bởi ${it.byEmail}` : ''}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
