import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Loader2, Save, Trash2, RotateCcw, UploadCloud, RefreshCcw, ExternalLink, FileText, Database } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';
import { BodyEditor, countWords } from './BodyEditor';
import { SeoChecklist, seoTitleOf } from './SeoChecklist';

/**
 * Trang quản lý bài viết (/bai-viet/). Bài lưu ở Firestore qua /api/admin/posts; trang công khai là HTML tĩnh
 * dựng lại khi bấm "Cập nhật lên web" (Vercel Deploy Hook). Bài có sẵn trong mã nguồn (content/bai-viet/*.md)
 * được nạp từ /bai-viet/_nguon.json để sửa; lưu lại sẽ tạo bản trong Firestore ghi đè bài gốc.
 */
interface PostRow {
  slug: string;
  title: string;
  description: string;
  date: string;
  updated?: string;
  draft: boolean;
  deleted: boolean;
  body: string;
  source: 'db' | 'file';
  updatedAt?: string | null;
  updatedByEmail?: string;
  author?: string;
  reviewer?: string;
  seoTitle?: string;
  keyword?: string;
  noindex?: boolean;
}

export interface AuthorRow { id: string; name: string; jobTitle?: string; bio?: string; type?: 'Person' | 'Organization'; url?: string }

/** Tác giả: danh sách gốc trong mã nguồn + danh sách sửa trong Trang quản trị (ghi đè theo id) */
export async function loadAuthors(dbList: AuthorRow[] | undefined): Promise<AuthorRow[]> {
  const base: AuthorRow[] = await fetch('/bai-viet/_tac-gia.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : [])).catch(() => []);
  const map = new Map<string, AuthorRow>();
  for (const a of base || []) map.set(a.id, a);
  for (const a of dbList || []) map.set(a.id, a);
  return [...map.values()];
}

interface Props {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string>;
  staffLevel: number;
}

const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const slugify = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '');

const EMPTY: PostRow = { slug: '', title: '', description: '', date: vnToday(), draft: true, deleted: false, body: '', source: 'db', author: 'medtran', reviewer: '' };

const TEMPLATE = `Đoạn mở đầu: nói ngắn gọn bài này giúp người đọc việc gì.

## Tiêu đề mục 1

Nội dung. **Chữ đậm**, [liên kết](/app/), danh sách:

- Ý thứ nhất
- Ý thứ hai

## Tiêu đề mục 2

| Tiếng Anh | Tiếng Việt |
| --- | --- |
| Thyroid nodule | Nhân giáp |

> Ghi chú quan trọng đặt trong khối trích dẫn.
`;

