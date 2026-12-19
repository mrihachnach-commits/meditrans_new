/**
 * v19.3: dấu trang (Outline / Bookmarks) dùng chung cho:
 *  - "Tải PDF kèm dấu trang" (tệp gốc, PdfBookmarks)
 *  - Bản dịch giữ định dạng xuất PDF: giữ mục lục có sẵn của tệp gốc (dịch tên sang tiếng Việt), cộng dấu trang của bạn.
 *
 * Bản dịch có thể ít trang hơn bản gốc (chỉ xuất một khoảng trang, bỏ trang lỗi / trang scan) → mỗi mục được
 * chuyển sang trang tương ứng trong tệp mới; mục nằm trọn trong phần không có trong tệp bị bỏ (trừ khi còn mục con).
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';

export interface OutlineNode { title: string; page: number | null; children: OutlineNode[] }
export interface BookmarkLite { page: number; title: string }

export const cleanOutlineTitle = (t: string) => String(t || '').replace(/<\/?\d+>/g, '').replace(/<[^>]{0,20}>/g, '')
  .replace(/[\u0000-\u001f\u200b-\u200f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

const MAX_NODES = 2000;

/** Đếm số mục (mọi cấp) */
export function countOutline(nodes: OutlineNode[]): number {
  let n = 0; const walk = (l: OutlineNode[]) => { for (const x of l) { n++; walk(x.children); } }; walk(nodes); return n;
}

/**
 * Chuyển số trang của tệp gốc sang tệp mới.
 * keep = số trang GỐC theo đúng thứ tự trong tệp mới (trang mới thứ i+1 là trang gốc keep[i]).
 * Một mục trỏ trang gốc P: lấy trang đầu tiên có trong tệp thuộc đoạn [P, trang bắt đầu của mục kế tiếp);
 * không có trang nào → mục không còn trang (giữ lại nếu còn mục con, trỏ tới mục con đầu tiên).
 */
export function remapOutline(nodes: OutlineNode[], keep: number[]): OutlineNode[] {
  const pos = new Map<number, number>();
  keep.forEach((p, i) => { if (!pos.has(p)) pos.set(p, i + 1); });
  const sortedKeep = [...pos.keys()].sort((a, b) => a - b);
  // thứ tự đọc (duyệt trước) để biết "mục kế tiếp" bắt đầu ở trang nào
  const flat: OutlineNode[] = [];
  const walk = (l: OutlineNode[]) => { for (const x of l) { if (flat.length >= MAX_NODES) return; flat.push(x); walk(x.children); } };
  walk(nodes);
  const inFlat = new Set(flat);
  const next = new Map<OutlineNode, number>();
  for (let i = 0; i < flat.length; i++) {
    const p = flat[i].page; if (!p) continue;
    let end = Infinity;
    for (let j = i + 1; j < flat.length; j++) { const q = flat[j].page; if (q && q > p) { end = q; break; } }
    next.set(flat[i], end);
  }
  const mapPage = (n: OutlineNode): number | null => {
    const p = n.page; if (!p) return null;
    const end = next.get(n) ?? Infinity;
    // trang đầu tiên >= p trong tệp mới
    let lo = 0, hi = sortedKeep.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedKeep[mid] < p) lo = mid + 1; else hi = mid; }
    const q = sortedKeep[lo];
    return q != null && q < end ? pos.get(q)! : null;
  };
  const go = (l: OutlineNode[]): OutlineNode[] => l
    .filter(n => inFlat.has(n))
    .map(n => ({ title: n.title, page: mapPage(n), children: go(n.children) }))
    .filter(n => n.page || n.children.length);
  return go(nodes);
}

/** Dấu trang của bạn (theo trang gốc) → trang trong tệp mới; trang không có trong tệp thì bỏ. */
export function remapBookmarks(list: BookmarkLite[], keep: number[]): BookmarkLite[] {
  const pos = new Map<number, number>();
  keep.forEach((p, i) => { if (!pos.has(p)) pos.set(p, i + 1); });
  return list.filter(b => pos.has(b.page)).map(b => ({ title: b.title, page: pos.get(b.page)! }));
}

/** Dấu trang của bạn trước (theo trang), rồi mục lục có sẵn; bỏ mục trùng (cùng tên, cùng trang); bỏ mục ngoài tệp. */
export function mergeOutline(mine: BookmarkLite[], original: OutlineNode[], pageCount: number): OutlineNode[] {
  const mineNodes: OutlineNode[] = [...mine].sort((a, b) => a.page - b.page)
    .filter(b => b.page >= 1 && b.page <= pageCount).map(b => ({ title: b.title, page: b.page, children: [] }));
  const key = (n: OutlineNode) => `${n.page}\u0000${n.title.toLowerCase()}`;
  const seen = new Set(mineNodes.map(key));
  const dedupe = (l: OutlineNode[]): OutlineNode[] => l
    .map(n => ({ ...n, children: dedupe(n.children) }))
    .filter(n => n.children.length || !seen.has(key(n)));
  const prune = (l: OutlineNode[]): OutlineNode[] => l.map(n => ({ ...n, children: prune(n.children) }))
    .filter(n => (n.page && n.page >= 1 && n.page <= pageCount) || n.children.length)
    .map(n => (n.page && n.page > pageCount ? { ...n, page: null } : n));
  return prune([...mineNodes, ...dedupe(original)]);
}

