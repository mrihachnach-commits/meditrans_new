/**
 * v12.15: Quản trị → Thống kê dịch (Level 5+).
 * Số trang dịch theo loại, theo ngày, theo người dùng; tỉ lệ lỗi, thời gian, dịch lại; gợi ý cải thiện; xuất CSV.
 */
import React from 'react';
import { BarChart3, RefreshCw, Download, Loader2, Lightbulb, Search, ArrowDown, ArrowUp, Bug, Copy, ChevronDown, ChevronRight } from 'lucide-react';
import { auth } from '../../firebase';
import { readApiJson } from '../../lib/apiError';
const cn = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(' ');
import type { Level1LimitsConfig } from '../../services/appSettings';
import {
  STAT_KINDS, KIND_LABEL, ERR_LABEL, DEV_LABEL, aggregate, previousRange, toCsv,
  type StatDoc, type StatUser, type StatKindKey, type UserRow, type Agg,
} from '../../lib/statsAggregate';

interface Props {
  showToast: (m: string, t: 'success' | 'error' | 'info') => void;
  level1Limits?: Level1LimitsConfig;
}

type Preset = 'today' | '7d' | '30d' | 'month' | 'lastMonth' | 'custom';
const PRESETS: Array<{ id: Preset; label: string }> = [
  { id: 'today', label: 'Hôm nay' }, { id: '7d', label: '7 ngày' }, { id: '30d', label: '30 ngày' },
  { id: 'month', label: 'Tháng này' }, { id: 'lastMonth', label: 'Tháng trước' }, { id: 'custom', label: 'Tuỳ chọn' },
];
const SHORT_KIND: Record<StatKindKey, string> = { normal: 'Thường', advanced: 'Chuyên sâu', layout: 'Giữ ĐD', summary: 'Tóm tắt' };
const KIND_COLOR: Record<StatKindKey, string> = { normal: '#4f46e5', advanced: '#0ea5e9', layout: '#f59e0b', summary: '#10b981' };

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (day: string, k: number) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + k); return localDay(d); };
function rangeOf(p: Preset, custom: { from: string; to: string }) {
  const today = localDay();
  if (p === 'today') return { from: today, to: today };
  if (p === '7d') return { from: addDays(today, -6), to: today };
  if (p === '30d') return { from: addDays(today, -29), to: today };
  if (p === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (p === 'lastMonth') {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    const first = localDay(d); const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { from: first, to: localDay(end) };
  }
  return custom;
}

const fmt = (v: number) => Math.round(v).toLocaleString('vi-VN');
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
const fmtPct = (v: number) => `${v < 10 && v > 0 ? v.toFixed(1).replace('.', ',') : Math.round(v)}%`;
const secs = (ms: number, pages: number) => (pages > 0 ? ms / pages / 1000 : 0);
const fmtSec = (s: number) => (s > 0 ? `${s < 10 ? s.toFixed(1).replace('.', ',') : Math.round(s)} giây` : '—');
const shortDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

function Delta({ cur, prev, invert }: { cur: number; prev: number; invert?: boolean }) {
  if (!prev && !cur) return <span className="text-[11px] text-slate-400">so với kỳ trước: —</span>;
  if (!prev) return <span className="text-[11px] text-slate-400">kỳ trước chưa có dữ liệu</span>;
  const d = ((cur - prev) / prev) * 100;
  const good = invert ? d < 0 : d > 0;
  const Icon = d >= 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] ${Math.abs(d) < 0.5 ? 'text-slate-400' : good ? 'text-emerald-700' : 'text-rose-600'}`}>
      <Icon className="w-3 h-3" />{fmtPct(Math.abs(d))} so với kỳ trước
    </span>
  );
}

function DayChart({ agg }: { agg: Agg }) {
  const days = agg.days;
  const totals = days.map(d => STAT_KINDS.reduce((a, k) => a + agg.perDay[d][k], 0));
  const max = Math.max(1, ...totals);
  const step = max <= 5 ? 1 : Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const W = 720, H = 200, L = 36, B = 22, T = 8;
  const bw = (W - L) / Math.max(1, days.length);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const ticks = [0, top / 2, top];
  const labelEvery = Math.ceil(days.length / 10);
  const [hover, setHover] = React.useState<number | null>(null);
  const hd = hover !== null ? days[hover] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[200px]" role="img" aria-label="Số trang dịch theo ngày" onMouseLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#94a3b8" className="tabular-nums">{fmt(t)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          let acc = 0;
          const x = L + i * bw + bw * 0.15, w = Math.max(1, bw * 0.7);
          return (
            <g key={d} onMouseEnter={() => setHover(i)}>
              <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill={hover === i ? '#f1f5f9' : 'transparent'} />
              {STAT_KINDS.map(k => {
                const v = agg.perDay[d][k]; if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v); acc += v;
                return <rect key={k} x={x} y={y1} width={w} height={Math.max(0.5, y0 - y1)} fill={KIND_COLOR[k]} rx={w > 6 ? 2 : 0} />;
              })}
              {(i % labelEvery === 0 || i === days.length - 1) && (
                <text x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="#94a3b8">{shortDay(d)}</text>
              )}
            </g>
          );
        })}
      </svg>
      {hd && (
        <div className="pointer-events-none absolute top-1 right-1 bg-white/95 border border-slate-200 rounded-lg shadow-sm px-3 py-2 text-[11px] text-slate-600 min-w-[150px]">
          <div className="font-semibold text-slate-800 mb-1">{shortDay(hd)}/{hd.slice(0, 4)} · {fmt(totals[hover!])} trang</div>
          {STAT_KINDS.map(k => (
            <div key={k} className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-sm" style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span>
              <span className="tabular-nums">{fmt(agg.perDay[hd][k])}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function insights(cur: Agg, prev: Agg, phoneShare: number): Array<{ tone: 'warn' | 'info' | 'good'; text: React.ReactNode }> {
  const out: Array<{ tone: 'warn' | 'info' | 'good'; text: React.ReactNode }> = [];
  if (!cur.total && !cur.fail) return out;
  const errTotal = Object.values(cur.err).reduce((a, b) => a + b, 0);
  const topErr = Object.entries(cur.err).sort((a, b) => b[1] - a[1])[0];
  for (const k of STAT_KINDS) {
    const c = cur.kinds[k]; const tries = c.ok + c.fail;
    if (tries >= 10 && pct(c.fail, tries) >= 5) out.push({ tone: 'warn', text: <><b>{KIND_LABEL[k]}</b> lỗi {fmtPct(pct(c.fail, tries))} số lần dịch ({fmt(c.fail)}/{fmt(tries)}).</> });
    if (c.ok >= 20 && pct(c.redo, c.ok) >= 10) out.push({ tone: 'warn', text: <><b>{KIND_LABEL[k]}</b>: {fmtPct(pct(c.redo, c.ok))} trang phải dịch lại — có thể bản dịch chưa ưng ý.</> });
  }
  if (topErr && errTotal >= 5) {
    const [k, v] = topErr;
    const hint = k === 'quota' ? 'Gợi ý: hướng dẫn thêm key dự phòng, giới thiệu Level 3 (nhiều key tự đổi).'
      : k === 'key' ? 'Gợi ý: làm rõ bước lấy và dán key Gemini, kiểm tra key ngay khi nhập.'
      : k === 'network' ? 'Gợi ý: máy chủ AI bận — giảm số luồng mặc định hoặc thêm tự thử lại.'
      : k === 'blocked' ? 'Gợi ý: một số trang bị AI từ chối, thử model khác cho các trang này.' : '';
    out.push({ tone: 'info', text: <>Lỗi hay gặp nhất: <b>{ERR_LABEL[k] || k}</b> ({fmtPct(pct(v, errTotal))} số lỗi). {hint}</> });
  }
  const limitUsers = cur.users.filter(u => u.level === 1 && u.limitDays > 0);
  if (limitUsers.length) out.push({ tone: 'good', text: <><b>{limitUsers.length}</b> tài khoản Level 1 đã dùng hết hạn mức ngày — ứng viên nâng cấp: {limitUsers.slice(0, 3).map(u => u.email).join(', ')}{limitUsers.length > 3 ? '…' : ''}</> });
  const lay = cur.kinds.layout; const laySec = secs(lay.ms, lay.ok);
  if (lay.ok >= 10 && laySec > 45) out.push({ tone: 'info', text: <>Giữ định dạng trung bình <b>{fmtSec(laySec)}</b>/trang — chậm, nên xem lại số luồng hoặc model.</> });
  if (phoneShare >= 30) out.push({ tone: 'info', text: <><b>{fmtPct(phoneShare)}</b> số trang được dịch trên điện thoại — ưu tiên trải nghiệm điện thoại.</> });
  if (cur.activeUsers >= 5) {
    const oneDay = cur.users.filter(u => u.activeDays <= 1).length;
    if (cur.days.length >= 7 && pct(oneDay, cur.activeUsers) >= 50) out.push({ tone: 'warn', text: <><b>{fmtPct(pct(oneDay, cur.activeUsers))}</b> người dùng chỉ dịch trong 1 ngày rồi không quay lại — xem lại hướng dẫn ban đầu.</> });
  }
  if (prev.total > 0 && cur.total > prev.total * 1.2) out.push({ tone: 'good', text: <>Số trang dịch tăng {fmtPct(pct(cur.total - prev.total, prev.total))} so với kỳ trước.</> });
  return out;
}

interface ErrGroup {
  id: string; day: string; kind: StatKindKey; reason: string; status: number; msg: string; name: string; stack: string;
  count: number; users: number; lastEmail: string; lastPages: number[]; lastAt: number | null;
  dev: Record<string, number>; eng: Record<string, number>; lv: Record<string, number>; ver: Record<string, number>;
}
const fmtMap = (m: Record<string, number>, label?: Record<string, string>) =>
  Object.entries(m || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${label?.[k] || k.replace(/_/g, '.')} ${v}`).join(', ');

