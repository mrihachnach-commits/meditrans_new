/**
 * v12.5: Quản trị → Yêu cầu → Nâng hạng / Hỗ trợ lấy key (Level 5+).
 * Người dùng bấm "Báo đã chuyển khoản" trong ứng dụng → upgradeRequests (máy chủ ghi) → Telegram báo quản trị.
 * Duyệt / từ chối gọi /api/admin/upgrade-requests: máy chủ cộng Level hoặc gói Lưu trữ đúng thời hạn và ghi nhật ký tài khoản.
 * v16: danh sách cập nhật trực tiếp (duyệt trên Telegram hay SePay tự duyệt thì ở đây đổi ngay, không cần tải lại).
 *      Đơn "Chưa báo chuyển khoản" là mã chuyển khoản tạo sẵn khi người dùng mở cửa sổ Nâng cấp; khi một đơn khác của
 *      cùng tài khoản được duyệt, máy chủ tự đóng các đơn treo này (trạng thái "Đã đóng"). Quản trị đóng tay hoặc dọn hàng loạt được.
 */
import React from 'react';
import { collection, query, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { Check, X, Loader2, Clock, Archive, Sparkles } from 'lucide-react';
import { db } from '../../firebase';
import { clearUserPermissionCache } from '../../services/translationStore';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
const PKG: Record<string, string> = { level2: 'Level 2 · Cơ bản', level3: 'Level 3 · Nâng cao', level4: 'Level 4 · Chuyên gia', storage: 'Gói Lưu trữ bản dịch', keysupport: 'Gói Hỗ trợ lấy key' };
const PERIOD: Record<string, string> = { m1: '1 tháng (dùng thử)', m3: '3 tháng', m6: '6 tháng', y1: '12 tháng' };
const vnd = (n: number) => `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN')}đ`;
const fmt = (v: any) => { const d = v?.toDate ? v.toDate() : null; return d ? d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'; };
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Chờ duyệt', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  awaiting: { label: 'Chưa báo chuyển khoản', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  approved: { label: 'Đã duyệt', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: 'Đã từ chối', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  closed: { label: 'Đã đóng', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};
const ms = (v: any) => (v?.toMillis ? v.toMillis() : 0);
const family = (pkg: unknown) => (pkg === 'storage' ? 'storage' : pkg === 'keysupport' ? 'keysupport' : 'level');

/** v13: only="keysupport" → danh sách riêng đơn gói Hỗ trợ lấy key; only="levels" → các gói Level và Lưu trữ */
export const UpgradeRequestsManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; onChanged?: () => void; only?: 'levels' | 'keysupport' }> = ({ showToast, getIdToken, onChanged, only }) => {
  const isKeyList = only === 'keysupport';
  const [rows, setRows] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [filter, setFilter] = React.useState<'pending' | 'awaiting' | 'done' | 'all'>('pending');
  const [codeQ, setCodeQ] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [rejecting, setRejecting] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState('');

  // v16: nghe trực tiếp thay cho đọc một lần → đơn duyệt ở Telegram / SePay đổi trạng thái ngay tại đây
  React.useEffect(() => {
    setLoading(true);
    const unsub = onSnapshot(query(collection(db, 'upgradeRequests'), orderBy('createdAt', 'desc'), limit(200)), snap => {
      setRows(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(r => !only || (r.pkg === 'keysupport') === isKeyList));
      setLoading(false);
    }, () => {
      showToast('Không đọc được yêu cầu nâng hạng (cần đăng quy tắc Firestore v12.5).', 'error');
      setLoading(false);
    });
    return () => unsub();
  }, [showToast, only, isKeyList]);
  const load = async () => { /* danh sách tự cập nhật */ };
  // v16: đơn treo đã có đơn cùng loại của cùng tài khoản được duyệt sau khi tạo → không duyệt lại nữa
  const coveredBy = React.useCallback((r: any) => {
    if (r.status !== 'awaiting' || Number(r.paidAmount) > 0) return null;
    const created = ms(r.createdAt);
    return rows.find(a => a.id !== r.id && a.status === 'approved' && a.uid === r.uid && family(a.pkg) === family(r.pkg) && ms(a.decidedAt) >= created) || null;
  }, [rows]);
  const post = async (body: any) => {
    const token = await getIdToken();
    const res = await fetch('/api/admin/upgrade-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error || 'Không xử lý được yêu cầu.');
    return j;
  };
  const closeOne = async (r: any) => {
    if (!window.confirm(`Đóng đơn chưa báo chuyển khoản của ${r.email} (${r.code || r.memo || ''})?\n\nNgười dùng không nhận thông báo. Nếu sau này tiền về đúng mã này, đơn tự mở lại để duyệt.`)) return;
    setBusy(r.id);
    try { await post({ op: 'close', id: r.id }); showToast('Đã đóng đơn.', 'success'); onChanged?.(); }
    catch (e: any) { showToast(e?.message || 'Không đóng được đơn.', 'error'); }
    finally { setBusy(null); }
  };
  const cleanup = async () => {
    if (!window.confirm('Dọn đơn chưa báo chuyển khoản?\n\nĐóng các đơn chưa có tiền về mà tài khoản đó đã có đơn cùng loại được duyệt, hoặc đã để quá 3 ngày. Người dùng không nhận thông báo; tiền về đúng mã thì đơn tự mở lại.')) return;
    setBusy('cleanup');
    try { const j = await post({ op: 'cleanup' }); showToast(j.closed ? `Đã đóng ${j.closed} đơn chưa báo chuyển khoản.` : 'Không có đơn nào cần dọn.', 'success'); onChanged?.(); }
    catch (e: any) { showToast(e?.message || 'Không dọn được.', 'error'); }
    finally { setBusy(null); }
  };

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
    : filter === 'all' || (filter === 'done' ? ['approved', 'rejected', 'closed'].includes(r.status) : r.status === filter));
  const pendingCount = rows.filter(r => r.status === 'pending').length;
  const awaitingCount = rows.filter(r => r.status === 'awaiting').length;

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">{isKeyList ? 'Đơn Hỗ trợ lấy key' : 'Yêu cầu nâng hạng'}</h3>
        {isKeyList ? <p className="mt-1 text-xs text-slate-500">Đơn mua gói Hỗ trợ lấy key, thanh toán riêng với mã chuyển khoản MK…. Duyệt thì máy chủ cấp một key còn trống trong Kho key hỗ trợ; kho hết key thì chưa duyệt được.</p> : <p className="mt-1 text-xs text-slate-500 hidden sm:block">Người dùng bấm "Báo đã chuyển khoản" (hoặc "Gửi yêu cầu nâng cấp" khi đang chạy thử) trong ứng dụng thì yêu cầu hiện ở đây và Telegram báo ngay. Yêu cầu có chuyển khoản: đối chiếu tiền về rồi bấm Duyệt: Level hoặc gói Lưu trữ được cộng đúng thời hạn (cùng gói còn hạn thì cộng dồn), ghi vào nhật ký tài khoản.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {([['pending', `Chờ duyệt (${pendingCount})`], ['awaiting', `Chưa báo CK (${awaitingCount})`], ['done', 'Đã xử lý'], ['all', 'Tất cả']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors ${filter === k ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{l}</button>
        ))}
        <input value={codeQ} onChange={e => setCodeQ(e.target.value)} placeholder="Tìm mã CK / email" aria-label="Tìm theo mã chuyển khoản hoặc email"
          className="h-8 w-40 rounded-lg border border-slate-200 px-2.5 text-xs font-mono" />
        <span className="flex-1" />
        {awaitingCount > 0 && <button type="button" onClick={cleanup} disabled={busy === 'cleanup'} title="Đóng đơn chưa báo chuyển khoản đã có đơn khác được duyệt hoặc quá 3 ngày"
          className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          {busy === 'cleanup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-violet-600" />}Dọn đơn chưa báo CK</button>}
      </div>
      {filter === 'awaiting' && !q && <p className="text-[11px] text-slate-500">Đơn “Chưa báo chuyển khoản” là mã chuyển khoản tạo sẵn khi người dùng mở cửa sổ Nâng cấp, chưa có ai báo đã chuyển. Mỗi gói, mỗi thời hạn người đó bấm xem tạo một mã. Khi một đơn của tài khoản được duyệt (ở đây, Telegram hay ngân hàng tự động), các đơn treo cùng loại tự chuyển sang Đã đóng.</p>}

      {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>}
      {!loading && !shown.length && <div className="rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">{filter === 'pending' ? 'Không có yêu cầu nào đang chờ.' : 'Chưa có yêu cầu nào.'}</div>}

      <ul className="space-y-2">
        {shown.map(r => {
          const st = STATUS[r.status] || STATUS.pending;
          const cover = coveredBy(r);
          return (
            <li key={r.id} className={`rounded-2xl border bg-white p-4 ${r.status === 'pending' ? 'border-amber-200' : 'border-slate-200'}`}>
              <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                    {cover && <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 px-2 py-0.5 text-[11px] font-medium">Đã có đơn khác được duyệt</span>}
                    {r.promoCode && <span className="inline-flex items-center rounded-full border border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800 px-2 py-0.5 text-[11px] font-medium">Mã {r.promoCode}</span>}
                    {r.mode && r.mode !== 'transfer' && <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 text-sky-800 px-2 py-0.5 text-[11px] font-medium">{r.mode === 'demo' ? 'Chạy thử · chưa chuyển khoản' : 'Chưa chuyển khoản'}</span>}
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500"><Clock className="w-3 h-3" />{fmt(r.updatedAt || r.createdAt)}</span>
                  </div>
                  <p className="mt-2 text-[15px] font-semibold text-slate-900 break-all" x-apple-data-detectors="false">{r.email}</p>
                  {r.name && <p className="text-xs text-slate-500">{r.name}</p>}
                  <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
                    <span className="text-slate-500">Level {r.currentLevel} →</span> <b className="text-slate-900">{PKG[r.pkg] || r.pkg}</b>
                    <span className="text-slate-500"> · {r.pkg === 'keysupport' ? 'một lần' : PERIOD[r.period] || r.period} · </span>
                    <b className="tabular-nums text-slate-900">{vnd(r.amount)}</b>
                    {r.promo ? <span className="text-xs text-slate-500"> (giảm {r.promo}%{r.promoCode && Number(r.promoCodePercent) >= Number(r.promo) ? ` bằng mã ${r.promoCode}` : ''})</span> : null}
                  </div>
                  {(r.code || r.memo) && <p className="mt-1.5 text-xs text-slate-600">Mã chuyển khoản: <span className="font-mono font-semibold text-slate-900 select-all break-all">{r.code || r.memo}</span></p>}
                  {Number((r as any).paidAmount) > 0 && <p className="mt-1 text-xs text-emerald-700">{(r as any).paySource === 'mbbank' ? 'MB Bank' : (r as any).paySource === 'sepay' ? 'SePay' : 'Ngân hàng'} ghi nhận tiền về: <b className="tabular-nums">{Number((r as any).paidAmount).toLocaleString('vi-VN')}đ</b></p>}
                  {r.note && <p className="mt-1.5 text-xs text-slate-600 whitespace-pre-wrap">Ghi chú: {r.note}</p>}
                  {r.decidedBy && <p className="mt-1.5 text-[11px] text-slate-500">Xử lý bởi {r.decidedBy}{r.decidedAt ? ` · ${fmt(r.decidedAt)}` : ''}</p>}
                  {r.status === 'closed' && <p className="mt-1.5 text-[11px] text-slate-500">{r.closedReason || 'Đã đóng'}{r.closedBy ? ` · ${r.closedBy}` : ''}{r.closedAt ? ` · ${fmt(r.closedAt)}` : ''}</p>}
                  {cover && <p className="mt-1.5 text-[11px] text-emerald-700">Tài khoản này đã được duyệt {PKG[cover.pkg] || cover.pkg}{cover.decidedBy ? ` (bởi ${cover.decidedBy})` : ''}. Đơn này chỉ là mã tạo sẵn, không cần duyệt.</p>}
                  {r.status === 'approved' && r.resultSummary && <p className="mt-1 text-xs text-emerald-700">{r.resultSummary}</p>}
                  {r.status === 'rejected' && r.reason && <p className="mt-1 text-xs text-slate-600">Lý do từ chối: {r.reason}</p>}
                </div>
                {(r.status === 'pending' || r.status === 'awaiting') && (
                  <div className="grid grid-cols-2 sm:flex sm:flex-col gap-2 sm:w-32 shrink-0">
                    {cover ? (
                      <button type="button" disabled={busy === r.id} onClick={() => closeOne(r)}
                        className="col-span-2 h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">
                        {busy === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}Đóng đơn</button>
                    ) : <>
                    <button type="button" disabled={busy === r.id} onClick={() => decide(r, 'approve')}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold">
                      {busy === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Duyệt
                    </button>
                    {r.status === 'awaiting' && !(Number(r.paidAmount) > 0) ? (
                      <button type="button" disabled={busy === r.id} onClick={() => closeOne(r)}
                        className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"><Archive className="w-4 h-4" />Đóng đơn</button>
                    ) : (
                    <button type="button" disabled={busy === r.id} onClick={() => { setRejecting(rejecting === r.id ? null : r.id); setReason(''); }}
                      className="h-11 sm:h-10 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"><X className="w-4 h-4" />Từ chối</button>
                    )}
                    </>}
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
