/**
 * v12.5: Quản trị → Nhật ký → Quản trị (Level 5+ xem; Quản trị viên chính xoá được nhật ký cũ).
 * Mỗi dòng: ai, lúc nào, làm gì, với tài khoản nào. Nguồn: máy chủ (/api/admin/*) và ứng dụng (thao tác ghi thẳng Firestore).
 */
import { redactKeys } from '../../utils/redactKeys';
import React from 'react';
import { collection, query, where, orderBy, limit, getDocs, Timestamp, writeBatch } from 'firebase/firestore';
import { ScrollText, Loader2, Download, Search, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { db } from '../../firebase';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;

export const ACTION_NAMES: Record<string, string> = {
  'user-level': 'Đổi Level', 'user-storage': 'Gói Lưu trữ', 'user-block': 'Khoá / mở khoá', 'user-role': 'Đổi vai trò',
  'password-reset-email': 'Email đặt lại mật khẩu', 'create-user': 'Tạo tài khoản', 'delete-user': 'Xoá tài khoản',
  'change-password': 'Đặt mật khẩu', 'factory-reset': 'Đặt lại hệ thống', 'system-keys': 'Kho key share', 'user-keys': 'Key thành viên',
  'posts': 'Trang web', 'diagnostics': 'Kiểm tra hệ thống', 'upgrade-requests': 'Yêu cầu nâng hạng', 'trial-requests': 'Thêm trang dịch thử', 'support-keys': 'Kho key cấp', 'promo-codes': 'Mã khuyến mại', 'notify': 'Telegram',
  'app-settings': 'Cấu hình', 'assistant-config': 'Cấu hình trợ lý', 'assistant-chat': 'Hội thoại trợ lý', 'feedback': 'Góp ý',
};
const vnDayStart = (d: Date) => { const x = new Date(d.getTime() + 7 * 3600_000); x.setUTCHours(0, 0, 0, 0); return new Date(x.getTime() - 7 * 3600_000); };
const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const fmtTime = (v: any) => { const d = v?.toDate ? v.toDate() : null; return d ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) : '—'; };

