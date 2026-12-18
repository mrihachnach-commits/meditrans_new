/**
 * v12.18: Quản trị → Báo lỗi trang.
 * Danh sách trang người dùng báo lỗi (ảnh gốc + bản dịch), đổi trạng thái, xoá, và xuất ZIP để gửi cho người sửa lỗi (Claude).
 */
import React from 'react';
import { Flag, Loader2, RefreshCw, Download, Trash2, Check, Eye, X } from 'lucide-react';
import { zipSync, strToU8 } from 'fflate';
import { auth } from '../../firebase';
import { readApiJson } from '../../lib/apiError';
import { staffCan } from '../../services/staffAccess';

interface Report {
  id: string; uid: string; email: string; name: string; page: number; totalPages: number; mode: string;
  issues: string[]; note: string; docName: string; engine: string; level: number; origText: string; transText: string;
  hasOrig: boolean; hasTrans: boolean; ver: string; dev: string; ua: string; status: 'new' | 'seen' | 'fixed'; createdAt: number | null;
}
interface Props { showToast: (m: string, t: 'success' | 'error' | 'info') => void }

const ISSUE_LABEL: Record<string, string> = {
  meaning: 'Dịch sai nghĩa', missing: 'Thiếu / sót chữ', layout: 'Vỡ bố cục, chữ đè nhau', term: 'Sai thuật ngữ y khoa', table: 'Bảng / hình bị lỗi', other: 'Lỗi khác',
};
const MODE_LABEL: Record<string, string> = { translation: 'Dịch thường', layout: 'Giữ định dạng', summary: 'Tóm tắt' };
const STATUS: Record<Report['status'], [string, string]> = {
  new: ['Mới', 'bg-rose-50 text-rose-700'], seen: ['Đã xem', 'bg-slate-100 text-slate-600'], fixed: ['Đã sửa', 'bg-emerald-50 text-emerald-700'],
};
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'tai-lieu';
const b64ToU8 = (dataUrl: string) => { const b = atob(dataUrl.split(',')[1] || ''); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const fmtTime = (t: number | null) => (t ? new Date(t).toLocaleString('vi-VN') : '');

function reportMd(r: Report, idx: number) {
  return [
    `# Báo lỗi ${idx}: trang ${r.page}/${r.totalPages || '?'} — ${MODE_LABEL[r.mode] || r.mode}`,
    '',
    `- Tài liệu: ${r.docName || '(không tên)'}`,
    `- Chế độ dịch: ${MODE_LABEL[r.mode] || r.mode}${r.engine ? ` (engine: ${r.engine})` : ''}`,
    `- Lỗi người dùng chọn: ${r.issues.map(i => ISSUE_LABEL[i] || i).join(', ') || '(không chọn)'}`,
    `- Mô tả của người dùng: ${r.note || '(không có)'}`,
    `- Level: ${r.level || '?'} · Thiết bị: ${r.dev} · Phiên bản: ${r.ver || '?'}`,
    `- Trình duyệt: ${r.ua}`,
    `- Thời gian: ${fmtTime(r.createdAt)}`,
    `- Ảnh: ${r.hasOrig ? 'goc.jpg (trang gốc)' : '(không có ảnh gốc)'} · ${r.hasTrans ? 'ban-dich.jpg (bản dịch như người dùng thấy)' : '(không có ảnh bản dịch)'}`,
    '',
    '## Chữ trích từ trang gốc (PDF)',
    '```',
    r.origText || '(trống — có thể là trang scan)',
    '```',
    '',
    '## Bản dịch (văn bản)',
    '```',
    r.transText || '(chế độ Giữ định dạng: xem ảnh ban-dich.jpg)',
    '```',
    '',
  ].join('\n');
}

export const PageReportsManager: React.FC<Props> = ({ showToast }) => {
  const [list, setList] = React.useState<Report[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [sel, setSel] = React.useState<Set<string>>(new Set());
  const [filter, setFilter] = React.useState<'open' | 'all' | 'fixed'>('open');
  const [busy, setBusy] = React.useState('');
  const [view, setView] = React.useState<{ r: Report; orig?: string; trans?: string } | null>(null);
  const thumbs = React.useRef<Record<string, string>>({});
  const [, force] = React.useReducer(x => x + 1, 0);

  const api = React.useCallback(async (path: string, init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Phiên đăng nhập đã hết.');
    const r = await fetch(`/api/admin/page-reports${path}`, { ...init, headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    return readApiJson(r);
  }, []);
  const img = React.useCallback(async (key: string) => {
    if (thumbs.current[key] !== undefined) return thumbs.current[key];
    const j = await api(`?img=${encodeURIComponent(key)}`);
    thumbs.current[key] = j.data || '';
    return thumbs.current[key];
  }, [api]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try { const j = await api(''); setList(j.reports || []); }
    catch (e: any) { showToast(e?.message || 'Không tải được báo lỗi.', 'error'); }
    finally { setLoading(false); }
  }, [api, showToast]);
  React.useEffect(() => { void load(); }, [load]);

  const shown = list.filter(r => filter === 'all' ? true : filter === 'fixed' ? r.status === 'fixed' : r.status !== 'fixed');
  // tải ảnh nhỏ cho các dòng đang hiện (lần lượt, tối đa 30)
  React.useEffect(() => {
    let alive = true;
    (async () => {
      for (const r of shown.slice(0, 30)) {
        if (!alive) return;
        const k = r.hasTrans ? `${r.id}_trans` : `${r.id}_orig`;
        if (thumbs.current[k] === undefined) { try { await img(k); force(); } catch { thumbs.current[k] = ''; } }
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, filter]);

  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = shown.length > 0 && shown.every(r => sel.has(r.id));
  const chosen = shown.filter(r => sel.has(r.id));

  const setStatus = async (ids: string[], status: Report['status']) => {
    setBusy('status');
    try { await api('', { method: 'POST', body: JSON.stringify({ op: 'status', ids, status }) }); setList(l => l.map(r => ids.includes(r.id) ? { ...r, status } : r)); }
    catch (e: any) { showToast(e?.message || 'Không cập nhật được.', 'error'); } finally { setBusy(''); }
  };
  const remove = async (ids: string[]) => {
    if (!window.confirm(`Xoá vĩnh viễn ${ids.length} báo lỗi (kèm ảnh)?`)) return;
    setBusy('delete');
    try { await api('', { method: 'POST', body: JSON.stringify({ op: 'delete', ids }) }); setList(l => l.filter(r => !ids.includes(r.id))); setSel(new Set()); showToast('Đã xoá.', 'success'); }
    catch (e: any) { showToast(e?.message || 'Không xoá được.', 'error'); } finally { setBusy(''); }
  };

  const exportZip = async () => {
    const rs = chosen.length ? chosen : shown;
    if (!rs.length) return;
    setBusy('zip');
    try {
      const files: Record<string, Uint8Array> = {};
      const index: string[] = [
        '# Báo lỗi trang MedTran',
        '',
        `Xuất lúc ${new Date().toLocaleString('vi-VN')} · ${rs.length} báo lỗi.`,
        '',
        'Mỗi thư mục là 1 trang người dùng báo lỗi: `goc.jpg` (trang PDF gốc), `ban-dich.jpg` (bản dịch đúng như người dùng thấy),',
        '`thong-tin.md` (loại lỗi, mô tả của người dùng, chế độ dịch, thiết bị, phiên bản, chữ trích từ trang gốc và bản dịch dạng văn bản).',
        'Hãy so sánh ảnh gốc với bản dịch, tìm nguyên nhân trong mã MedTran và đề xuất cách sửa.',
        '',
        '| # | Thư mục | Trang | Chế độ | Lỗi | Mô tả |',
        '|---|---|---|---|---|---|',
      ];
      for (let i = 0; i < rs.length; i++) {
        const r = rs[i];
        const dir = `${String(i + 1).padStart(2, '0')}-${slug(r.docName)}-trang-${r.page}-${slug(MODE_LABEL[r.mode] || r.mode)}`;
        if (r.hasOrig) { const d = await img(`${r.id}_orig`); if (d) files[`${dir}/goc.jpg`] = b64ToU8(d); }
        if (r.hasTrans) { const d = await img(`${r.id}_trans`); if (d) files[`${dir}/ban-dich.jpg`] = b64ToU8(d); }
        files[`${dir}/thong-tin.md`] = strToU8(reportMd(r, i + 1));
        index.push(`| ${i + 1} | ${dir} | ${r.page} | ${MODE_LABEL[r.mode] || r.mode} | ${r.issues.map(x => ISSUE_LABEL[x] || x).join(', ')} | ${(r.note || '').replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 120)} |`);
      }
      files['README.md'] = strToU8(index.join('\n') + '\n');
      const zip = zipSync(files, { level: 0 });
      const blob = new Blob([zip], { type: 'application/zip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bao-loi-trang-medtran-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      showToast(`Đã xuất ${rs.length} báo lỗi. Gửi tệp ZIP này cho Claude để sửa.`, 'success');
      const toSeen = rs.filter(r => r.status === 'new').map(r => r.id);
      if (toSeen.length) void setStatus(toSeen, 'seen');
    } catch (e: any) { showToast(e?.message || 'Không xuất được ZIP.', 'error'); } finally { setBusy(''); }
  };

  const openView = async (r: Report) => {
    setView({ r });
    const [o, t] = await Promise.all([r.hasOrig ? img(`${r.id}_orig`) : '', r.hasTrans ? img(`${r.id}_trans`) : '']);
    setView({ r, orig: o, trans: t });
    if (r.status === 'new') void setStatus([r.id], 'seen');
  };

  const counts = { open: list.filter(r => r.status !== 'fixed').length, fixed: list.filter(r => r.status === 'fixed').length, all: list.length };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2 mr-auto"><Flag className="w-4 h-4 text-rose-500" />Báo lỗi trang</h3>
        <button type="button" onClick={() => void load()} disabled={loading} aria-label="Tải lại" className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        </button>
        <button type="button" onClick={exportZip} disabled={!shown.length || busy === 'zip'} className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-40">
          {busy === 'zip' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          Xuất ZIP {chosen.length ? `(${chosen.length} đã chọn)` : `(${shown.length})`}
        </button>
      </div>
      <p className="-mt-2 text-[11px] text-slate-400">Người dùng bấm "Báo lỗi trang" ở cuối bản dịch → ảnh trang gốc + bản dịch gửi về đây và Telegram. Xuất ZIP rồi gửi cho Claude để sửa lỗi.</p>

      <div className="flex flex-wrap items-center gap-2">
        {([['open', 'Chưa sửa'], ['fixed', 'Đã sửa'], ['all', 'Tất cả']] as const).map(([id, l]) => (
          <button key={id} type="button" onClick={() => { setFilter(id); setSel(new Set()); }}
            className={`h-7 px-3 rounded-full text-xs border ${filter === id ? 'bg-slate-900 border-slate-900 text-white' : 'bg-white border-slate-200 text-slate-600'}`}>{l} ({counts[id]})</button>
        ))}
        {chosen.length > 0 && (
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" onClick={() => setStatus(chosen.map(r => r.id), 'fixed')} disabled={!!busy} className="h-7 px-2.5 rounded-lg text-xs border border-emerald-200 text-emerald-700 bg-emerald-50 inline-flex items-center gap-1"><Check className="w-3 h-3" />Đánh dấu đã sửa</button>
            {staffCan('delete') && <button type="button" onClick={() => remove(chosen.map(r => r.id))} disabled={!!busy} className="h-7 px-2.5 rounded-lg text-xs border border-rose-200 text-rose-700 bg-rose-50 inline-flex items-center gap-1"><Trash2 className="w-3 h-3" />Xoá</button>}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {loading && !list.length ? <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-300" /></div>
          : !shown.length ? <p className="py-10 text-center text-xs text-slate-400">Chưa có báo lỗi nào.</p>
          : (
          <ul className="divide-y divide-slate-100">
            <li className="px-4 py-2 bg-slate-50/70 flex items-center gap-3 text-[11px] text-slate-500">
              <input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(shown.map(r => r.id)))} className="w-4 h-4 accent-indigo-600" aria-label="Chọn tất cả" />
              Chọn tất cả
            </li>
            {shown.map(r => {
              const th = thumbs.current[r.hasTrans ? `${r.id}_trans` : `${r.id}_orig`];
              return (
                <li key={r.id} className="px-4 py-3 flex items-start gap-3">
                  <input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} className="mt-1 w-4 h-4 accent-indigo-600 shrink-0" aria-label={`Chọn báo lỗi trang ${r.page}`} />
                  <button type="button" onClick={() => openView(r)} className="w-14 h-[74px] rounded-md border border-slate-200 bg-slate-50 overflow-hidden shrink-0" aria-label="Xem ảnh">
                    {th ? <img src={th} alt="" className="w-full h-full object-cover object-top" /> : <Loader2 className="w-4 h-4 m-auto mt-7 animate-spin text-slate-300" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className={`px-1.5 h-5 inline-flex items-center rounded ${STATUS[r.status]?.[1] || ''}`}>{STATUS[r.status]?.[0] || r.status}</span>
                      <span className="px-1.5 h-5 inline-flex items-center rounded bg-slate-100 text-slate-700">{MODE_LABEL[r.mode] || r.mode}</span>
                      <span className="text-slate-500">Trang {r.page}{r.totalPages ? `/${r.totalPages}` : ''}</span>
                      <span className="text-slate-400">{fmtTime(r.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-sm text-slate-800 truncate">{r.docName || '(không tên)'}</p>
                    <p className="text-xs text-rose-700">{r.issues.map(i => ISSUE_LABEL[i] || i).join(' · ')}</p>
                    {r.note && <p className="text-xs text-slate-600 line-clamp-2">“{r.note}”</p>}
                    <p className="text-[11px] text-slate-400 truncate">{r.name || r.email} · L{r.level || '?'} · {r.dev}</p>
                  </div>
                  <button type="button" onClick={() => openView(r)} className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 shrink-0" aria-label="Xem"><Eye className="w-3.5 h-3.5" /></button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {view && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center p-3" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/60" onClick={() => setView(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
              <p className="text-sm font-semibold text-slate-900 truncate flex-1">Trang {view.r.page} · {MODE_LABEL[view.r.mode]} · {view.r.docName}</p>
              <button type="button" onClick={() => { void setStatus([view.r.id], 'fixed'); setView(null); }} className="h-8 px-3 rounded-lg text-xs border border-emerald-200 text-emerald-700 bg-emerald-50 inline-flex items-center gap-1"><Check className="w-3 h-3" />Đã sửa</button>
              <button type="button" onClick={() => setView(null)} aria-label="Đóng" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 overflow-auto grid grid-cols-1 md:grid-cols-2 gap-3">
              {(['orig', 'trans'] as const).map(k => (
                <figure key={k} className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                  <figcaption className="text-xs text-slate-500 px-3 py-1.5 border-b border-slate-200 bg-white">{k === 'orig' ? 'Trang gốc' : 'Bản dịch'}</figcaption>
                  {view[k] === undefined ? <div className="py-20 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-300" /></div>
                    : view[k] ? <img src={view[k]} alt={k === 'orig' ? 'Trang gốc' : 'Bản dịch'} className="w-full bg-white" />
                    : <p className="py-20 text-center text-xs text-slate-400">Không có ảnh</p>}
                </figure>
              ))}
              <div className="md:col-span-2 text-xs text-slate-600 space-y-1">
                <p><b>Lỗi:</b> {view.r.issues.map(i => ISSUE_LABEL[i] || i).join(', ') || '—'}</p>
                {view.r.note && <p><b>Mô tả:</b> {view.r.note}</p>}
                <p className="text-slate-400">{view.r.name || view.r.email} · L{view.r.level} · {view.r.dev} · v{view.r.ver} · {fmtTime(view.r.createdAt)}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
