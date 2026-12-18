/** v14: Tài khoản đã xoá (Khôi phục, Xoá vĩnh viễn) và Email bị chặn (xoá ở bản cũ hoặc xoá vĩnh viễn: Bỏ chặn / Phục hồi). */
import React from 'react';
import { Ban, Loader2, RefreshCw, RotateCcw, Trash2, UserX } from 'lucide-react';
import { readApiJson } from '../../lib/apiError';
import { askConfirm } from '../ConfirmDialog';

interface Item { uid: string; email: string; displayName: string; level: number; role: string; deletedAt: string | null; deletedByEmail: string; deleteReason: string }
interface Blocked { email: string; blockedAt: string | null; reason: string }
interface Props { showToast: (m: string, t: 'success' | 'error' | 'info') => void; getIdToken: () => Promise<string>; canDelete: boolean; onChanged?: () => void }

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '?');
const daysAgo = (s: string | null) => (s ? Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 86400000)) : 0);

export const DeletedUsersManager: React.FC<Props> = ({ showToast, getIdToken, canDelete, onChanged }) => {
  const [items, setItems] = React.useState<Item[]>([]);
  const [blocked, setBlocked] = React.useState<Blocked[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState('');
  const [q, setQ] = React.useState('');

  const api = React.useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const r = await fetch('/api/admin/delete-user', { method, headers: { Authorization: `Bearer ${await getIdToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return readApiJson(r);
  }, [getIdToken]);
  const load = React.useCallback(async () => {
    setLoading(true);
    try { const j = await api('GET'); setItems(j.items || []); setBlocked(j.blocked || []); }
    catch (e: any) { showToast(e?.message || 'Không tải được danh sách tài khoản đã xoá.', 'error'); }
    finally { setLoading(false); }
  }, [api, showToast]);
  React.useEffect(() => { void load(); }, [load]);

  const act = async (it: Item, action: 'restore' | 'purge') => {
    const ok = action === 'restore'
      ? await askConfirm({ title: 'Khôi phục tài khoản?', message: `${it.email} đăng nhập lại được, giữ nguyên Level, hạn mức, key, tài liệu và lịch sử như trước khi xoá.`, okText: 'Khôi phục' })
      : await askConfirm({ title: 'Xoá vĩnh viễn?', message: `Xoá hẳn ${it.email} cùng toàn bộ tài liệu, bản dịch và key. Không khôi phục được. Email này bị chặn đăng ký lại cho tới khi bạn bấm Bỏ chặn / Phục hồi ở mục Email bị chặn.`, okText: 'Xoá vĩnh viễn', danger: true });
    if (!ok) return;
    setBusy(it.uid);
    try {
      await api('POST', { action, uid: it.uid, email: it.email });
      showToast(action === 'restore' ? `Đã khôi phục ${it.email}.` : `Đã xoá vĩnh viễn ${it.email}.`, 'success');
      await load(); onChanged?.();
    } catch (e: any) { showToast(e?.message || 'Không thực hiện được.', 'error'); }
    finally { setBusy(''); }
  };

  const unblock = async (b: Blocked) => {
    if (!(await askConfirm({ title: 'Bỏ chặn và phục hồi?', okText: 'Bỏ chặn',
      message: `${b.email} đăng nhập lại được và được tính như tài khoản mới (Level 1, có báo Tài khoản mới). Dữ liệu cũ đã bị xoá hẳn nên không lấy lại được.` }))) return;
    setBusy(b.email);
    try {
      const j = await api('POST', { action: 'unblock', email: b.email });
      showToast(j.reopened ? `Đã bỏ chặn và mở lại ${b.email}. Người này đăng nhập được ngay, như tài khoản mới.` : `Đã bỏ chặn ${b.email}. Người này đăng nhập hoặc đăng ký lại là vào được.`, 'success');
      await load(); onChanged?.();
    } catch (e: any) { showToast(e?.message || 'Không bỏ chặn được.', 'error'); }
    finally { setBusy(''); }
  };
  const shown = items.filter(it => !q.trim() || `${it.email} ${it.displayName} ${it.deleteReason} ${it.deletedByEmail}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><UserX className="w-4 h-4 text-rose-600" />Tài khoản đã xoá ({items.length})</h3>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">Tài khoản bị xoá không đăng nhập được nhưng dữ liệu vẫn giữ nguyên. Khôi phục thì trả lại mọi thứ như cũ. Xoá vĩnh viễn thì mất hẳn.</p>
        </div>
        <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"><RefreshCw className="w-4 h-4" />Tải lại</button>
      </div>
      {items.length > 5 && <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm theo email, tên, lý do" aria-label="Tìm tài khoản đã xoá" className="w-full sm:w-80 h-9 px-3 rounded-lg border border-slate-200 text-sm" />}
      {loading ? <div className="py-12 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>
        : shown.length === 0 ? <p className="text-sm text-slate-500 py-8 text-center">{items.length ? 'Không có tài khoản khớp.' : 'Chưa có tài khoản nào bị xoá.'}</p> : (
        <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
          {shown.map(it => (
            <li key={it.uid} className="px-3 sm:px-4 py-3 flex flex-wrap items-center gap-2 sm:gap-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm text-slate-800 truncate">{it.email || it.uid}{it.displayName ? <span className="text-slate-500"> · {it.displayName}</span> : null}</p>
                <p className="text-xs text-slate-500">Xoá {fmt(it.deletedAt)} ({daysAgo(it.deletedAt)} ngày trước){it.deletedByEmail ? ` bởi ${it.deletedByEmail}` : ''} · Level {it.role === 'admin' || it.role === 'deputy' ? '5 (Quản trị)' : it.level}</p>
                {it.deleteReason && <p className="text-xs text-slate-600 mt-0.5">Lý do: {it.deleteReason}</p>}
              </div>
              {canDelete && (
                <div className="flex gap-1.5 shrink-0">
                  <button onClick={() => act(it, 'restore')} disabled={!!busy} className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50">
                    {busy === it.uid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}Khôi phục
                  </button>
                  <button onClick={() => act(it, 'purge')} disabled={!!busy} className="h-8 px-2.5 rounded-lg border border-rose-200 text-rose-600 text-xs inline-flex items-center gap-1.5 hover:bg-rose-50 disabled:opacity-50" title="Xoá vĩnh viễn, không khôi phục được">
                    <Trash2 className="w-3.5 h-3.5" />Xoá vĩnh viễn
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="pt-2">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Ban className="w-4 h-4 text-slate-500" />Email bị chặn ({blocked.length})</h3>
        <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">Tài khoản bị xoá ở bản cũ hoặc đã xoá vĩnh viễn. Dữ liệu cũ không còn nên không lấy lại được. Bỏ chặn chỉ mở lại để người đó đăng nhập như tài khoản mới, bắt đầu ở Level 1.</p>
        {!loading && (blocked.length === 0 ? <p className="text-sm text-slate-500 py-4">Không có email nào bị chặn.</p> : (
          <ul className="mt-2 border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
            {blocked.map(b => (
              <li key={b.email} className="px-3 sm:px-4 py-2.5 flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm text-slate-800 truncate">{b.email}</p>
                  <p className="text-xs text-slate-500">Bị chặn {fmt(b.blockedAt)}{b.reason ? ` · ${b.reason}` : ''}</p>
                </div>
                {canDelete && (
                  <button onClick={() => unblock(b)} disabled={!!busy} className="h-8 px-3 shrink-0 rounded-lg border border-emerald-200 text-emerald-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-emerald-50 disabled:opacity-50">
                    {busy === b.email ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}Bỏ chặn / Phục hồi
                  </button>
                )}
              </li>
            ))}
          </ul>
        ))}
      </div>
      {!canDelete && <p className="text-xs text-slate-500">Nhóm quản trị của bạn chưa có quyền Xoá nên chỉ xem được danh sách.</p>}
    </div>
  );
};
