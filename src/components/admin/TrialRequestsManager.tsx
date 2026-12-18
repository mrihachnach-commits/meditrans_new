/**
 * v13: Quản trị → Yêu cầu → Thêm trang dịch thử (quyền "Tài khoản" hoặc "Duyệt nâng hạng"; Level 6 luôn có).
 * Người dùng hết trang dịch thử bấm "Xin thêm trang dịch thử" → trialRequests/{uid} (máy chủ ghi) → Telegram báo quản trị.
 * Duyệt: chọn số trang thêm → máy chủ cộng vào trialUsage/{uid}.bonusPages của RIÊNG tài khoản đó, ghi người duyệt
 * vào yêu cầu, nhật ký tài khoản và Nhật ký quản trị, báo người dùng ở chuông thông báo. Số trang dịch thử chung không đổi.
 */
import React from 'react';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { Check, X, Loader2, RefreshCw, Clock } from 'lucide-react';
import { db } from '../../firebase';
import { askConfirm } from '../ConfirmDialog';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
const fmt = (v: any) => { const d = v?.toDate ? v.toDate() : null; return d ? d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'; };
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Chờ duyệt', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  approved: { label: 'Đã duyệt', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Đã từ chối', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};
const PAGE_PRESETS = [5, 10, 20, 50];
const REJECT_PRESETS = ['Mời bạn thêm key Gemini miễn phí để dịch tiếp', 'Tài khoản đã được thêm trang trước đó', 'Chưa rõ nhu cầu, bạn ghi thêm ghi chú rồi gửi lại'];