export const PostsManager: React.FC<Props> = ({ showToast, getIdToken, staffLevel }) => {
  const [rows, setRows] = useState<PostRow[]>([]);
  const [state, setState] = useState<{ lastChangeAt: string | null; lastPublishAt: string | null }>({ lastChangeAt: null, lastPublishAt: null });
  const [canPublish, setCanPublish] = useState(false);
  const [store, setStore] = useState<'mysql' | 'firestore' | ''>('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'' | 'save' | 'publish' | 'delete' | 'migrate'>('');
  const [edit, setEdit] = useState<PostRow | null>(null);
  const [originalSlug, setOriginalSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [authors, setAuthors] = useState<AuthorRow[]>([]);
  const isFull = staffLevel >= 5;

  const api = useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/posts', {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || `Lỗi ${r.status}`);
    return j;
  }, [getIdToken]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dbRes, files] = await Promise.all([
        api('GET'),
        fetch('/bai-viet/_nguon.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : [])).catch(() => []),
      ]);
      const map = new Map<string, PostRow>();
      for (const f of (Array.isArray(files) ? files : [])) map.set(f.slug, { ...f, draft: false, deleted: false, source: 'file' });
      for (const d of dbRes.posts || []) {
        const base = map.get(d.slug);
        // Bản ghi chỉ có cờ ẩn (bài gốc trong mã nguồn bị ẩn) → giữ nội dung gốc để còn khôi phục
        map.set(d.slug, d.title ? { ...d, source: 'db' } : { ...(base || EMPTY), slug: d.slug, deleted: d.deleted, source: base ? 'file' : 'db' });
      }
      setRows([...map.values()].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
      setState(dbRes.state || { lastChangeAt: null, lastPublishAt: null });
      setCanPublish(Boolean(dbRes.canPublish));
      setStore(dbRes.store === 'mysql' ? 'mysql' : 'firestore');
      setAuthors(await loadAuthors(dbRes.authors));
    } catch (e: any) {
      showToast(e?.message || 'Không tải được danh sách bài viết.', 'error');
    } finally {
      setLoading(false);
    }
  }, [api, showToast]);

  useEffect(() => { load(); }, [load]);

  const pending = Boolean(state.lastChangeAt && (!state.lastPublishAt || state.lastChangeAt > state.lastPublishAt));

  const open = (p: PostRow | null) => {
    if (!p) { setEdit({ ...EMPTY, date: vnToday(), body: TEMPLATE }); setOriginalSlug(''); setSlugTouched(false); return; }
    setEdit({ ...p }); setOriginalSlug(p.slug); setSlugTouched(true);
  };

  const set = (patch: Partial<PostRow>) => setEdit(e => {
    if (!e) return e;
    const next = { ...e, ...patch };
    if ('title' in patch && !slugTouched) next.slug = slugify(patch.title || '');
    return next;
  });

  const save = async () => {
    if (!edit) return;
    setBusy('save');
    try {
      const j = await api('POST', { action: 'save', originalSlug: originalSlug || undefined, post: edit });
      showToast(edit.draft ? 'Đã lưu bản nháp.' : 'Đã lưu. Bấm "Cập nhật lên web" để đăng.', 'success');
      setOriginalSlug(j.slug);
      await load();
    } catch (e: any) {
      showToast(e?.message || 'Không lưu được bài.', 'error');
    } finally { setBusy(''); }
  };

  const toggleDelete = async (p: PostRow, del: boolean) => {
    if (del && !await askConfirm(`Ẩn bài "${p.title}" khỏi trang web? Có thể khôi phục lại sau.`)) return;
    setBusy('delete');
    try {
      await api('POST', { action: del ? 'delete' : 'restore', slug: p.slug });
      showToast(del ? 'Đã ẩn bài. Bấm "Cập nhật lên web" để gỡ khỏi trang.' : 'Đã khôi phục bài.', 'success');
      if (del) setEdit(null);
      await load();
    } catch (e: any) {
      showToast(e?.message || 'Thao tác thất bại.', 'error');
    } finally { setBusy(''); }
  };

  const publish = async () => {
    setBusy('publish');
    try {
      const r: any = await api('POST', { action: 'publish' });
      showToast(r?.instant ? 'Đã cập nhật trang web: bài viết mới đã lên ngay.' : 'Đã gửi lệnh cập nhật. Trang web có bài mới sau khoảng 1–2 phút.', 'success');
      await load();
    } catch (e: any) {
      showToast(e?.message || 'Không cập nhật được.', 'error');
    } finally { setBusy(''); }
  };

  const migrate = async () => {
    setBusy('migrate');
    try {
      const r = await api('POST', { action: 'migrateSite' });
      const a = r.added || {};
      showToast(`Đã chép sang MySQL: ${a.docs || 0} bài/trang, ${a.comments || 0} bình luận, ${a.messages || 0} tin liên hệ (bỏ qua mục đã có).`, 'success');
      await load();
    } catch (e: any) {
      showToast(e?.message || 'Không chép được dữ liệu.', 'error');
    } finally { setBusy(''); }
  };

  const titleLen = edit?.title.length || 0;
  const descLen = edit?.description.length || 0;
  const counter = (n: number, lo: number, hi: number) => (n >= lo && n <= hi ? 'text-emerald-700' : 'text-amber-700');
  const words = useMemo(() => countWords(edit?.body || ''), [edit?.body]);

  return (
    <div className="space-y-4">
      {/* Thanh đăng lên web */}
      <div className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${pending ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
        <UploadCloud className={`w-5 h-5 ${pending ? 'text-amber-700' : 'text-slate-500'}`} />
        <div className="text-sm flex-1 min-w-[200px]">
          <div className="font-medium text-slate-800">{pending ? 'Có thay đổi chưa đăng lên web' : 'Trang web đã cập nhật'}</div>
          <div className="text-xs text-slate-500">
            {state.lastPublishAt ? `Lần cập nhật gần nhất: ${fmt(state.lastPublishAt)}` : 'Chưa cập nhật lần nào từ đây'}
            {!canPublish && ' · Chưa cấu hình cập nhật (tự host: đặt SELF_HOSTED=1; Vercel: Deploy Hook — xem HUONG-DAN-HOSTING-NODE.md)'}
            {store && <> · Dữ liệu lưu ở {store === 'mysql' ? 'MySQL (hosting)' : 'Firebase'}</>}
          </div>
        </div>
        {store === 'mysql' && isFull && (
          <button onClick={migrate} disabled={busy !== ''} title="Chép bài viết, trang, tác giả, bình luận, tin liên hệ cũ từ Firebase sang MySQL. Không ghi đè dữ liệu đã có trên MySQL; bấm lại nhiều lần vẫn an toàn." className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50">
            {busy === 'migrate' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}Chép dữ liệu cũ từ Firebase
          </button>
        )}
        <button onClick={load} disabled={loading} className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50">
          <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />Tải lại
        </button>
        <button onClick={publish} disabled={!canPublish || busy !== ''} className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 flex items-center gap-2 disabled:opacity-50">
          {busy === 'publish' ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}Cập nhật lên web
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4">
        {/* Danh sách */}
        <div className="rounded-xl border border-slate-200 overflow-hidden self-start">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
            <span className="text-sm font-medium text-slate-800">Bài viết <span className="text-slate-400 font-normal">({rows.length})</span></span>
            <button onClick={() => open(null)} className="h-8 px-3 rounded-lg bg-indigo-600 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-indigo-700">
              <Plus className="w-4 h-4" />Bài mới
            </button>
          </div>
          {loading ? (
            <div className="p-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-slate-400" /></div>
          ) : rows.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Chưa có bài nào.</p>
          ) : (
            <ul className="max-h-[60dvh] overflow-y-auto divide-y divide-slate-100">
              {rows.map(p => (
                <li key={p.slug}>
                  <button onClick={() => open(p)} className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${edit && originalSlug === p.slug ? 'bg-indigo-50/60' : ''}`}>
                    <div className={`text-sm font-medium line-clamp-2 ${p.deleted ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{p.title || p.slug}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-mono text-slate-400">{p.date}</span>
                      {p.deleted ? <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">Đã ẩn</span>
                        : p.draft ? <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">Nháp</span>
                        : <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">Đăng</span>}
                      {p.source === 'file' && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500" title="Bài có sẵn trong mã nguồn; lưu lại sẽ tạo bản sửa">Bài gốc</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Soạn thảo */}
        {!edit ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-10 text-center text-sm text-slate-500 flex flex-col items-center gap-3">
            <FileText className="w-8 h-8 text-slate-300" />
            Chọn một bài để sửa, hoặc bấm "Bài mới".
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 p-4 space-y-4 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block md:col-span-2">
                <span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Tiêu đề <span className={counter(titleLen, 30, 60)}>{titleLen}/60</span></span>
                <input value={edit.title} onChange={e => set({ title: e.target.value })} maxLength={140} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" placeholder="Ví dụ: Thuật ngữ siêu âm tuyến giáp Anh–Việt" />
              </label>
              <label className="block md:col-span-2">
                <span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Mô tả (hiện dưới tiêu đề trên Google) <span className={counter(descLen, 120, 160)}>{descLen}/160</span></span>
                <textarea value={edit.description} onChange={e => set({ description: e.target.value })} maxLength={320} rows={2} className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">Từ khoá chính (SEO)</span>
                <input value={edit.keyword || ''} onChange={e => set({ keyword: e.target.value })} maxLength={80} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" placeholder="Ví dụ: thuật ngữ siêu âm tuyến giáp" />
              </label>
              <label className="block">
                <span className="flex justify-between text-xs font-medium text-slate-600 mb-1">Tiêu đề trên Google (tuỳ chọn) <span className="text-slate-400">{(edit.seoTitle || '').length}/60</span></span>
                <input value={edit.seoTitle || ''} onChange={e => set({ seoTitle: e.target.value })} maxLength={70} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200" placeholder="Để trống: dùng tiêu đề bài" />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">Đường dẫn</span>
                <div className="flex items-center rounded-lg border border-slate-200 focus-within:ring-2 focus-within:ring-indigo-200">
                  <span className="pl-3 text-xs text-slate-400 font-mono whitespace-nowrap">/bai-viet/</span>
                  <input value={edit.slug} onChange={e => { setSlugTouched(true); set({ slug: slugify(e.target.value) }); }} className="w-full h-10 px-1 rounded-lg text-sm font-mono focus:outline-none" />
                </div>
              </label>
              <div className="flex gap-4 items-end">
                <label className="block flex-1">
                  <span className="block text-xs font-medium text-slate-600 mb-1">Ngày đăng</span>
                  <input type="date" value={edit.date} onChange={e => set({ date: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" />
                </label>
                <label className="flex items-center gap-2 h-10 text-sm text-slate-700">
                  <input type="checkbox" checked={edit.draft} onChange={e => set({ draft: e.target.checked })} />Bản nháp
                </label>
              </div>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">Tác giả</span>
                <select value={edit.author || 'medtran'} onChange={e => set({ author: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm bg-white">
                  {authors.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-600 mb-1">Thẩm định chuyên môn (tuỳ chọn)</span>
                <select value={edit.reviewer || ''} onChange={e => set({ reviewer: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm bg-white">
                  <option value="">— Không —</option>
                  {authors.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="md:col-span-2 flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={!!edit.noindex} onChange={e => set({ noindex: e.target.checked })} />
                Ẩn khỏi Google <span className="text-xs text-slate-500">(bài vẫn hiện trên web, nhưng không có trong sitemap và kết quả tìm kiếm)</span>
              </label>
            </div>

            {/* Xem trước kết quả Google */}
            <div className="rounded-lg bg-slate-50 border border-slate-100 p-3">
              <div className="text-[11px] text-slate-500 mb-1">Xem trước trên Google</div>
              <div className="text-xs text-slate-600 truncate">www.medtran.top › bai-viet › {edit.slug || '…'}</div>
              <div className="text-[17px] text-[#1a0dab] leading-snug truncate">{seoTitleOf(edit.title || 'Tiêu đề bài', edit.seoTitle)}</div>
              <div className="text-[13px] text-slate-600 line-clamp-2">{edit.description || 'Mô tả bài viết…'}</div>
            </div>

            <SeoChecklist post={edit} />

            {/* Nội dung */}
            <div>
              <div className="flex justify-end text-xs text-slate-400 mb-1">{words} từ · ~{Math.max(1, Math.round(words / 220))} phút đọc</div>
              <BodyEditor value={edit.body} onChange={body => set({ body })} previewTitle={edit.title}
                mdHint={<><code>## Tiêu đề mục</code> · <code>**đậm**</code> · <code>[chữ](/duong-dan/)</code> · <code>- danh sách</code> · bảng <code>| a | b |</code> · <code>&gt; ghi chú</code>. Không dùng <code>#</code> (một dấu) vì tiêu đề bài đã là tiêu đề lớn nhất.</>} />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <button onClick={save} disabled={busy !== ''} className="h-10 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 flex items-center gap-2 disabled:opacity-50">
                {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Lưu bài
              </button>
              {originalSlug && !edit.draft && !edit.deleted && (
                <a href={`/bai-viet/${originalSlug}/`} target="_blank" rel="noopener noreferrer" className="h-10 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2">
                  <ExternalLink className="w-4 h-4" />Xem trên web
                </a>
              )}
              <button onClick={() => setEdit(null)} className="h-10 px-3 rounded-lg text-sm text-slate-500 hover:bg-slate-50">Đóng</button>
              {isFull && originalSlug && (
                edit.deleted ? (
                  <button onClick={() => toggleDelete(edit, false)} disabled={busy !== ''} className="ml-auto h-10 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2">
                    <RotateCcw className="w-4 h-4" />Khôi phục
                  </button>
                ) : (
                  <button onClick={() => toggleDelete(edit, true)} disabled={busy !== ''} className="ml-auto h-10 px-3 rounded-lg border border-rose-200 text-sm text-rose-700 hover:bg-rose-50 flex items-center gap-2">
                    <Trash2 className="w-4 h-4" />Ẩn bài
                  </button>
                )
              )}
            </div>
            {edit.updatedAt && <p className="text-xs text-slate-400">Sửa lần cuối {fmt(edit.updatedAt)}{edit.updatedByEmail ? ` bởi ${edit.updatedByEmail}` : ''}</p>}
          </div>
        )}
      </div>
    </div>
  );
};
