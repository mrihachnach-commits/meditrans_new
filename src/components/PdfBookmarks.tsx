/**
 * v19: Dấu trang (Bookmark) cho PDF trong trang đọc.
 *  - Dấu trang của bạn: đánh dấu trang đang xem, đặt tên, đổi tên, xoá, bấm để nhảy tới trang.
 *    Lưu trên trình duyệt này theo từng tài liệu (localStorage), không gửi lên máy chủ.
 *  - Mục lục có sẵn trong tệp PDF (nếu tác giả đã tạo): xem và bấm để nhảy trang.
 *  - Tải PDF kèm dấu trang: ghi dấu trang vào chính tệp PDF (mục Bookmarks/Outline), mở bằng Adobe, Foxit,
 *    trình duyệt, Google Drive… đều thấy. Mục lục có sẵn được giữ lại phía sau.
 */
import React from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Bookmark, BookmarkPlus, Download, Loader2, Pencil, Trash2, X, Check, ListTree } from 'lucide-react';

export interface UserBookmark { id: string; page: number; title: string; createdAt: number }
export interface OutlineNode { title: string; page: number | null; children: OutlineNode[] }

const STORE_PREFIX = 'medtran:bookmarks:';
const MAX_BOOKMARKS = 300;
const cleanTitle = (t: string) => t.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

export function loadBookmarks(docKey: string): UserBookmark[] {
  if (!docKey) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_PREFIX + docKey) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((b: any) => b && Number.isInteger(b.page) && b.page > 0 && typeof b.title === 'string')
      .map((b: any) => ({ id: String(b.id || `${b.page}-${b.createdAt || 0}`), page: b.page, title: cleanTitle(b.title) || `Trang ${b.page}`, createdAt: Number(b.createdAt) || 0 }))
      .sort((a: UserBookmark, b: UserBookmark) => a.page - b.page || a.createdAt - b.createdAt);
  } catch { return []; }
}
export function saveBookmarks(docKey: string, list: UserBookmark[]) {
  if (!docKey) return;
  try {
    if (list.length) localStorage.setItem(STORE_PREFIX + docKey, JSON.stringify(list.slice(0, MAX_BOOKMARKS)));
    else localStorage.removeItem(STORE_PREFIX + docKey);
  } catch { /* hết chỗ / chế độ riêng tư: bỏ qua */ }
}

/** Đọc mục lục có sẵn của PDF (pdf.js) → cây có số trang (1-based); mục không trỏ tới trang nào thì page = null */
export async function readPdfOutline(pdf: PDFDocumentProxy): Promise<OutlineNode[]> {
  const raw = await pdf.getOutline().catch(() => null);
  if (!raw || !raw.length) return [];
  const pageOf = async (dest: any): Promise<number | null> => {
    try {
      const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
      if (!Array.isArray(d) || !d.length) return null;
      const ref = d[0];
      if (typeof ref === 'number') return ref + 1;
      if (ref && typeof ref === 'object') return (await pdf.getPageIndex(ref)) + 1;
      return null;
    } catch { return null; }
  };
  let count = 0;
  const walk = async (items: any[], depth: number): Promise<OutlineNode[]> => {
    const out: OutlineNode[] = [];
    for (const it of items) {
      if (++count > 2000 || depth > 12) break;
      out.push({ title: cleanTitle(String(it.title || '')) || '(không tên)', page: it.dest ? await pageOf(it.dest) : null, children: it.items?.length ? await walk(it.items, depth + 1) : [] });
    }
    return out;
  };
  return walk(raw, 0);
}

/**
 * Ghi mục lục (Outline) vào tệp PDF bằng pdf-lib: dấu trang của bạn trước (theo thứ tự trang), rồi mục lục có sẵn.
 * Trả về bytes của tệp mới. Không đổi nội dung các trang.
 */
