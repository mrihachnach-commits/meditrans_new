/**
 * v12.5: Quản trị → Yêu cầu → Nâng hạng / Hỗ trợ lấy key (Level 5+).
 * Người dùng bấm "Báo đã chuyển khoản" trong ứng dụng → upgradeRequests (máy chủ ghi) → Telegram báo quản trị.
 * Duyệt / từ chối gọi /api/admin/upgrade-requests: máy chủ cộng Level hoặc gói Lưu trữ đúng thời hạn và ghi nhật ký tài khoản.
 */
import React from 'react';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { Check, X, Loader2, RefreshCw, Clock } from 'lucide-react';
import { db } from '../../firebase';
import { clearUserPermissionCache } from '../../services/translationStore';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
const PKG: Record<string, string> = { level2: 'Level 2 · Cơ bản', level3: 'Level 3 · Nâng cao', level4: 'Level 4 · Chuyên gia', storage: 'Gói Lưu trữ bản dịch', keysupport: 'Gói Hỗ trợ lấy key' };
const PERIOD: Record<string, string> = { m1: '1 tháng', m3: '3 tháng', y1: '1 năm' };
const vnd = (n: number) => `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN')}đ`;
const fmt = (v: any) => { const d = v?.toDate ? v.toDate() : null; return d ? d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'; };
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Chờ duyệt', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  awaiting: { label: 'Chưa báo chuyển khoản', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  approved: { label: 'Đã duyệt', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Đã từ chối', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

/** v13: only="keysupport" → danh sách riêng đơn gói Hỗ trợ lấy key; only="levels" → các gói Level và Lưu trữ */
export const UpgradeRequestsManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; onChanged?: () => void; only?: 'levels' | 'keysupport' }> = ({ showToast, getIdToken, onChanged, only }) => {
  const isKeyList = only === 'keysupport';
  const [rows, setRows] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<'pending' | 'awaiting' | 'all'>('pending');
  const [codeQ, setCodeQ] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [rejecting, setRejecting] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState('');

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'upgradeRequests'), orderBy('createdAt', 'desc'), limit(100)));
      setRows(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(r => !only || (r.pkg === 'keysupport') === isKeyList));
    } catch {
      showToast('Không đọc được yêu cầu nâng hạng (cần đăng quy tắc Firestore v12.5).', 'error');
    } finally { setLoading(false); }
  }, [showToast, only, isKeyList]);
  React.useEffect(() => { load(); }, [load]);

  const decide = async (r: any, decision: 'approve' | 'reject') => {
    const paid = !r.mode || r.mode === 'transfer';
    if (decision === 'approve' && !window.confirm(paid
      ? `Bạn đã thấy ${vnd(r.amount)} về tài khoản${r.memo ? ` với nội dung "${r.memo}"` : ''}?\n\nDuyệt: ${r.email} → ${PKG[r.pkg] || r.pkg}, ${r.pkg === 'keysupport' ? 'một lần' : PERIOD[r.period] || r.period}.`
      : `Yêu cầu này CHƯA chuyển khoản (${r.mode === 'demo' ? 'đang chạy thử' : 'chưa có số tài khoản'}).\n\nVẫn kích hoạt: ${r.email} → ${PKG[r.pkg] || r.pkg}, ${r.pkg === 'keysupport' ? 'một lần' : PERIOD[r.period] || r.period}?`)) return;
    setBusy(r.id);
    try {
      const token = await getIdToken();
      const res = await fetch('/api/admin/upgrade-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: r.id, decision, reason: decision === 'reject' ? reason.trim() : '' }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || 'Không xử lý được yêu cầu.');
      if (decision === 'approve') { void clearUserPermissionCache(r.uid); showToast(`Đã duyệt: ${j.summary || ''}`, 'success'); }
      else showToast('Đã từ chối yêu cầu.', 'info');
      setRejecting(null); setReason('');
      await load(); onChanged?.();
    } catch (e: any) { showToast(e?.message || 'Không xử lý được yêu cầu.', 'error'); }
    finally { setBusy(null); }
  };

  const q = codeQ.trim().toUpperCase();
  const shown = rows.filter(r => q
    ? String(r.code || r.memo || '').toUpperCase().includes(q) || String(r.email || '').toUpperCase().includes(q)
    : filter === 'all' || r.status === filter);
  const pendingCount = rows.filter(r => r.status === 'pending').length;

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">{isKeyList ? 'Đơn Hỗ trợ lấy key' : 'Yêu cầu nâng hạng'}</h3>
        {isKeyList ? <p className="mt-1 text-xs text-slate-500">Đơn mua gói Hỗ trợ lấy key, thanh toán riêng với mã chuyển khoản MK…. Duyệt thì máy chủ cấp một key còn trống trong Kho key hỗ trợ; kho hết key thì chưa duyệt được.</p> : <p className="mt-1 text-xs text-slate-500 hidden sm:block">Người dùng bấm "Báo đã chuyển khoản" (hoặc "Gửi yêu cầu nâng cấp" khi đang chạy thử) trong ứng dụng thì yêu cầu hiện ở đây và Telegram báo ngay. Yêu cầu có chuyển khoản: đối chiếu tiền về rồi bấm Duyệt: Level hoặc gói Lưu trữ được cộng đúng thời hạn (cùng gói còn hạn thì cộng dồn), ghi vào nhật ký tài khoản.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {([['pending', `Chờ duyệt (${pendingCount})`], ['awaiting', 'Chưa báo CK'], ['all', 'Tất cả']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${filter === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <input value={codeQ} onChange={e => setCodeQ(e.target.value)} placeholder="Tìm mã CK / email" aria-label="Tìm theo mã chuyển khoản hoặc email"
          className="h-8 w-40 rounded-lg border border-slate-200 px-2.5 text-xs font-mono" />
        <span className="flex-1" />
        <button type="button" onClick={load} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
      </div>

      {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>}
      {!loading && !shown.length && <div className="rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">{filter === 'pending' ? 'Không có yêu cầu nào đang chờ.' : 'Chưa có yêu cầu nào.'}</div>}

      <ul className="space-y-2">
        {shown.map(r => {
          const st = STATUS[r.status] || STATUS.pending;
          return (
            <li key={r.id} className={`rounded-2xl border bg-white p-4 ${r.status === 'pending' ? 'border-amber-200' : 'border-slate-200'}`}>
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                    {r.mode && r.mode !== 'transfer' && <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 text-sky-800 px-2 py-0.5 text-[11px] font-medium">{r.mode === 'demo' ? 'Chạy thử · chưa chuyển khoản' : 'Chưa chuyển khoản'}</span>}
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Clock className="w-3 h-3" />{fmt(r.updatedAt || r.createdAt)}</span>
                  </div>
                  <p className="mt-2 text-[15px] font-semibold text-slate-900 break-all" x-apple-data-detectors="false">{r.email}</p>
                  {r.name && <p className="text-xs text-slate-500">{r.name}</p>}
                  <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
                    <span className="text-slate-500">Level {r.currentLevel} →</span> <b className="text-slate-900">{PKG[r.pkg] || r.pkg}</b>
                    <span className="text-slate-500"> · {r.pkg === 'keysupport' ? 'một lần' : PERIOD[r.period] || r.period} · </span>
                    <b className="tabular-nums text-slate-900">{vnd(r.amount)}</b>
                    {r.promo ? <span className="text-xs text-slate-500"> (giảm {r.promo}%)</span> : null}
                  </div>
                  {(r.code || r.memo) && <p className="mt-1.5 text-xs text-slate-600">Mã chuyển khoản: <span className="font-mono font-semibold text-slate-900 select-all break-all">{r.code || r.memo}</span></p>}
                  {Number((r as any).paidAmount) > 0 && <p className="mt-1 text-xs text-emerald-700">SePay ghi nhận tiền về: <b className="tabular-nums">{Number((r as any).paidAmount).toLocaleString('vi-VN')}đ</b></p>}
                  {r.note && <p className="mt-1.5 text-xs text-slate-600 whitespace-pre-wrap">Ghi chú: {r.note}</p>}
                  {r.decidedBy && <p className="mt-1.5 text-[11px] text-slate-500">Xử lý bởi {r.decidedBy}</p>}
                  {r.status === 'approved' && r.resultSummary && <p className="mt-1 text-xs text-emerald-700">{r.resultSummary}</p>}
                  {r.status === 'rejected' && r.reason && <p className="mt-1 text-xs text-slate-600">Lý do từ chối: {r.reason}</p>}
                </div>
                {(r.status === 'pending' || r.status === 'awaiting') && (
                  <div className="grid grid-cols-2 sm:flex sm:flex-col gap-2 sm:w-32 shrink-0">
                    <button type="button" disabled={busy === r.id} onClick={() => decide(r, 'approve')}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold">
                      {busy === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Duyệt
                    </button>
                    <button type="button" disabled={busy === r.id} onClick={() => { setRejecting(rejecting === r.id ? null : r.id); setReason(''); }}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"><X className="w-4 h-4" />Từ chối</button>
                  </div>
                )}
              </div>
              {rejecting === r.id && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <input autoFocus maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do (ví dụ: chưa thấy tiền về, sai nội dung chuyển khoản)"
                    className="h-9 flex-1 min-w-[220px] rounded-xl border border-slate-200 px-3 text-sm" />
                  <button type="button" disabled={reason.trim().length < 3 || busy === r.id} onClick={() => decide(r, 'reject')}
                    className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-xs font-semibold">Gửi từ chối</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
