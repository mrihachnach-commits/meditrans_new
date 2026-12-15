/**
 * v12.11: Quản trị → SEO.
 *  - Tổng quan: kết quả kiểm tra SEO toàn site (dựng cùng trang tĩnh: /bai-viet/_seo-audit.json) — điểm từng trang,
 *    lỗi theo mức độ, trang mồ côi, liên kết gãy, từ khoá chính; mở nhanh Rich Results Test / PageSpeed cho từng URL.
 *  - Cài đặt chung (Level 5): hậu tố tiêu đề, tiêu đề + mô tả trang chủ, mã xác minh Google Search Console / Bing,
 *    trang mạng xã hội chính thức (sameAs). Lưu ở siteMeta/seo; bấm "Cập nhật lên web" để áp dụng.
 *  - Công cụ: các đường dẫn kiểm tra của Google/Bing.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCcw, ExternalLink, Save, UploadCloud, Gauge, ShieldCheck, Search, ChevronDown, ChevronRight } from 'lucide-react';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Issue = { level: 'high' | 'medium' | 'low' | 'info'; msg: string };
type PageRow = {
  url: string; path: string; type: 'home' | 'post' | 'page'; title: string; titleLen: number; description: string; descLen: number;
  h1Count: number; h2Count: number; words: number; internalIn?: number; internalOut: number; external: number; schema: string[];
  keyword: string; noindex: boolean; updated: string; issues: Issue[]; score: number; missing?: boolean;
};
type Report = { generatedAt: string; site: string; summary: { pages: number; avgScore: number; high: number; medium: number; low: number; orphans: number; posts: number }; pages: PageRow[] };
type Seo = { titleSuffix: string; homeTitle: string; homeDescription: string; google: string; bing: string; sameAs: string[]; updatedAt?: string; updatedByEmail?: string };

const LEVEL: Record<Issue['level'], { label: string; cls: string }> = {
  high: { label: 'Cao', cls: 'bg-rose-50 text-rose-700' },
  medium: { label: 'Trung bình', cls: 'bg-amber-50 text-amber-700' },
  low: { label: 'Thấp', cls: 'bg-slate-100 text-slate-600' },
  info: { label: 'Thông tin', cls: 'bg-sky-50 text-sky-700' },
};
const scoreCls = (n: number) => (n >= 90 ? 'text-emerald-700 bg-emerald-50' : n >= 75 ? 'text-amber-700 bg-amber-50' : 'text-rose-700 bg-rose-50');
const TYPE_LABEL = { home: 'Trang chủ', post: 'Bài viết', page: 'Trang' } as const;

export const SeoManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; staffLevel: number }> = ({ showToast, getIdToken, staffLevel }) => {
  const canEdit = staffLevel >= 5;
  const [tab, setTab] = useState<'audit' | 'settings' | 'tools'>('audit');
  const [report, setReport] = useState<Report | null>(null);
  const [repErr, setRepErr] = useState('');
  const [seo, setSeo] = useState<Seo | null>(null);
  const [canPublish, setCanPublish] = useState(false);
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState<'all' | 'issues' | 'post' | 'page'>('issues');
  const [open, setOpen] = useState<string | null>(null);

  const api = useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/posts', { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || `Lỗi ${r.status}`);
    return j;
  }, [getIdToken]);

  const loadReport = useCallback(async () => {
    setRepErr('');
    try {
      const r = await fetch(`/bai-viet/_seo-audit.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error('Chưa có báo cáo. Bấm "Cập nhật lên web" để dựng trang và kiểm tra.');
      setReport(await r.json());
    } catch (e: any) { setRepErr(e?.message || 'Không tải được báo cáo SEO.'); }
  }, []);
  const loadSeo = useCallback(async () => {
    try { const j = await api('GET'); setSeo({ titleSuffix: ' | MedTran', homeTitle: '', homeDescription: '', google: '', bing: '', sameAs: [], ...(j.seo || {}) }); setCanPublish(!!j.canPublish); }
    catch (e: any) { showToast(e.message, 'error'); }
  }, [api, showToast]);
  useEffect(() => { loadReport(); loadSeo(); }, [loadReport, loadSeo]);

  const save = async () => {
    if (!seo) return;
    setBusy('save');
    try { const j = await api('POST', { action: 'saveSeo', seo }); setSeo({ ...seo, ...j.seo }); showToast('Đã lưu cài đặt SEO. Bấm "Cập nhật lên web" để áp dụng.', 'success'); }
    catch (e: any) { showToast(e.message, 'error'); } finally { setBusy(''); }
  };
  const publish = async () => {
    setBusy('publish');
    try {
      const r: any = await api('POST', { action: 'publish' });
      showToast(r?.instant ? 'Đã dựng lại trang web và chạy kiểm tra SEO.' : 'Đã gửi lệnh cập nhật. Báo cáo SEO mới có sau khoảng 1–2 phút.', 'success');
      if (r?.instant) loadReport();
    } catch (e: any) { showToast(e.message, 'error'); } finally { setBusy(''); }
  };

  const rows = useMemo(() => {
    const list = report?.pages || [];
    return list.filter(p => filter === 'all' ? true : filter === 'issues' ? p.issues.some(i => i.level !== 'info') : p.type === filter);
  }, [report, filter]);

  const input = 'w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-50';
  const tabBtn = (id: typeof tab, label: string) => (
    <button type="button" onClick={() => setTab(id)} className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === id ? 'border-indigo-600 text-indigo-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{label}</button>
  );

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Search className="w-4 h-4 text-indigo-600" />SEO</h3>
          <p className="text-xs text-slate-500">Kiểm tra tự động mỗi lần dựng trang web: tiêu đề, mô tả, H1, canonical, ảnh, liên kết nội bộ, dữ liệu có cấu trúc, từ khoá chính, chuẩn nội dung y khoa.</p>
        </div>
        {canPublish && canEdit && (
          <button type="button" onClick={publish} disabled={!!busy} className="ml-auto h-9 px-3 rounded-lg bg-indigo-600 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50">
            {busy === 'publish' ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}Cập nhật lên web
          </button>
        )}
      </div>

      <div className="flex gap-1 border-b border-slate-200">{tabBtn('audit', 'Tổng quan')}{tabBtn('settings', 'Cài đặt chung')}{tabBtn('tools', 'Công cụ')}</div>

      {tab === 'audit' && (
        repErr ? <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3">{repErr}</p>
        : !report ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải báo cáo…</div>
        : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {[
                ['Điểm trung bình', `${report.summary.avgScore}/100`],
                ['Trang kiểm tra', String(report.summary.pages)],
                ['Lỗi mức cao', String(report.summary.high)],
                ['Mức trung bình', String(report.summary.medium)],
                ['Mức thấp', String(report.summary.low)],
                ['Trang mồ côi', String(report.summary.orphans)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-[11px] text-slate-500">{k}</div>
                  <div className="text-lg font-semibold text-slate-900 tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {([['issues', 'Cần xử lý'], ['all', 'Tất cả'], ['post', 'Bài viết'], ['page', 'Trang']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setFilter(k)} className={`h-8 px-3 rounded-full border ${filter === k ? 'border-indigo-300 bg-indigo-50 text-indigo-700 font-medium' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{l}</button>
              ))}
              <span className="ml-auto text-slate-400">Kiểm tra lúc {new Date(report.generatedAt).toLocaleString('vi-VN')}</span>
              <button type="button" onClick={loadReport} className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800"><RefreshCcw className="w-3.5 h-3.5" />Tải lại</button>
            </div>
            {rows.length === 0 ? <p className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-3">Không có vấn đề cần xử lý.</p> : (
              <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                {rows.map(p => {
                  const isOpen = open === p.url;
                  const shown = p.issues.filter(i => i.level !== 'info');
                  return (
                    <li key={p.url} className="px-3 py-2.5">
                      <button type="button" onClick={() => setOpen(isOpen ? null : p.url)} className="w-full flex items-center gap-3 text-left">
                        <span className={`w-11 shrink-0 text-center text-xs font-semibold rounded-md py-1 tabular-nums ${scoreCls(p.score)}`}>{p.score}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm text-slate-900 truncate">{p.title || p.path}</span>
                          <span className="block text-[11px] text-slate-500 truncate">{TYPE_LABEL[p.type] || ''} · {p.path}{p.keyword ? ` · từ khoá: ${p.keyword}` : ''}{p.noindex ? ' · ẩn khỏi Google' : ''}</span>
                        </span>
                        <span className="hidden sm:flex gap-1 shrink-0">
                          {(['high', 'medium', 'low'] as const).map(lv => { const n = p.issues.filter(i => i.level === lv).length; return n ? <span key={lv} className={`text-[11px] px-1.5 py-0.5 rounded ${LEVEL[lv].cls}`}>{n} {LEVEL[lv].label.toLowerCase()}</span> : null; })}
                        </span>
                        {isOpen ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                      </button>
                      {isOpen && (
                        <div className="mt-2 ml-14 space-y-2">
                          {shown.length ? (
                            <ul className="space-y-1">
                              {p.issues.map((i, k) => <li key={k} className="text-xs text-slate-700 flex gap-2"><span className={`shrink-0 px-1.5 rounded ${LEVEL[i.level].cls}`}>{LEVEL[i.level].label}</span>{i.msg}</li>)}
                            </ul>
                          ) : <p className="text-xs text-emerald-700">Không có vấn đề.</p>}
                          <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                            <span>Title {p.titleLen} ký tự</span><span>Mô tả {p.descLen} ký tự</span><span>H1: {p.h1Count}</span><span>H2: {p.h2Count}</span>
                            <span>{p.words} từ</span><span>Link đến: {p.internalIn ?? 0}</span><span>Link đi: {p.internalOut}</span><span>Schema: {p.schema.join(', ') || '—'}</span>
                          </div>
                          <div className="flex flex-wrap gap-2 text-xs">
                            <a className="inline-flex items-center gap-1 text-indigo-700 hover:underline" href={p.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" />Mở trang</a>
                            <a className="inline-flex items-center gap-1 text-indigo-700 hover:underline" href={`https://search.google.com/test/rich-results?url=${encodeURIComponent(p.url)}`} target="_blank" rel="noopener noreferrer"><ShieldCheck className="w-3.5 h-3.5" />Rich Results Test</a>
                            <a className="inline-flex items-center gap-1 text-indigo-700 hover:underline" href={`https://pagespeed.web.dev/analysis?url=${encodeURIComponent(p.url)}`} target="_blank" rel="noopener noreferrer"><Gauge className="w-3.5 h-3.5" />PageSpeed</a>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-[11px] text-slate-400">Sửa bài: Trang web → Bài viết (có ô Từ khoá chính, Tiêu đề trên Google và bảng Kiểm tra SEO ngay khi soạn). Báo cáo cập nhật sau mỗi lần "Cập nhật lên web".</p>
          </div>
        )
      )}

      {tab === 'settings' && (
        !seo ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div> : (
          <div className="space-y-4 max-w-2xl">
            {!canEdit && <p className="text-sm text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Chỉ Quản trị viên (Level 5) mới sửa được cài đặt SEO.</p>}
            <label className="block"><span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Tiêu đề trang chủ (để trống: giữ như hiện tại) <span className="text-slate-400">{seo.homeTitle.length}/60</span></span>
              <input className={input} value={seo.homeTitle} maxLength={90} disabled={!canEdit} onChange={e => setSeo({ ...seo, homeTitle: e.target.value })} placeholder="MedTran — Dịch tài liệu y khoa PDF Anh–Việt bằng AI" /></label>
            <label className="block"><span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Mô tả trang chủ (để trống: giữ như hiện tại) <span className="text-slate-400">{seo.homeDescription.length}/155</span></span>
              <textarea className={`${input} h-auto py-2`} rows={2} value={seo.homeDescription} maxLength={200} disabled={!canEdit} onChange={e => setSeo({ ...seo, homeDescription: e.target.value })} /></label>
            <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Hậu tố tiêu đề các trang con</span>
              <input className={input} value={seo.titleSuffix} maxLength={30} disabled={!canEdit} onChange={e => setSeo({ ...seo, titleSuffix: e.target.value })} placeholder=" | MedTran" />
              <span className="block mt-1 text-[11px] text-slate-500">Tự bỏ khi tiêu đề đã dài quá 60 ký tự hoặc đã có tên thương hiệu.</span></label>
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Mã xác minh Google Search Console</span>
                <input className={`${input} font-mono`} value={seo.google} disabled={!canEdit} onChange={e => setSeo({ ...seo, google: e.target.value.trim() })} placeholder="phần content của thẻ meta" /></label>
              <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Mã xác minh Bing Webmaster</span>
                <input className={`${input} font-mono`} value={seo.bing} disabled={!canEdit} onChange={e => setSeo({ ...seo, bing: e.target.value.trim() })} placeholder="msvalidate.01" /></label>
            </div>
            <label className="block"><span className="block text-xs font-medium text-slate-600 mb-1">Trang chính thức của MedTran (mỗi dòng một đường dẫn https)</span>
              <textarea className={`${input} h-auto py-2 font-mono text-xs`} rows={3} disabled={!canEdit} value={seo.sameAs.join('\n')} onChange={e => setSeo({ ...seo, sameAs: e.target.value.split(/\s+/).filter(Boolean) })} placeholder={'https://www.facebook.com/…\nhttps://www.youtube.com/@…'} />
              <span className="block mt-1 text-[11px] text-slate-500">Đưa vào dữ liệu có cấu trúc Organization (sameAs) để Google nhận ra thương hiệu. Chỉ điền trang thật của MedTran.</span></label>
            {canEdit && (
              <div className="flex items-center gap-3">
                <button type="button" onClick={save} disabled={!!busy} className="h-10 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50">{busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu cài đặt</button>
                {seo.updatedAt && <span className="text-[11px] text-slate-400">Cập nhật {new Date(seo.updatedAt).toLocaleString('vi-VN')}{seo.updatedByEmail ? ` · ${seo.updatedByEmail}` : ''}</span>}
              </div>
            )}
          </div>
        )
      )}

      {tab === 'tools' && (
        <div className="grid sm:grid-cols-2 gap-3 max-w-3xl">
          {[
            ['Google Search Console', 'Hiệu suất tìm kiếm, lập chỉ mục, Core Web Vitals. Gửi sitemap: https://www.medtran.top/sitemap.xml', 'https://search.google.com/search-console'],
            ['Bing Webmaster Tools', 'Lập chỉ mục trên Bing và Copilot.', 'https://www.bing.com/webmasters'],
            ['Rich Results Test', 'Kiểm tra dữ liệu có cấu trúc của một trang.', 'https://search.google.com/test/rich-results?url=https%3A%2F%2Fwww.medtran.top%2F'],
            ['PageSpeed Insights', 'Tốc độ và Core Web Vitals của trang chủ.', 'https://pagespeed.web.dev/analysis?url=https%3A%2F%2Fwww.medtran.top%2F'],
            ['Sitemap XML', 'Danh sách URL gửi cho công cụ tìm kiếm (bài ẩn khỏi Google không có ở đây).', 'https://www.medtran.top/sitemap.xml'],
            ['Schema Markup Validator', 'Kiểm tra cú pháp schema.org.', 'https://validator.schema.org/#url=https%3A%2F%2Fwww.medtran.top%2F'],
          ].map(([t, d, u]) => (
            <a key={t} href={u} target="_blank" rel="noopener noreferrer" className="rounded-xl border border-slate-200 bg-white p-3 hover:border-indigo-300 transition-colors">
              <span className="flex items-center gap-1.5 text-sm font-medium text-slate-900">{t}<ExternalLink className="w-3.5 h-3.5 text-slate-400" /></span>
              <span className="block mt-1 text-xs text-slate-500">{d}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
};

export default SeoManager;
