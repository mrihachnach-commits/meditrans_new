/**
 * v12.23: Quản trị → Doanh thu (quyền "revenue", chỉ xem).
 * Doanh thu theo ngày, tháng, gói; giao dịch đã duyệt; tiền về chưa khớp; tài khoản trả phí; xuất CSV.
 * Không sửa, không duyệt, không xoá gì. Số liệu lấy từ yêu cầu nâng cấp đã duyệt và nhật ký SePay.
 */
import React from 'react';
import { LineChart, RefreshCw, Download, Loader2, ArrowDown, ArrowUp, Wallet, Users, AlertTriangle, Clock } from 'lucide-react';
import { readApiJson } from '../../lib/apiError';

interface Props {
  showToast: (m: string, t: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string>;
}

interface Tx { id: string; at: number; email: string; pkg: string; pkgLabel: string; period: string; periodLabel: string; amount: number; listAmount: number; promo: number; paid: boolean; received: number; source: string; decidedBy: string; code: string }
interface PayIssue { id: string; at: number | null; amount: number; outcome: string; outcomeLabel: string; email: string; note: string }
interface Report {
  from: string; to: string;
  totals: { revenue: number; received: number; orders: number; freeUpgrades: number; freeValue: number; discount: number; avgOrder: number; payers: number };
  prev: { revenue: number; orders: number };
  byDay: Array<{ day: string; revenue: number; orders: number }>;
  byMonth: Array<{ month: string; revenue: number; orders: number }>;
  byPkg: Array<{ pkg: string; label: string; revenue: number; orders: number; byPeriod: Record<string, number> }>;
  pending: { count: number; amount: number; awaiting: number };
  payIssues: PayIssue[]; payIssueTotal: number;
  accounts: { totalUsers: number; newUsers: number; paidByLevel: Record<string, number>; paidTotal: number; storageActive: number; expiring7: number };
  transactions: Tx[]; truncated: boolean;
}

type Preset = 'today' | '7d' | '30d' | 'month' | 'lastMonth' | 'year' | 'custom';
const PRESETS: Array<{ id: Preset; label: string }> = [
  { id: 'today', label: 'Hôm nay' }, { id: '7d', label: '7 ngày' }, { id: '30d', label: '30 ngày' },
  { id: 'month', label: 'Tháng này' }, { id: 'lastMonth', label: 'Tháng trước' }, { id: 'year', label: 'Năm nay' }, { id: 'custom', label: 'Tuỳ chọn' },
];

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (day: string, k: number) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + k); return localDay(d); };
function rangeOf(p: Preset, custom: { from: string; to: string }) {
  const today = localDay();
  if (p === 'today') return { from: today, to: today };
  if (p === '7d') return { from: addDays(today, -6), to: today };
  if (p === '30d') return { from: addDays(today, -29), to: today };
  if (p === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (p === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (p === 'lastMonth') {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { from: localDay(d), to: localDay(end) };
  }
  return custom;
}

const vnd = (v: number) => `${Math.round(v || 0).toLocaleString('vi-VN')} đ`;
const num = (v: number) => Math.round(v || 0).toLocaleString('vi-VN');
const shortDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const monthLabel = (m: string) => `Tháng ${Number(m.slice(5, 7))}/${m.slice(0, 4)}`;
const when = (t: number | null) => (t ? new Date(t).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (!prev && !cur) return <span className="text-[11px] text-slate-400">kỳ trước: —</span>;
  if (!prev) return <span className="text-[11px] text-slate-400">kỳ trước chưa có</span>;
  const d = ((cur - prev) / prev) * 100;
  const Icon = d >= 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] ${Math.abs(d) < 0.5 ? 'text-slate-400' : d > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
      <Icon className="w-3 h-3" />{Math.round(Math.abs(d))}% so với kỳ trước
    </span>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="border border-slate-200 rounded-2xl p-4 bg-white min-w-0">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1 truncate">{value}</p>
      {sub && <div className="mt-1">{sub}</div>}
    </div>
  );
}

const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function downloadCsv(name: string, rows: unknown[][]) {
  const text = '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const RevenueManager: React.FC<Props> = ({ showToast, getIdToken }) => {
  const [preset, setPreset] = React.useState<Preset>('30d');
  const [custom, setCustom] = React.useState(() => ({ from: addDays(localDay(), -29), to: localDay() }));
  const [data, setData] = React.useState<Report | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [q, setQ] = React.useState('');
  const range = rangeOf(preset, custom);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const token = await getIdToken();
      const r = await fetch(`/api/admin/revenue?from=${range.from}&to=${range.to}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const j: any = await readApiJson(r);
      // v19.4: phản hồi thiếu mục (máy chủ cũ, lỗi giữa chừng) → báo lỗi thay vì làm sập cả trang Quản trị
      if (!j?.totals || !j?.prev || !j?.accounts || !Array.isArray(j?.transactions)) throw new Error('Báo cáo doanh thu chưa đầy đủ, bạn bấm Làm mới.');
      setData({ ...j, byDay: j.byDay || [], byPkg: j.byPkg || [], byMonth: j.byMonth || [], payIssues: j.payIssues || [] });
    } catch (e: any) { showToast(e?.message || 'Không tải được báo cáo doanh thu.', 'error'); }
    finally { setLoading(false); }
  }, [getIdToken, showToast, range.from, range.to]);
  React.useEffect(() => { void load(); }, [load]);

  const tx = React.useMemo(() => {
    const k = q.trim().toLowerCase();
    const list = data?.transactions || [];
    return k ? list.filter(t => t.email.toLowerCase().includes(k) || t.code.toLowerCase().includes(k) || t.pkgLabel.toLowerCase().includes(k)) : list;
  }, [data, q]);

  const exportTx = () => {
    if (!data) return;
    downloadCsv(`doanh-thu_${data.from}_${data.to}.csv`, [
      ['Thời gian', 'Email', 'Gói', 'Thời hạn', 'Giá niêm yết', 'Khuyến mãi (%)', 'Thành tiền', 'Có thu tiền', 'Ngân hàng ghi nhận', 'Nguồn', 'Người duyệt', 'Mã'],
      ...data.transactions.map(t => [when(t.at), t.email, t.pkgLabel, t.periodLabel, t.listAmount, t.promo, t.amount, t.paid ? 'Có' : 'Không', t.received, t.source, t.decidedBy, t.code]),
    ]);
  };
  const exportDays = () => {
    if (!data) return;
    downloadCsv(`doanh-thu-theo-ngay_${data.from}_${data.to}.csv`, [['Ngày', 'Doanh thu', 'Số đơn'], ...data.byDay.map(d => [d.day, d.revenue, d.orders])]);
  };

  const maxDay = Math.max(1, ...(data?.byDay || []).map(d => d.revenue));
  const days = data?.byDay || [];
  const showEvery = days.length > 31 ? Math.ceil(days.length / 12) : days.length > 14 ? 3 : 1;

  return (
    <div className="space-y-5 @container">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2"><LineChart className="w-5 h-5 text-indigo-600" />Doanh thu</h3>
          <p className="text-xs text-slate-500 mt-0.5">Tính theo ngày duyệt nâng cấp, giờ Việt Nam. Chỉ xem, không thay đổi dữ liệu.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={exportTx} disabled={!data || !data.transactions.length} className="h-9 px-3 rounded-lg border border-slate-200 text-sm inline-flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-40"><Download className="w-4 h-4" />Giao dịch CSV</button>
          <button onClick={exportDays} disabled={!data} className="h-9 px-3 rounded-lg border border-slate-200 text-sm inline-flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-40"><Download className="w-4 h-4" />Theo ngày CSV</button>
          <button onClick={() => void load()} disabled={loading} aria-label="Tải lại" className="h-9 w-9 rounded-lg border border-slate-200 inline-flex items-center justify-center hover:bg-slate-50 disabled:opacity-40">{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {PRESETS.map(p => (
          <button key={p.id} type="button" onClick={() => setPreset(p.id)}
            className={`h-8 px-3 rounded-full text-xs border ${preset === p.id ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{p.label}</button>
        ))}
        {preset === 'custom' && (
          <span className="inline-flex items-center gap-1.5 ml-1">
            <input type="date" value={custom.from} max={custom.to} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} className="h-8 px-2 rounded-lg border border-slate-200 text-xs" aria-label="Từ ngày" />
            <span className="text-xs text-slate-400">đến</span>
            <input type="date" value={custom.to} min={custom.from} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} className="h-8 px-2 rounded-lg border border-slate-200 text-xs" aria-label="Đến ngày" />
          </span>
        )}
      </div>

      {!data ? (
        <div className="py-16 text-center text-sm text-slate-400">{loading ? <Loader2 className="w-5 h-5 animate-spin inline" /> : 'Chưa có dữ liệu.'}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 @3xl:grid-cols-4 gap-3">
            <Tile label="Doanh thu" value={vnd(data.totals.revenue)} sub={<Delta cur={data.totals.revenue} prev={data.prev.revenue} />} />
            <Tile label="Số đơn có thu tiền" value={num(data.totals.orders)} sub={<Delta cur={data.totals.orders} prev={data.prev.orders} />} />
            <Tile label="Giá trị trung bình mỗi đơn" value={vnd(data.totals.avgOrder)} sub={<span className="text-[11px] text-slate-500">{num(data.totals.payers)} người trả tiền</span>} />
            <Tile label="Ngân hàng ghi nhận" value={vnd(data.totals.received)} sub={<span className="text-[11px] text-slate-500">Đã giảm giá {vnd(data.totals.discount)}</span>} />
          </div>

          <div className="grid grid-cols-1 @3xl:grid-cols-3 gap-3">
            <div className="border border-amber-200 bg-amber-50/60 rounded-2xl p-4">
              <p className="text-xs font-medium text-amber-800 inline-flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" />Đang chờ</p>
              <p className="text-sm text-slate-800 mt-1.5">{num(data.pending.count)} yêu cầu chờ duyệt, tổng {vnd(data.pending.amount)}</p>
              <p className="text-xs text-slate-500 mt-0.5">{num(data.pending.awaiting)} yêu cầu chưa chuyển khoản</p>
            </div>
            <div className="border border-slate-200 rounded-2xl p-4">
              <p className="text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"><Users className="w-3.5 h-3.5" />Tài khoản trả phí đang còn hạn</p>
              <p className="text-sm text-slate-800 mt-1.5">{num(data.accounts.paidTotal)} tài khoản: L2 {num(data.accounts.paidByLevel['2'])} · L3 {num(data.accounts.paidByLevel['3'])} · L4 {num(data.accounts.paidByLevel['4'])}</p>
              <p className="text-xs text-slate-500 mt-0.5">Gói Lưu trữ {num(data.accounts.storageActive)} · sắp hết hạn trong 7 ngày {num(data.accounts.expiring7)}</p>
            </div>
            <div className="border border-slate-200 rounded-2xl p-4">
              <p className="text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5" />Người dùng</p>
              <p className="text-sm text-slate-800 mt-1.5">{num(data.accounts.totalUsers)} tài khoản, {num(data.accounts.newUsers)} mới trong kỳ</p>
              <p className="text-xs text-slate-500 mt-0.5">Tỉ lệ trả phí {data.accounts.totalUsers ? Math.round((data.accounts.paidTotal / data.accounts.totalUsers) * 1000) / 10 : 0}% · nâng cấp không thu tiền {num(data.totals.freeUpgrades)}</p>
            </div>
          </div>

          <section className="border border-slate-200 rounded-2xl p-4 bg-white">
            <h4 className="text-sm font-semibold text-slate-900 mb-3">Doanh thu theo ngày</h4>
            {data.totals.revenue === 0 ? <p className="text-xs text-slate-400 py-6 text-center">Không có doanh thu trong khoảng này.</p> : (
              <div className="overflow-x-auto">
                <div className="flex items-end gap-[3px] h-40" style={{ minWidth: `${Math.max(days.length * 10, 280)}px` }}>
                  {days.map((d, i) => (
                    <div key={d.day} className="flex-1 flex flex-col items-center justify-end h-full min-w-[6px]" title={`${shortDay(d.day)}: ${vnd(d.revenue)} · ${d.orders} đơn`}>
                      <div className={`w-full rounded-t ${d.revenue ? 'bg-indigo-500' : 'bg-slate-100'}`} style={{ height: `${d.revenue ? Math.max(4, (d.revenue / maxDay) * 100) : 2}%` }} />
                      <span className="text-[9px] text-slate-400 mt-1 h-3 whitespace-nowrap">{i % showEvery === 0 ? shortDay(d.day) : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 @3xl:grid-cols-2 gap-3">
            <section className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <h4 className="text-sm font-semibold text-slate-900 px-4 pt-3 pb-2">Theo gói</h4>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left font-medium px-4 py-2">Gói</th><th className="text-right font-medium px-3 py-2">Đơn</th><th className="text-right font-medium px-4 py-2">Doanh thu</th></tr></thead>
                <tbody>
                  {data.byPkg.map(p => (
                    <tr key={p.pkg} className="border-t border-slate-100">
                      <td className="px-4 py-2"><span className="text-slate-800">{p.label}</span><span className="block text-[11px] text-slate-400">{Object.entries(p.byPeriod).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{num(p.orders)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{vnd(p.revenue)}</td>
                    </tr>
                  ))}
                  {!data.byPkg.length && <tr><td colSpan={3} className="px-4 py-5 text-center text-slate-400">Chưa có đơn.</td></tr>}
                </tbody>
              </table>
            </section>
            <section className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <h4 className="text-sm font-semibold text-slate-900 px-4 pt-3 pb-2">Theo tháng</h4>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left font-medium px-4 py-2">Tháng</th><th className="text-right font-medium px-3 py-2">Đơn</th><th className="text-right font-medium px-4 py-2">Doanh thu</th></tr></thead>
                <tbody>
                  {data.byMonth.map(m => (
                    <tr key={m.month} className="border-t border-slate-100"><td className="px-4 py-2 text-slate-800">{monthLabel(m.month)}</td><td className="px-3 py-2 text-right tabular-nums">{num(m.orders)}</td><td className="px-4 py-2 text-right tabular-nums">{vnd(m.revenue)}</td></tr>
                  ))}
                  {!data.byMonth.length && <tr><td colSpan={3} className="px-4 py-5 text-center text-slate-400">Chưa có đơn.</td></tr>}
                </tbody>
              </table>
            </section>
          </div>

          {data.payIssues.length > 0 && (
            <section className="border border-rose-200 rounded-2xl overflow-hidden bg-white">
              <h4 className="text-sm font-semibold text-rose-800 px-4 pt-3 pb-1 inline-flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" />Tiền về cần xem tay ({data.payIssues.length}, tổng {vnd(data.payIssueTotal)})</h4>
              <p className="text-[11px] text-slate-500 px-4 pb-2">Từ ngân hàng tự động (MB Bank, SePay) trong kỳ. Người có quyền duyệt xử lý ở mục Yêu cầu.</p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs min-w-[560px]">
                  <thead className="bg-slate-50 text-slate-500"><tr><th className="text-left font-medium px-4 py-2">Lúc</th><th className="text-right font-medium px-3 py-2">Số tiền</th><th className="text-left font-medium px-3 py-2">Tình trạng</th><th className="text-left font-medium px-4 py-2">Email / ghi chú</th></tr></thead>
                  <tbody>
                    {data.payIssues.map(p => (
                      <tr key={p.id} className="border-t border-slate-100"><td className="px-4 py-2 whitespace-nowrap">{when(p.at)}</td><td className="px-3 py-2 text-right tabular-nums">{vnd(p.amount)}</td><td className="px-3 py-2">{p.outcomeLabel}</td><td className="px-4 py-2 text-slate-600"><span className="block truncate max-w-[280px]">{p.email || p.note || '—'}</span></td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
              <h4 className="text-sm font-semibold text-slate-900">Giao dịch đã duyệt ({num(tx.length)})</h4>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email, mã, gói" className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs w-52" aria-label="Tìm giao dịch" />
            </div>
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-xs min-w-[720px]">
                <thead className="bg-slate-50 text-slate-500 sticky top-0"><tr>
                  <th className="text-left font-medium px-4 py-2">Lúc duyệt</th><th className="text-left font-medium px-3 py-2">Email</th><th className="text-left font-medium px-3 py-2">Gói</th>
                  <th className="text-right font-medium px-3 py-2">Thành tiền</th><th className="text-left font-medium px-3 py-2">Nguồn</th><th className="text-left font-medium px-4 py-2">Mã</th>
                </tr></thead>
                <tbody>
                  {tx.slice(0, 500).map(t => (
                    <tr key={t.id} className={`border-t border-slate-100 ${t.paid ? '' : 'text-slate-400'}`}>
                      <td className="px-4 py-2 whitespace-nowrap">{when(t.at)}</td>
                      <td className="px-3 py-2"><span className="block truncate max-w-[220px]">{t.email}</span></td>
                      <td className="px-3 py-2 whitespace-nowrap">{t.pkgLabel} · {t.periodLabel}</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{t.paid ? vnd(t.amount) : 'Không thu'}{t.promo > 0 && <span className="block text-[10px] text-emerald-700">giảm {t.promo}%</span>}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{t.source}</td>
                      <td className="px-4 py-2 font-mono text-[11px]">{t.code || '—'}</td>
                    </tr>
                  ))}
                  {!tx.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">Không có giao dịch.</td></tr>}
                </tbody>
              </table>
            </div>
            {(tx.length > 500 || data.truncated) && <p className="text-[11px] text-slate-500 px-4 py-2 border-t border-slate-100">Bảng chỉ hiện 500 dòng đầu. Tải CSV để xem đủ{data.truncated ? ' (tối đa 2.000 giao dịch, hãy chọn khoảng ngày ngắn hơn)' : ''}.</p>}
          </section>
        </>
      )}
    </div>
  );
};