export const AdminLogViewer: React.FC<{ showToast: Toast; isPrimaryAdmin: boolean }> = ({ showToast, isPrimaryAdmin }) => {
  const [day, setDay] = React.useState(() => dayKey(new Date()));
  const [rows, setRows] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [actor, setActor] = React.useState('all');
  const [kind, setKind] = React.useState('all');
  const [q, setQ] = React.useState('');
  const [purging, setPurging] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const start = vnDayStart(new Date(`${day}T12:00:00+07:00`));
      const end = new Date(start.getTime() + 86400_000);
      const snap = await getDocs(query(collection(db, 'adminLogs'),
        where('at', '>=', Timestamp.fromDate(start)), where('at', '<', Timestamp.fromDate(end)), orderBy('at', 'desc'), limit(1000)));
      setRows(snap.docs.map(d => { const x: any = d.data(); return { id: d.id, ...x, summary: redactKeys(x.summary) }; }));
    } catch { showToast('Không đọc được nhật ký (cần đăng quy tắc Firestore v12.5).', 'error'); }
    finally { setLoading(false); }
  }, [day, showToast]);
  React.useEffect(() => { load(); }, [load]);

  const shift = (n: number) => { const d = new Date(`${day}T12:00:00+07:00`); d.setTime(d.getTime() + n * 86400_000); setDay(dayKey(d)); };
  const actors = Array.from(new Set(rows.map(r => r.actorEmail || r.actorUid))).sort();
  const kinds = Array.from(new Set(rows.map(r => r.action))).sort();
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(r =>
    (actor === 'all' || (r.actorEmail || r.actorUid) === actor) && (kind === 'all' || r.action === kind) &&
    (!needle || `${r.summary} ${r.targetEmail || ''} ${r.actorEmail || ''}`.toLowerCase().includes(needle)));
  const byActor = actors.map(a => ({ a, n: rows.filter(r => (r.actorEmail || r.actorUid) === a).length }));

  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Giờ', 'Người thao tác', 'Loại', 'Nội dung', 'Tài khoản liên quan', 'Nguồn'].map(esc).join(',')]
      .concat(shown.map(r => [fmtTime(r.at), r.actorEmail, ACTION_NAMES[r.action] || r.action, r.summary, r.targetEmail || '', r.source === 'app' ? 'Ứng dụng' : 'Máy chủ'].map(esc).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nhat-ky-quan-tri-${day}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const purge = async () => {
    if (!window.confirm('Xoá nhật ký quản trị cũ hơn 180 ngày?')) return;
    setPurging(true);
    try {
      const cutoff = Timestamp.fromMillis(Date.now() - 180 * 86400_000);
      let total = 0;
      for (let i = 0; i < 20; i++) {
        const snap = await getDocs(query(collection(db, 'adminLogs'), where('at', '<', cutoff), limit(300)));
        if (snap.empty) break;
        const b = writeBatch(db); snap.docs.forEach(d => b.delete(d.ref)); await b.commit(); total += snap.size;
      }
      showToast(total ? `Đã xoá ${total} dòng nhật ký cũ.` : 'Không có nhật ký nào cũ hơn 180 ngày.', 'success');
    } catch { showToast('Không xoá được nhật ký cũ.', 'error'); }
    finally { setPurging(false); }
  };

  return (
    <div className="space-y-4 max-w-5xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2"><ScrollText className="w-4 h-4 text-slate-400" />Nhật ký quản trị</h3>
        <p className="mt-1 text-xs text-slate-500">Mọi thao tác thay đổi của tài khoản quản trị: đổi Level, gói Lưu trữ, khoá, vai trò, tạo / xoá tài khoản, đặt mật khẩu, duyệt nâng hạng, cấu hình, bài viết, key hệ thống… Nhật ký không sửa được; không ghi mật khẩu hay key. Tổng kết theo người gửi kèm báo cáo Telegram cuối ngày.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white">
          <button type="button" onClick={() => shift(-1)} aria-label="Ngày trước" className="h-9 w-9 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 rounded-l-xl"><ChevronLeft className="w-4 h-4" /></button>
          <input type="date" aria-label="Ngày" value={day} max={dayKey(new Date())} onChange={e => e.target.value && setDay(e.target.value)} className="h-9 px-2 text-sm border-x border-slate-200 tabular-nums" />
          <button type="button" onClick={() => shift(1)} disabled={day >= dayKey(new Date())} aria-label="Ngày sau" className="h-9 w-9 inline-flex items-center justify-center text-slate-600 hover:bg-slate-50 rounded-r-xl disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
        </div>
        <select aria-label="Người thao tác" value={actor} onChange={e => setActor(e.target.value)} className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-sm max-w-[220px]">
          <option value="all">Mọi người ({rows.length})</option>
          {byActor.map(({ a, n }) => <option key={a} value={a}>{a} ({n})</option>)}
        </select>
        <select aria-label="Loại thao tác" value={kind} onChange={e => setKind(e.target.value)} className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-sm">
          <option value="all">Mọi loại</option>
          {kinds.map(k => <option key={k} value={k}>{ACTION_NAMES[k] || k}</option>)}
        </select>
        <label className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2.5" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email, nội dung…" className="h-9 w-full rounded-xl border border-slate-200 pl-8 pr-3 text-sm" />
        </label>
        <button type="button" onClick={exportCsv} disabled={!shown.length} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-40"><Download className="w-3.5 h-3.5" />Xuất CSV</button>
      </div>

      {loading ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>
        : !shown.length ? <div className="rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">Không có thao tác nào trong ngày này.</div>
        : (
          <div className="rounded-2xl border border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-[11px] text-slate-500 text-left">
                <tr><th className="px-3 py-2 font-medium w-20">Giờ</th><th className="px-3 py-2 font-medium">Người thao tác</th><th className="px-3 py-2 font-medium">Thao tác</th></tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.id} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">{fmtTime(r.at)}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-700 break-all max-w-[200px]">{r.actorEmail || r.actorUid}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[11px] font-medium mr-2">{ACTION_NAMES[r.action] || r.action}</span>
                      <span className="text-slate-900">{r.summary}</span>
                      {r.targetEmail && !String(r.summary).includes(r.targetEmail) && <span className="text-xs text-slate-500"> · {r.targetEmail}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {isPrimaryAdmin && (
        <button type="button" onClick={purge} disabled={purging} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 text-xs text-rose-700 hover:bg-rose-50 disabled:opacity-50">
          {purging ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}Xoá nhật ký cũ hơn 180 ngày
        </button>
      )}
    </div>
  );
};