export async function buildPdfWithBookmarks(bytes: Uint8Array | ArrayBuffer, mine: UserBookmark[], original: OutlineNode[]): Promise<Uint8Array> {
  const { PDFDocument, PDFName, PDFNumber, PDFHexString, PDFArray, PDFNull } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  const ctx = doc.context;
  type N = { title: string; page: number | null; children: N[] };
  const mineNodes: N[] = mine.filter(b => b.page >= 1 && b.page <= pages.length).map(b => ({ title: b.title, page: b.page, children: [] as N[] }));
  // tệp đã từng tải kèm dấu trang: không lặp lại các mục trùng tên + trang
  const seen = new Set(mineNodes.map(n => `${n.page}\u0000${n.title}`));
  const tree: N[] = [...mineNodes, ...original.filter(n => n.children.length || !seen.has(`${n.page}\u0000${n.title}`))];
  // bỏ mục không có trang và không có con
  const prune = (list: N[]): N[] => list.map(n => ({ ...n, children: prune(n.children) })).filter(n => (n.page && n.page <= pages.length) || n.children.length);
  const items = prune(tree);
  const outlinesRef = ctx.nextRef();
  const make = (list: N[], parentRef: any): { first: any; last: any; count: number } => {
    const refs = list.map(() => ctx.nextRef());
    let total = 0;
    list.forEach((n, i) => {
      const dict: Record<string, any> = { Title: PDFHexString.fromText(n.title), Parent: parentRef };
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < list.length - 1) dict.Next = refs[i + 1];
      const p = n.page && n.page <= pages.length ? n.page : (firstPage(n.children) || 1);
      const dest = PDFArray.withContext(ctx);
      dest.push(pages[p - 1].ref); dest.push(PDFName.of('XYZ')); dest.push(PDFNull); dest.push(PDFNull); dest.push(PDFNull);
      dict.Dest = dest;
      if (n.children.length) {
        const sub = make(n.children, refs[i]);
        dict.First = sub.first; dict.Last = sub.last;
        dict.Count = PDFNumber.of(-sub.count); // thu gọn mục con, như phần lớn trình đọc
      }
      ctx.assign(refs[i], ctx.obj(dict));
      total += 1;
    });
    return { first: refs[0], last: refs[refs.length - 1], count: total };
  };
  function firstPage(list: N[]): number | null { for (const n of list) { if (n.page) return n.page; const c = firstPage(n.children); if (c) return c; } return null; }
  if (items.length) {
    const top = make(items, outlinesRef);
    ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: PDFNumber.of(top.count) }));
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  } else {
    doc.catalog.delete(PDFName.of('Outlines'));
  }
  return doc.save({ useObjectStreams: false });
}

type Toast = (m: string, t?: 'success' | 'error' | 'info') => void;

