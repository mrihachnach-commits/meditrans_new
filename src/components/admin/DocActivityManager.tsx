/** v12.19: Nhật ký tài liệu — mọi lần xem, lưu, tải, đổi tên, di chuyển, xoá, chia sẻ, nhận / từ chối của mọi tài khoản */
import React from 'react';
import { History, Loader2, RefreshCw, Download, Search } from 'lucide-react';
import { auth } from '../../firebase';
import { readApiJson } from '../../lib/apiError';

interface Item { id: string; at: number; uid: string; email: string; action: string; ok: boolean; docId: string; docName: string; ownerId: string; target: string; detail: string; dev: string }
interface Props { showToast?: (m: string, t?: 'success' | 'error' | 'info') => void }

const DEV: Record<string, string> = { phone: 'Điện thoại', tablet: 'Máy tính bảng', pc: 'Máy tính' };
const GROUPS: Array<{ id: string; label: string; acts: string[] }> = [
  { id: '', label: 'Tất cả thao tác', acts: [] },
  { id: 'view', label: 'Xem / mở', acts: ['view', 'open_drive'] },
  { id: 'save', label: 'Lưu / tải', acts: ['save_drive', 'upload', 'download', 'export', 'copy'] },
  { id: 'share', label: 'Chia sẻ / nhận', acts: ['share', 'accept', 'decline'] },
  { id: 'edit', label: 'Đổi tên / di chuyển / xoá', acts: ['rename', 'move', 'delete', 'folder_create', 'folder_rename', 'folder_move', 'folder_delete'] },
];
const fmt = (ms: number) => ms ? new Date(ms).toLocaleString('vi-VN', { hour12: false, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
const csvCell = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export const DocActivityManager: React.FC<Props> = ({ showToast }) => {
  const [items, setItems] = React.useState<Item[]>([]);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [next, setNext] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [group, setGroup] = React.useState('');
  const [failOnly, setFailOnly] = React.useState(false);

  const fetchPage = React.useCallback(async (before?: number) => {
    setLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Phiên đăng nhập đã hết.');
      const r = await fetch(`/api/admin/doc-activity?limit=300${before ? `&before=${before}` : ''}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await readApiJson(r);
      setLabels(j.labels || {});
      setItems(prev => before ? [...prev, ...(j.items || [])] : (j.items || []));
      setNext(j.next || null);
    } catch (e: any) { showToast?.(e?.message || 'Không tải được nhật ký.', 'error'); }
    finally { setLoading(false); }
  }, [showToast]);
  React.useEffect(() => { void fetchPage(); }, [fetchPage]);

  const acts = GROUPS.find(g => g.id === group)?.acts || [];
  const needle = q.trim().toLowerCase();
  const shown = items.filter(it =>
    (!acts.length || acts.includes(it.action)) && (!failOnly || !it.ok) &&
    (!needle || [it.email, it.docName, it.target, it.detail].some(v => v.toLowerCase().includes(needle))));
  const failCount = items.filter(i => !i.ok).length;

  const exportCsv = () => {
    const head = ['Thời gian', 'Email', 'UID', 'Thao tác', 'Kết quả', 'Tài liệu', 'Mã tài liệu', 'Chủ tài liệu (UID)', 'Người nhận / đích', 'Chi tiết', 'Thiết bị'];
    const rows = shown.map(i => [fmt(i.at), i.email, i.uid, labels[i.action] || i.action, i.ok ? 'Thành công' : 'Thất bại', i.docName, i.docId, i.ownerId, i.target, i.detail, DEV[i.dev] || i.dev]);
    const csv = '﻿' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `nhat-ky-tai-lieu-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="space-y-4 @container">
      <div className="flex flex-wrap items-start gap-3 justify-between">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><History className="w-4 h-4 text-indigo-600" />Nhật ký tài liệu</h3>
          <p className="text-xs text-slate-500 mt-0.5">Mọi lần xem, lưu, tải về, đổi tên, di chuyển, xoá, chia sẻ và nhận tài liệu của mọi tài khoản. Mới nhất ở trên.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => fetchPage()} disabled={loading} className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Tải lại
          </button>
          <button type="button" onClick={exportCsv} disabled={!shown.length} className="h-9 px-3 rounded-lg bg-indigo-600 text-white text-sm inline-flex items-center gap-1.5 hover:bg-indigo-700 disabled:opacity-50">
            <Download className="w-4 h-4" />Xuất CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email, tên tài liệu, người nhận" className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
        </label>
        <select value={group} onChange={e => setGroup(e.target.value)} className="h-9 px-2 rounded-lg border border-slate-200 text-sm bg-white">
          {GROUPS.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}
        </select>
        <label className="h-9 px-3 rounded-lg border border-slate-200 text-sm inline-flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={failOnly} onChange={e => setFailOnly(e.target.checked)} />Chỉ thất bại{failCount ? ` (${failCount})` : ''}
        </label>
      </div>

      <p className="text-xs text-slate-500 tabular-nums">Đang hiện {shown.length} / {items.length} mục đã tải</p>

      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="hidden @3xl:grid grid-cols-[132px_minmax(0,1fr)_150px_minmax(0,1.5fr)_minmax(0,1.2fr)_84px] gap-3 px-4 py-2 bg-slate-50 text-xs font-medium text-slate-500">
          <span>Thời gian</span><span>Người dùng</span><span>Thao tác</span><span>Tài liệu</span><span>Người nhận / chi tiết</span><span>Thiết bị</span>
        </div>
        {shown.length === 0 && !loading && <p className="px-4 py-10 text-center text-sm text-slate-400">Chưa có mục nào.</p>}
        {shown.map(it => (
          <div key={it.id} className="grid grid-cols-1 @3xl:grid-cols-[132px_minmax(0,1fr)_150px_minmax(0,1.5fr)_minmax(0,1.2fr)_84px] gap-x-3 gap-y-0.5 px-4 py-2.5 border-t border-slate-100 text-sm">
            <span className="text-xs text-slate-500 tabular-nums pt-0.5">{fmt(it.at)}</span>
            <span className="text-slate-800 truncate" title={`${it.email} · ${it.uid}`}>{it.email || it.uid}</span>
            <span className="flex items-start gap-1.5">
              <span className={`w-1.5 h-1.5 mt-[7px] rounded-full shrink-0 ${it.ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              <span className={it.ok ? 'text-slate-700' : 'text-rose-700'}>{labels[it.action] || it.action}{it.ok ? '' : ' (lỗi)'}</span>
            </span>
            <span className="text-slate-700 line-clamp-2 break-words" title={it.docName}>{it.docName || '—'}</span>
            <span className="text-xs text-slate-500 break-words pt-0.5">{[it.target && `→ ${it.target}`, it.detail].filter(Boolean).join(' · ') || '—'}</span>
            <span className="text-xs text-slate-500 pt-0.5">{DEV[it.dev] || ''}</span>
          </div>
        ))}
      </div>
      {next && (
        <div className="flex justify-center">
          <button type="button" onClick={() => fetchPage(next)} disabled={loading} className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {loading ? 'Đang tải…' : 'Tải thêm mục cũ hơn'}
          </button>
        </div>
      )}
    </div>
  );
};