/** Văn bản gửi cho người sửa lỗi: không có key, token, email (đã xoá khi ghi) */
function errorReport(errors: ErrGroup[], from: string, to: string): string {
  const lines = [`# Nhật ký lỗi dịch MedTran — ${from} → ${to}`, `Tổng: ${errors.reduce((a, e) => a + e.count, 0)} lần lỗi, ${errors.length} nhóm lỗi.`, ''];
  errors.slice(0, 40).forEach((e, i) => {
    lines.push(`## ${i + 1}. ${KIND_LABEL[e.kind] || e.kind} · ${ERR_LABEL[e.reason] || e.reason}${e.status ? ` · mã ${e.status}` : ''} · ${e.count} lần · ${e.users} người · ngày ${e.day}`);
    lines.push(`- Nội dung lỗi: ${e.msg}`);
    if (e.name && e.name !== 'Error') lines.push(`- Loại lỗi: ${e.name}`);
    if (e.stack) lines.push(`- Vị trí trong mã: ${e.stack}`);
    if (e.lastPages?.length) lines.push(`- Trang gặp lỗi (mẫu): ${e.lastPages.join(', ')}`);
    const eng = fmtMap(e.eng); if (eng) lines.push(`- Cách gọi AI: ${eng}`);
    const lv = fmtMap(e.lv); if (lv) lines.push(`- Level: ${lv}`);
    const dev = fmtMap(e.dev, DEV_LABEL); if (dev) lines.push(`- Thiết bị: ${dev}`);
    const ver = fmtMap(e.ver); if (ver) lines.push(`- Phiên bản: ${ver}`);
    lines.push('');
  });
  return lines.join('\n');
}