export const PdfBookmarksPanel: React.FC<{
  open: boolean; onClose: () => void;
  pdfDoc: PDFDocumentProxy | null; docKey: string; fileName: string;
  currentPage: number; numPages: number; onGo: (page: number) => void;
  getPdfBytes: () => Promise<ArrayBuffer | Uint8Array | null>;
  onDownload: (bytes: Uint8Array, name: string) => void;
  showToast: Toast;
  onCountChange?: (pages: number[]) => void;
}> = ({ open, onClose, pdfDoc, docKey, fileName, currentPage, numPages, onGo, getPdfBytes, onDownload, showToast, onCountChange }) => {
  const [list, setList] = React.useState<UserBookmark[]>(() => loadBookmarks(docKey));
  const [outline, setOutline] = React.useState<OutlineNode[] | null>(null);
  const [newTitle, setNewTitle] = React.useState('');
  const [editId, setEditId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [tab, setTab] = React.useState<'mine' | 'toc'>('mine');

  React.useEffect(() => { setList(loadBookmarks(docKey)); setEditId(null); }, [docKey]);
  React.useEffect(() => { onCountChange?.(list.map(b => b.page)); }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  // mục lục có sẵn: chỉ đọc khi mở bảng (lần đầu cho mỗi tài liệu)
  const outlineFor = React.useRef<PDFDocumentProxy | null>(null);
  React.useEffect(() => {
    if (!open || !pdfDoc || outlineFor.current === pdfDoc) return;
    outlineFor.current = pdfDoc; setOutline(null);
    let alive = true, done = false;
    readPdfOutline(pdfDoc).catch(() => [] as OutlineNode[]).then(o => { done = true; if (alive) setOutline(o); });
    return () => { alive = false; if (!done && outlineFor.current === pdfDoc) outlineFor.current = null; };
  }, [open, pdfDoc]);

  const commit = (next: UserBookmark[]) => { const sorted = [...next].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt); setList(sorted); saveBookmarks(docKey, sorted); };
  const add = () => {
    if (list.length >= MAX_BOOKMARKS) { showToast(`Tối đa ${MAX_BOOKMARKS} dấu trang cho một tài liệu.`, 'error'); return; }
    const title = cleanTitle(newTitle) || `Trang ${currentPage}`;
    commit([...list, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, page: currentPage, title, createdAt: Date.now() }]);
    setNewTitle('');
    showToast(`Đã thêm dấu trang: ${title}`, 'success');
  };
  const remove = (id: string) => commit(list.filter(b => b.id !== id));
  const saveEdit = () => { if (!editId) return; const t = cleanTitle(editText); commit(list.map(b => (b.id === editId ? { ...b, title: t || `Trang ${b.page}` } : b))); setEditId(null); };

  const download = async () => {
    setBusy(true);
    try {
      const bytes = await getPdfBytes();
      if (!bytes) { showToast('Không còn dữ liệu tệp PDF này trong bộ nhớ. Mở lại tệp rồi thử lại.', 'error'); return; }
      const out = await buildPdfWithBookmarks(bytes, list, outline || []);
      const base = (fileName || 'tai-lieu.pdf').replace(/\.pdf$/i, '');
      onDownload(out, `${base} (dau trang).pdf`);
      showToast(`Đã tải PDF kèm ${list.length} dấu trang${outline?.length ? ' và mục lục có sẵn' : ''}.`, 'success');
    } catch (e: any) {
      showToast(/encrypt/i.test(String(e?.message)) ? 'Tệp PDF này có mật khẩu bảo vệ nên không ghi được dấu trang vào tệp.' : `Chưa tạo được PDF kèm dấu trang: ${e?.message || e}`, 'error');
    } finally { setBusy(false); }
  };

  if (!open) return null;
  const here = list.filter(b => b.page === currentPage);

  const renderOutline = (nodes: OutlineNode[], depth = 0): React.ReactNode => (
    <ul className={depth ? 'ml-3 border-l border-slate-100 pl-2' : ''}>
      {nodes.map((n, i) => (
        <li key={`${depth}-${i}`}>
          <button type="button" disabled={!n.page} onClick={() => n.page && onGo(n.page)}
            className={`w-full text-left flex items-start gap-2 px-2 py-1.5 rounded-md text-xs ${n.page === currentPage ? 'bg-indigo-50 text-indigo-800' : 'text-slate-700 hover:bg-slate-50'} disabled:opacity-60 disabled:cursor-default`}>
            <span className="flex-1 min-w-0 break-words">{n.title}</span>
            {n.page && <span className="text-[10px] text-slate-400 tabular-nums shrink-0">tr. {n.page}</span>}
          </button>
          {n.children.length > 0 && renderOutline(n.children, depth + 1)}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-slate-900/20 md:bg-transparent md:pointer-events-none" onClick={onClose} aria-hidden="true" />
      <aside role="dialog" aria-label="Dấu trang PDF"
        className="fixed z-[61] inset-x-0 bottom-0 max-h-[75vh] rounded-t-2xl md:rounded-2xl md:inset-x-auto md:bottom-auto md:top-20 md:right-4 md:w-80 md:max-h-[calc(100vh-7rem)] bg-white border border-slate-200 shadow-xl flex flex-col"
        onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
        <div className="flex items-center gap-2 px-4 pt-3 pb-2 border-b border-slate-100">
          <Bookmark className="w-4 h-4 text-indigo-600" />
          <h3 className="text-sm font-semibold text-slate-900 flex-1">Dấu trang</h3>
          <button type="button" onClick={onClose} aria-label="Đóng dấu trang" className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex gap-1 px-3 pt-2" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}
            className={`h-8 px-3 rounded-lg text-xs font-medium ${tab === 'mine' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'}`}>Của bạn ({list.length})</button>
          <button type="button" role="tab" aria-selected={tab === 'toc'} onClick={() => setTab('toc')}
            className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1 ${tab === 'toc' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'}`}><ListTree className="w-3.5 h-3.5" />Mục lục trong PDF</button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
          {tab === 'mine' ? (<>
            <form className="flex gap-1.5" onSubmit={e => { e.preventDefault(); add(); }}>
              <input value={newTitle} onChange={e => setNewTitle(e.target.value)} maxLength={120} aria-label="Tên dấu trang"
                placeholder={`Tên dấu trang (mặc định: Trang ${currentPage})`}
                className="h-9 flex-1 min-w-0 px-2.5 rounded-lg border border-slate-300 text-xs" />
              <button type="submit" disabled={!numPages} className="h-9 px-3 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 inline-flex items-center gap-1 shrink-0 disabled:opacity-50">
                <BookmarkPlus className="w-3.5 h-3.5" />Đánh dấu trang {currentPage}
              </button>
            </form>
            {here.length > 0 && <p className="mt-1 text-[11px] text-indigo-700">Trang {currentPage} đã có {here.length} dấu trang.</p>}
            {list.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 leading-relaxed">Chưa có dấu trang. Mở tới trang cần nhớ, đặt tên (không bắt buộc) rồi bấm <b>Đánh dấu</b>. Dấu trang lưu trên trình duyệt này; muốn mang sang máy khác, bấm <b>Tải PDF kèm dấu trang</b>.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {list.map(b => (
                  <li key={b.id} className="py-1 flex items-center gap-1">
                    {editId === b.id ? (
                      <form className="flex-1 flex gap-1" onSubmit={e => { e.preventDefault(); saveEdit(); }}>
                        <input autoFocus value={editText} onChange={e => setEditText(e.target.value)} maxLength={120} aria-label="Đổi tên dấu trang"
                          onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditId(null); } }}
                          className="h-8 flex-1 min-w-0 px-2 rounded-md border border-slate-300 text-xs" />
                        <button type="submit" aria-label="Lưu tên" className="p-1.5 rounded-md text-emerald-700 hover:bg-emerald-50"><Check className="w-4 h-4" /></button>
                      </form>
                    ) : (<>
                      <button type="button" onClick={() => onGo(b.page)}
                        className={`flex-1 min-w-0 text-left flex items-start gap-2 px-2 py-1.5 rounded-md text-xs ${b.page === currentPage ? 'bg-indigo-50 text-indigo-800' : 'text-slate-700 hover:bg-slate-50'}`}>
                        <span className="flex-1 min-w-0 break-words">{b.title}</span>
                        <span className="text-[10px] text-slate-400 tabular-nums shrink-0">tr. {b.page}</span>
                      </button>
                      <button type="button" onClick={() => { setEditId(b.id); setEditText(b.title); }} aria-label={`Đổi tên ${b.title}`} className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-50"><Pencil className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => remove(b.id)} aria-label={`Xoá ${b.title}`} className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"><Trash2 className="w-3.5 h-3.5" /></button>
                    </>)}
                  </li>
                ))}
              </ul>
            )}
          </>) : (
            outline === null ? <p className="text-xs text-slate-500 inline-flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />Đang đọc mục lục…</p>
              : outline.length === 0 ? <p className="text-xs text-slate-500 leading-relaxed">Tệp PDF này không có mục lục sẵn. Dùng thẻ <b>Của bạn</b> để tự tạo dấu trang.</p>
                : renderOutline(outline)
          )}
        </div>

        <div className="border-t border-slate-100 px-3 py-2.5">
          <button type="button" onClick={download} disabled={busy || (!list.length && !outline?.length)}
            className="h-9 w-full rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 inline-flex items-center justify-center gap-1.5 disabled:opacity-50">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}Tải PDF kèm dấu trang
          </button>
          <p className="mt-1 text-[10px] text-slate-500 text-center">Dấu trang ghi vào tệp, mở bằng Adobe, Foxit, Chrome hay Google Drive đều thấy.</p>
        </div>
      </aside>
    </>
  );
};