export const TrialRequestsManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; onChanged?: () => void; trialPages?: number; trialEnabled?: boolean }> = ({ showToast, getIdToken, onChanged, trialPages, trialEnabled }) => {
  const [rows, setRows] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<'pending' | 'all'>('pending');
  const [q, setQ] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<{ id: string; mode: 'approve' | 'reject' } | null>(null);
  const [pages, setPages] = React.useState(10);
  const [reason, setReason] = React.useState('');

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'trialRequests'), orderBy('updatedAt', 'desc'), limit(100)));
      setRows(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch {
      showToast('Không đọc được yêu cầu xin thêm trang (cần đăng lại quy tắc Firestore v13).', 'error');
    } finally { setLoading(false); }
  }, [showToast]);
  React.useEffect(() => { load(); }, [load]);

  const decide = async (r: any, decision: 'approve' | 'reject') => {
    if (decision === 'approve') {
      const ok = await askConfirm({ title: 'Duyệt thêm trang dịch thử?', message: `Thêm ${pages} trang dịch thử cho riêng ${r.email}. Số trang dịch thử chung của các tài khoản khác không đổi.`, okText: `Thêm ${pages} trang` });
      if (!ok) return;
    }
    setBusy(r.id);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/trial-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid: r.id, decision, ...(decision === 'approve' ? { pages } : { reason: reason.trim() }) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || 'Không xử lý được yêu cầu.');
      showToast(decision === 'approve' ? `Đã thêm ${pages} trang dịch thử cho ${r.email}.` : 'Đã từ chối yêu cầu.', decision === 'approve' ? 'success' : 'info');
      setOpen(null); setReason('');
      await load(); onChanged?.();
    } catch (e: any) { showToast(e?.message || 'Không xử lý được yêu cầu.', 'error'); }
    finally { setBusy(null); }
  };

  const qq = q.trim().toLowerCase();
  const shown = rows.filter(r => qq ? String(r.email || '').toLowerCase().includes(qq) || String(r.name || '').toLowerCase().includes(qq) : filter === 'all' || r.status === filter);
  const pendingCount = rows.filter(r => r.status === 'pending').length;

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">Xin thêm trang dịch thử</h3>
        <p className="mt-1 text-xs text-slate-500">Tài khoản chưa có key riêng dùng hết trang dịch thử thì gửi yêu cầu ở đây. Duyệt là cộng thêm trang cho <b>riêng tài khoản đó</b>; số trang dịch thử chung{typeof trialPages === 'number' ? ` (${trialPages} trang)` : ''} trong Gói &amp; bảng giá không đổi. Người dùng nhận kết quả ở chuông thông báo.</p>
        {trialEnabled === false && <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">Dịch thử đang tắt trong Gói &amp; bảng giá: trang được duyệt thêm chỉ dùng được khi bật lại.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {([['pending', `Chờ duyệt (${pendingCount})`], ['all', 'Tất cả']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${filter === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email / tên" aria-label="Tìm theo email hoặc tên"
          className="h-8 w-40 rounded-lg border border-slate-200 px-2.5 text-xs" />
        <span className="flex-1" />
        <button type="button" onClick={load} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
      </div>

      {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>}
      {!loading && !shown.length && <div className="rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">{filter === 'pending' && !qq ? 'Không có yêu cầu nào đang chờ.' : 'Chưa có yêu cầu nào.'}</div>}

      <ul className="space-y-2">
        {shown.map(r => {
          const st = STATUS[r.status] || STATUS.pending;
          const isOpen = open?.id === r.id;
          return (
            <li key={r.id} className={`rounded-2xl border bg-white p-4 ${r.status === 'pending' ? 'border-amber-200' : 'border-slate-200'}`}>
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                    {Number(r.count) > 1 && <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 px-2 py-0.5 text-[11px]">Lần gửi thứ {r.count}</span>}
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Clock className="w-3 h-3" />{fmt(r.createdAt)}</span>
                  </div>
                  <p className="mt-2 text-[15px] font-semibold text-slate-900 break-all" x-apple-data-detectors="false">{r.email}</p>
                  {r.name && <p className="text-xs text-slate-500">{r.name}</p>}
                  <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
                    Đã dùng <b className="tabular-nums text-slate-900">{Number(r.usedPages) || 0}/{Number(r.totalPages) || 0}</b> trang
                    {Number(r.bonusBefore) > 0 && <span className="text-slate-500"> · đã được thêm {r.bonusBefore} trang trước đó</span>}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-700">Lý do: {r.reasonLabel || r.reason}</p>
                  {r.note && <p className="mt-1 text-xs text-slate-600 whitespace-pre-wrap">Ghi chú: {r.note}</p>}
                  {r.status === 'approved' && <p className="mt-1.5 text-xs text-emerald-700">Đã thêm {r.grantedPages} trang (tổng trang được thêm {r.bonusAfter}) · {fmt(r.decidedAt)}</p>}
                  {r.status === 'rejected' && r.rejectReason && <p className="mt-1.5 text-xs text-slate-600">Lý do từ chối: {r.rejectReason} · {fmt(r.decidedAt)}</p>}
                  {r.decidedBy && <p className="mt-1 text-[11px] text-slate-500">Xử lý bởi {r.decidedBy}</p>}
                </div>
                {r.status === 'pending' && (
                  <div className="grid grid-cols-2 sm:flex sm:flex-col gap-2 sm:w-32 shrink-0">
                    <button type="button" disabled={busy === r.id} onClick={() => { setOpen(isOpen && open?.mode === 'approve' ? null : { id: r.id, mode: 'approve' }); setPages(10); }}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold"><Check className="w-4 h-4" />Duyệt</button>
                    <button type="button" disabled={busy === r.id} onClick={() => { setOpen(isOpen && open?.mode === 'reject' ? null : { id: r.id, mode: 'reject' }); setReason(''); }}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"><X className="w-4 h-4" />Từ chối</button>
                  </div>
                )}
              </div>
              {isOpen && open?.mode === 'approve' && (
                <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                  <p className="text-xs font-medium text-slate-800">Thêm bao nhiêu trang cho tài khoản này?</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {PAGE_PRESETS.map(n => (
                      <button key={n} type="button" onClick={() => setPages(n)}
                        className={`h-9 min-w-[44px] px-3 rounded-lg border text-sm tabular-nums ${pages === n ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-slate-200 text-slate-700'}`}>{n}</button>
                    ))}
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">Số khác
                      <input type="number" min={1} max={100} value={pages} onChange={e => setPages(Math.max(1, Math.min(100, Math.floor(Number(e.target.value) || 1))))}
                        className="h-9 w-20 rounded-lg border border-slate-200 px-2 text-sm tabular-nums" />
                    </label>
                    <span className="flex-1" />
                    <button type="button" disabled={busy === r.id} onClick={() => decide(r, 'approve')}
                      className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                      {busy === r.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Thêm {pages} trang
                    </button>
                  </div>
                </div>
              )}
              {isOpen && open?.mode === 'reject' && (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {REJECT_PRESETS.map(p => (
                      <button key={p} type="button" onClick={() => setReason(p)} className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 hover:bg-slate-50">{p}</button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do để người dùng biết"
                      className="h-9 flex-1 min-w-[220px] rounded-xl border border-slate-200 px-3 text-sm" />
                    <button type="button" disabled={reason.trim().length < 3 || busy === r.id} onClick={() => decide(r, 'reject')}
                      className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-semibold">Gửi từ chối</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