function ErrorLog({ errors, loading, from, to, showToast }: { errors: ErrGroup[]; loading: boolean; from: string; to: string; showToast: Props['showToast'] }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const [kind, setKind] = React.useState<'all' | StatKindKey>('all');
  const list = kind === 'all' ? errors : errors.filter(e => e.kind === kind);
  const total = list.reduce((a, e) => a + e.count, 0);
  const copy = async () => {
    const text = errorReport(list, from, to);
    try { await navigator.clipboard.writeText(text); showToast('Đã chép báo cáo lỗi — dán vào tin nhắn gửi người sửa lỗi.', 'success'); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); showToast('Đã chép báo cáo lỗi.', 'success'); } catch { showToast('Không chép được, hãy dùng "Tải tệp".', 'error'); }
      ta.remove();
    }
  };
  const download = () => {
    const blob = new Blob([errorReport(list, from, to)], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nhat-ky-loi-${from}-${to}.md`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <section className="bg-white border border-slate-200 rounded-2xl">
      <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
        <h4 className="text-sm font-semibold text-slate-800 mr-auto inline-flex items-center gap-2"><Bug className="w-4 h-4 text-rose-500" />Nhật ký lỗi <span className="font-normal text-slate-400">({total.toLocaleString('vi-VN')} lần, {list.length} nhóm)</span></h4>
        <select value={kind} onChange={e => setKind(e.target.value as any)} className="h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700">
          <option value="all">Mọi loại dịch</option>
          {STAT_KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <button type="button" onClick={copy} disabled={!list.length} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-40"><Copy className="w-3.5 h-3.5" />Chép báo cáo để gửi</button>
        <button type="button" onClick={download} disabled={!list.length} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 disabled:opacity-40"><Download className="w-3.5 h-3.5" />Tải tệp</button>
      </div>
      <p className="px-4 -mt-1 pb-3 text-[11px] text-slate-400">Lỗi giống nhau được gom thành 1 nhóm. Nội dung đã tự xoá API key, token, email. Ghi từ bản v12.17.</p>
      {loading && !errors.length ? <div className="py-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-300" /></div>
        : !list.length ? <p className="px-4 pb-5 text-xs text-slate-400">Không có lỗi nào trong khoảng này.</p>
        : (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {list.slice(0, 200).map(e => {
            const isOpen = open === e.id;
            return (
              <li key={e.id} className="px-4 py-3">
                <button type="button" onClick={() => setOpen(isOpen ? null : e.id)} className="w-full text-left flex items-start gap-3">
                  {isOpen ? <ChevronDown className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-1.5 h-5 rounded bg-slate-100 text-slate-700"><i className="w-2 h-2 rounded-sm" style={{ background: KIND_COLOR[e.kind] || '#94a3b8' }} />{KIND_LABEL[e.kind] || e.kind}</span>
                      <span className="px-1.5 h-5 inline-flex items-center rounded bg-rose-50 text-rose-700">{ERR_LABEL[e.reason] || e.reason}</span>
                      {e.status ? <span className="px-1.5 h-5 inline-flex items-center rounded bg-slate-100 text-slate-600 font-mono">{e.status}</span> : null}
                      <span className="text-slate-400">{shortDay(e.day)}</span>
                    </div>
                    <p className={cn('mt-1 text-xs text-slate-700 font-mono break-words', !isOpen && 'line-clamp-2')}>{e.msg}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-slate-900 tabular-nums">{e.count.toLocaleString('vi-VN')}</p>
                    <p className="text-[11px] text-slate-400 whitespace-nowrap">{e.users} người</p>
                  </div>
                </button>
                {isOpen && (
                  <dl className="mt-2 ml-7 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] text-slate-600">
                    {e.name && <><dt className="text-slate-400">Loại lỗi</dt><dd className="font-mono">{e.name}</dd></>}
                    {e.stack && <><dt className="text-slate-400">Vị trí mã</dt><dd className="font-mono break-all">{e.stack}</dd></>}
                    {e.lastPages?.length ? <><dt className="text-slate-400">Trang (mẫu)</dt><dd>{e.lastPages.join(', ')}</dd></> : null}
                    {fmtMap(e.eng) && <><dt className="text-slate-400">Cách gọi AI</dt><dd>{fmtMap(e.eng)}</dd></>}
                    {fmtMap(e.lv) && <><dt className="text-slate-400">Level</dt><dd>{fmtMap(e.lv)}</dd></>}
                    {fmtMap(e.dev, DEV_LABEL) && <><dt className="text-slate-400">Thiết bị</dt><dd>{fmtMap(e.dev, DEV_LABEL)}</dd></>}
                    {fmtMap(e.ver) && <><dt className="text-slate-400">Phiên bản</dt><dd>{fmtMap(e.ver)}</dd></>}
                    {e.lastEmail && <><dt className="text-slate-400">Gần nhất</dt><dd>{e.lastEmail}{e.lastAt ? ` · ${new Date(e.lastAt).toLocaleString('vi-VN')}` : ''}</dd></>}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

type SortKey = 'total' | StatKindKey | 'fail' | 'activeDays' | 'lastDay' | 'limitDays';

export const TranslationStatsManager: React.FC<Props> = ({ showToast, level1Limits }) => {
  const [preset, setPreset] = React.useState<Preset>('30d');
  const [custom, setCustom] = React.useState(() => ({ from: addDays(localDay(), -6), to: localDay() }));
  const range = rangeOf(preset, custom);
  const prevR = previousRange(range.from, range.to);
  const [data, setData] = React.useState<{ stats: StatDoc[]; users: StatUser[]; from: string; to: string } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [q, setQ] = React.useState('');
  const [sort, setSort] = React.useState<SortKey>('total');
  const [levelFilter, setLevelFilter] = React.useState<'all' | '1' | 'paid'>('all');
  const [errors, setErrors] = React.useState<ErrGroup[]>([]);

  const load = React.useCallback(async () => {
    if (range.from > range.to) { setError('Ngày bắt đầu phải trước ngày kết thúc.'); return; }
    setLoading(true); setError('');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Phiên đăng nhập đã hết, hãy đăng nhập lại.');
      const r = await fetch(`/api/admin/stats?from=${prevR.from}&to=${range.to}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await readApiJson(r);
      setData({ stats: j.stats || [], users: j.users || [], from: range.from, to: range.to });
      // nhật ký lỗi chi tiết (không chặn phần thống kê nếu lỗi)
      fetch(`/api/admin/stats?errors=1&from=${range.from}&to=${range.to}`, { headers: { Authorization: `Bearer ${token}` } })
        .then(x => x.ok ? x.json() : { errors: [] }).then(x => setErrors(x.errors || [])).catch(() => setErrors([]));
    } catch (e: any) {
      setError(e?.message || 'Không tải được thống kê.');
    } finally { setLoading(false); }
  }, [range.from, range.to, prevR.from]);
  React.useEffect(() => { void load(); }, [load]);

  const limits = React.useMemo(() => (level1Limits ? { normal: level1Limits.dailyNormalPages, layout: level1Limits.dailyLayoutPages, summary: level1Limits.dailySummaryPages } : undefined), [level1Limits]);
  const cur = React.useMemo(() => aggregate(data?.stats || [], data?.users || [], range.from, range.to, limits), [data, range.from, range.to, limits]);
  const prev = React.useMemo(() => aggregate(data?.stats || [], data?.users || [], prevR.from, prevR.to), [data, prevR.from, prevR.to]);

  const devTotal = Object.values(cur.dev).reduce((a, b) => a + b, 0);
  const phoneShare = pct(cur.dev.phone || 0, devTotal);
  const tips = insights(cur, prev, phoneShare);
  const tries = cur.total + cur.fail;
  const prevTries = prev.total + prev.fail;
  const allMs = STAT_KINDS.filter(k => k !== 'summary').reduce((a, k) => a + cur.kinds[k].ms, 0);
  const allPages = STAT_KINDS.filter(k => k !== 'summary').reduce((a, k) => a + cur.kinds[k].ok, 0);
  const prevMs = STAT_KINDS.filter(k => k !== 'summary').reduce((a, k) => a + prev.kinds[k].ms, 0);
  const prevPages = STAT_KINDS.filter(k => k !== 'summary').reduce((a, k) => a + prev.kinds[k].ok, 0);

  const rows = React.useMemo(() => {
    const s = q.trim().toLowerCase();
    let list = cur.users.filter(u => !s || u.email.toLowerCase().includes(s) || u.name.toLowerCase().includes(s));
    if (levelFilter === '1') list = list.filter(u => u.level === 1);
    if (levelFilter === 'paid') list = list.filter(u => u.level >= 2 && u.level <= 4);
    const val = (u: UserRow): number | string => sort === 'total' ? u.total : sort === 'fail' ? u.fail : sort === 'activeDays' ? u.activeDays : sort === 'lastDay' ? u.lastDay : sort === 'limitDays' ? u.limitDays : u.kinds[sort];
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return x < y ? 1 : x > y ? -1 : b.total - a.total; });
  }, [cur.users, q, sort, levelFilter]);

  const exportCsv = () => {
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `thong-ke-dich-${range.from}-${range.to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(`Đã xuất ${rows.length} dòng.`, 'success');
  };

  const Th = ({ k, children, className = '' }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={`px-3 py-2 font-medium text-right whitespace-nowrap ${className}`}>
      <button type="button" onClick={() => setSort(k)} className={`inline-flex items-center gap-0.5 hover:text-slate-900 ${sort === k ? 'text-slate-900' : ''}`}>
        {children}{sort === k && <ArrowDown className="w-3 h-3" />}
      </button>
    </th>
  );

  return (
    <div className="space-y-5">
      {/* Khoảng thời gian */}
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2 mr-2"><BarChart3 className="w-4 h-4 text-slate-400" />Thống kê dịch</h3>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map(p => (
            <button key={p.id} type="button" onClick={() => setPreset(p.id)}
              className={`h-8 px-3 rounded-full text-xs border transition-colors ${preset === p.id ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <input type="date" value={custom.from} max={custom.to} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} className="h-8 px-2 rounded-lg border border-slate-200 text-xs" />
            đến
            <input type="date" value={custom.to} min={custom.from} max={localDay()} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} className="h-8 px-2 rounded-lg border border-slate-200 text-xs" />
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={() => void load()} disabled={loading} aria-label="Tải lại" title="Tải lại"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 disabled:opacity-50">
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </button>
          <button type="button" onClick={exportCsv} disabled={!rows.length}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:border-slate-300 disabled:opacity-50">
            <Download className="w-3.5 h-3.5" />Xuất CSV
          </button>
        </div>
      </div>
      <p className="-mt-3 text-[11px] text-slate-400">{shortDay(range.from)}/{range.from.slice(0, 4)} – {shortDay(range.to)}/{range.to.slice(0, 4)} · so với {shortDay(prevR.from)} – {shortDay(prevR.to)} · số liệu ghi từ bản v12.15, cho mọi Level</p>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">{error}</div>}

      {/* Chỉ số chính */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Trang đã dịch', value: fmt(cur.total), delta: <Delta cur={cur.total} prev={prev.total} />, sub: `${fmt(cur.docs)} tài liệu` },
          { label: 'Người dùng có dịch', value: fmt(cur.activeUsers), delta: <Delta cur={cur.activeUsers} prev={prev.activeUsers} />, sub: cur.activeUsers ? `TB ${fmt(cur.total / cur.activeUsers)} trang/người` : '' },
          { label: 'Tỉ lệ lỗi', value: tries ? fmtPct(pct(cur.fail, tries)) : '—', delta: <Delta cur={pct(cur.fail, tries)} prev={pct(prev.fail, prevTries)} invert />, sub: `${fmt(cur.fail)} lần lỗi · ${fmt(cur.redo)} trang dịch lại` },
          { label: 'Thời gian / trang', value: fmtSec(secs(allMs, allPages)), delta: <Delta cur={secs(allMs, allPages)} prev={secs(prevMs, prevPages)} invert />, sub: 'không tính tóm tắt' },
        ].map(c => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-2xl px-4 py-3.5">
            <p className="text-xs text-slate-500">{c.label}</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{c.value}</p>
            <div className="mt-1">{c.delta}</div>
            {c.sub && <p className="text-[11px] text-slate-400 mt-0.5">{c.sub}</p>}
          </div>
        ))}
      </div>

      {/* Biểu đồ theo ngày */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h4 className="text-sm font-semibold text-slate-800">Số trang theo ngày</h4>
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
            {STAT_KINDS.map(k => <span key={k} className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span>)}
          </div>
        </div>
        {loading && !data ? <div className="h-[200px] flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-300" /></div>
          : cur.total ? <DayChart agg={cur} />
          : <div className="h-[200px] flex flex-col items-center justify-center text-center text-xs text-slate-400 gap-1"><BarChart3 className="w-6 h-6" />Chưa có trang nào được dịch trong khoảng này.<span>Thống kê bắt đầu ghi từ khi cập nhật bản v12.15.</span></div>}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {/* Theo loại dịch */}
        <section className="xl:col-span-3 bg-white border border-slate-200 rounded-2xl p-4 overflow-x-auto">
          <h4 className="text-sm font-semibold text-slate-800 mb-3">Theo loại dịch</h4>
          <table className="w-full text-xs">
            <thead className="text-[11px] text-slate-500">
              <tr><th className="text-left font-medium pb-2">Loại</th><th className="text-right font-medium pb-2">Trang</th><th className="pb-2 w-[28%]"></th><th className="text-right font-medium pb-2">Lỗi</th><th className="text-right font-medium pb-2 whitespace-nowrap pl-2">Dịch lại</th><th className="text-right font-medium pb-2 whitespace-nowrap pl-2">TB/trang</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STAT_KINDS.map(k => {
                const c = cur.kinds[k]; const share = pct(c.ok, cur.total); const fr = pct(c.fail, c.ok + c.fail);
                return (
                  <tr key={k}>
                    <td className="py-2.5 text-slate-700 whitespace-nowrap"><span className="inline-flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span></td>
                    <td className="py-2.5 text-right tabular-nums font-medium text-slate-900">{fmt(c.ok)}</td>
                    <td className="py-2.5 pl-3"><div className="h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full" style={{ width: `${share}%`, background: KIND_COLOR[k] }} /></div></td>
                    <td className={`py-2.5 text-right tabular-nums ${fr >= 5 ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>{c.ok + c.fail ? fmtPct(fr) : '—'}</td>
                    <td className="py-2.5 text-right tabular-nums text-slate-500">{c.ok ? fmtPct(pct(c.redo, c.ok)) : '—'}</td>
                    <td className="py-2.5 text-right tabular-nums text-slate-500 whitespace-nowrap">{fmtSec(secs(c.ms, c.ok))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] font-medium text-slate-500 mb-2">Lý do lỗi</p>
              {Object.keys(cur.err).length ? Object.entries(cur.err).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between text-xs py-1"><span className="text-slate-600">{ERR_LABEL[k] || k}</span><span className="tabular-nums text-slate-900">{fmt(v)}</span></div>
              )) : <p className="text-xs text-slate-400">Không có lỗi.</p>}
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 mb-2">Thiết bị (số trang)</p>
              {devTotal ? (['pc', 'tablet', 'phone'] as const).map(k => (
                <div key={k} className="py-1">
                  <div className="flex items-center justify-between text-xs"><span className="text-slate-600">{DEV_LABEL[k]}</span><span className="tabular-nums text-slate-900">{fmtPct(pct(cur.dev[k] || 0, devTotal))}</span></div>
                  <div className="mt-1 h-1 rounded-full bg-slate-100"><div className="h-1 rounded-full bg-slate-400" style={{ width: `${pct(cur.dev[k] || 0, devTotal)}%` }} /></div>
                </div>
              )) : <p className="text-xs text-slate-400">Chưa có dữ liệu.</p>}
            </div>
          </div>
          <p className="mt-3 text-[10px] text-slate-400">Lý do lỗi và thiết bị tính theo cả tháng của các tháng đã chọn.</p>
        </section>

        {/* Gợi ý cải thiện */}
        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl p-4">
          <h4 className="text-sm font-semibold text-slate-800 mb-3 inline-flex items-center gap-2"><Lightbulb className="w-4 h-4 text-amber-500" />Gợi ý cải thiện</h4>
          {tips.length ? (
            <ul className="space-y-2.5">
              {tips.map((t, i) => (
                <li key={i} className="flex gap-2.5 text-xs leading-relaxed text-slate-600">
                  <i className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${t.tone === 'warn' ? 'bg-rose-500' : t.tone === 'good' ? 'bg-emerald-500' : 'bg-sky-500'}`} />
                  <span>{t.text}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-slate-400">Chưa đủ dữ liệu để gợi ý. Gợi ý xuất hiện khi có lỗi, dịch lại nhiều, người dùng Level 1 chạm hạn mức…</p>}
        </section>
      </div>

      <ErrorLog errors={errors} loading={loading} from={range.from} to={range.to} showToast={showToast} />

      {/* Theo người dùng */}
      <section className="bg-white border border-slate-200 rounded-2xl">
        <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
          <h4 className="text-sm font-semibold text-slate-800 mr-auto">Theo người dùng <span className="font-normal text-slate-400">({fmt(rows.length)})</span></h4>
          <div className="flex gap-1">
            {([['all', 'Tất cả'], ['1', 'Level 1'], ['paid', 'Level 2–4']] as const).map(([id, l]) => (
              <button key={id} type="button" onClick={() => setLevelFilter(id)}
                className={`h-7 px-2.5 rounded-full text-[11px] border ${levelFilter === id ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>{l}</button>
            ))}
          </div>
          <label className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email, tên" className="h-8 w-48 pl-8 pr-2 rounded-lg bg-slate-50 border border-slate-200 text-xs outline-none focus:ring-2 focus:ring-indigo-500" />
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/70 text-[11px] text-slate-500 border-y border-slate-100">
              <tr>
                <th className="px-4 py-2 font-medium text-left sticky left-0 z-10 bg-slate-50">Người dùng</th>
                <Th k="total">Tổng</Th>
                {STAT_KINDS.map(k => <Th key={k} k={k}><span title={KIND_LABEL[k]}>{SHORT_KIND[k]}</span></Th>)}
                <Th k="fail">Lỗi</Th>
                <Th k="activeDays">Ngày dùng</Th>
                <Th k="limitDays"><span title="Số ngày tài khoản Level 1 dùng hết hạn mức ngày">Hết hạn mức</span></Th>
                <Th k="lastDay" className="pr-4">Lần cuối</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, 300).map(u => (
                <tr key={u.uid} className="hover:bg-slate-50/60">
                  <td className="px-4 py-2.5 min-w-[200px] sticky left-0 z-10 bg-white">
                    <div className="flex items-center gap-2">
                      <span className={`shrink-0 inline-flex items-center h-5 px-1.5 rounded text-[10px] font-semibold ${u.level === 1 ? 'bg-slate-100 text-slate-600' : u.level >= 5 ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-700'}`}>L{u.level}</span>
                      <div className="min-w-0">
                        <p className="truncate text-slate-800 font-medium max-w-[220px]">{u.name || u.email}</p>
                        {u.name && <p className="truncate text-[11px] text-slate-400 max-w-[220px]">{u.email}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">{fmt(u.total)}</td>
                  {STAT_KINDS.map(k => <td key={k} className="px-3 py-2.5 text-right tabular-nums text-slate-600">{u.kinds[k] ? fmt(u.kinds[k]) : <span className="text-slate-300">0</span>}</td>)}
                  <td className={`px-3 py-2.5 text-right tabular-nums ${u.fail ? 'text-rose-600' : 'text-slate-300'}`}>{fmt(u.fail)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{u.activeDays}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{u.level === 1 ? (u.limitDays ? <span className="text-emerald-700 font-medium">{u.limitDays} ngày</span> : <span className="text-slate-300">0</span>) : <span className="text-slate-300">—</span>}</td>
                  <td className="px-3 pr-4 py-2.5 text-right tabular-nums text-slate-500 whitespace-nowrap">{u.lastDay ? shortDay(u.lastDay) : '—'}</td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-400">{loading ? 'Đang tải…' : 'Không có người dùng nào dịch trong khoảng này.'}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > 300 && <p className="px-4 py-2 text-[11px] text-slate-400">Hiển thị 300 dòng đầu; xuất CSV để xem đủ.</p>}
      </section>
    </div>
  );
};