/**
 * Dịch tên các mục sang tiếng Việt. local: bản dịch có sẵn trên máy cho tiêu đề thông dụng.
 * translate: gọi AI theo lô (id → text). Lỗi / quá giờ → giữ tên gốc. Trả về { nodes, translated, total }.
 */
export async function translateOutlineTitles(
  nodes: OutlineNode[],
  translate: ((items: { id: string; text: string }[], signal?: AbortSignal) => Promise<Record<string, string>>) | null,
  opts: { local?: (t: string) => string | undefined; batch?: number; max?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ nodes: OutlineNode[]; translated: number; total: number; failed: boolean }> {
  const titles: string[] = [];
  const idx = new Map<string, number>();
  const walk = (l: OutlineNode[]) => { for (const n of l) { const t = n.title; if (t && !idx.has(t)) { idx.set(t, titles.length); titles.push(t); } walk(n.children); } };
  walk(nodes);
  const out = new Map<string, string>();
  const need: string[] = [];
  for (const t of titles) {
    // đã là tiếng Việt (có dấu) hoặc chỉ là số / ký hiệu → giữ nguyên
    if (/[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(t) || !/[A-Za-z]{2,}/.test(t)) continue;
    const loc = opts.local?.(t);
    if (loc) { out.set(t, loc); continue; }
    need.push(t);
  }
  let failed = false;
  const max = opts.max ?? 600, size = opts.batch ?? 60;
  if (translate && need.length) {
    const list = need.slice(0, max);
    for (let i = 0; i < list.length; i += size) {
      if (opts.signal?.aborted) { failed = true; break; }
      const chunk = list.slice(i, i + size);
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      opts.signal?.addEventListener('abort', stop);
      const timer = setTimeout(stop, opts.timeoutMs ?? 60_000);
      try {
        const r = await translate(chunk.map((text, k) => ({ id: `bm${i + k}`, text })), ctl.signal);
        chunk.forEach((t, k) => { const v = cleanOutlineTitle(r?.[`bm${i + k}`] || ''); if (v && v !== t) out.set(t, v); });
      } catch { failed = true; break; }
      finally { clearTimeout(timer); opts.signal?.removeEventListener('abort', stop); }
    }
    if (need.length > max) failed = true;
  }
  const apply = (l: OutlineNode[]): OutlineNode[] => l.map(n => ({ title: out.get(n.title) || n.title, page: n.page, children: apply(n.children) }));
  return { nodes: apply(nodes), translated: out.size, total: titles.length, failed };
}

/** Ghi cây mục lục vào tài liệu pdf-lib (số trang theo tài liệu đó, 1-based). Cây rỗng → xoá mục lục cũ. */
export async function writeOutline(doc: any, items: OutlineNode[]): Promise<number> {
  const { PDFName, PDFNumber, PDFHexString, PDFArray, PDFNull } = await import('pdf-lib');
  const pages = doc.getPages();
  const ctx = doc.context;
  const firstPage = (l: OutlineNode[]): number | null => { for (const n of l) { if (n.page) return n.page; const c = firstPage(n.children); if (c) return c; } return null; };
  let written = 0;
  const make = (list: OutlineNode[], parentRef: any): { first: any; last: any; count: number } => {
    const refs = list.map(() => ctx.nextRef());
    list.forEach((n, i) => {
      const dict: Record<string, any> = { Title: PDFHexString.fromText(n.title || '(không tên)'), Parent: parentRef };
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < list.length - 1) dict.Next = refs[i + 1];
      const p = n.page && n.page <= pages.length ? n.page : (firstPage(n.children) || 1);
      const dest = PDFArray.withContext(ctx);
      dest.push(pages[Math.min(pages.length, Math.max(1, p)) - 1].ref); dest.push(PDFName.of('XYZ')); dest.push(PDFNull); dest.push(PDFNull); dest.push(PDFNull);
      dict.Dest = dest;
      if (n.children.length) {
        const sub = make(n.children, refs[i]);
        dict.First = sub.first; dict.Last = sub.last;
        dict.Count = PDFNumber.of(-sub.count); // thu gọn mục con, như phần lớn trình đọc
      }
      ctx.assign(refs[i], ctx.obj(dict));
      written++;
    });
    return { first: refs[0], last: refs[refs.length - 1], count: list.length };
  };
  if (items.length && pages.length) {
    const outlinesRef = ctx.nextRef();
    const top = make(items, outlinesRef);
    ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: PDFNumber.of(top.count) }));
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  } else {
    doc.catalog.delete(PDFName.of('Outlines'));
  }
  return written;
}

/* ---- v19: dấu trang của bạn (lưu trên trình duyệt) và đọc mục lục có sẵn (pdf.js) — chuyển từ PdfBookmarks ---- */
export interface UserBookmark { id: string; page: number; title: string; createdAt: number }

export const STORE_PREFIX = 'medtran:bookmarks:';
export const MAX_BOOKMARKS = 300;
export const cleanTitle = (t: string) => t.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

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

