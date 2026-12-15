/**
 * v12.9: ô soạn nội dung dùng chung cho Bài viết và Trang: Markdown như cũ, hoặc Trình soạn trực quan (SmoothEditor).
 * Nội dung trực quan lưu dạng HTML có dòng đánh dấu RICH_MARKER ở đầu; trang công khai lọc lại theo danh sách cho phép.
 */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { marked } from 'marked';
import { Loader2, Blocks, FileCode2 } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';
import { isRich, stripRich, wrapRich, richWords } from '../../lib/richContent';
import '@hnanh90/smooth-editor/styles/smooth-content.css';

const RichEditor = lazy(() => import('./RichEditor'));

type Props = {
  value: string;
  onChange: (body: string) => void;
  disabled?: boolean;
  /** Gợi ý cú pháp hiện dưới ô Markdown */
  mdHint?: React.ReactNode;
  /** Tiêu đề hiện ở đầu bản xem trước */
  previewTitle?: string;
  rows?: number;
};

export const countWords = (body: string) => (isRich(body) ? richWords(stripRich(body)) : (body || '').split(/\s+/).filter(Boolean).length);

const htmlToText = (html: string) => html
  .replace(/<\/(p|h[1-6]|li|div|figcaption|tr|blockquote)>/gi, '\n')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\n{3,}/g, '\n\n').trim();

export const BodyEditor: React.FC<Props> = ({ value, onChange, disabled, mdHint, previewTitle, rows = 20 }) => {
  const rich = isRich(value);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const html = useMemo(() => (rich ? stripRich(value) : ''), [rich, value]);

  const toRich = async () => {
    const md = (value || '').trim();
    const converted = md ? String(marked.parse(md, { gfm: true, async: false })) : '';
    onChange(wrapRich(converted));
    setTab('write');
  };
  const toMarkdown = async () => {
    const ok = await askConfirm({
      title: 'Chuyển về Markdown?',
      message: 'Các khối trực quan (hộp ghi chú, các bước, lưới ảnh, slider, bảng…) sẽ chỉ còn chữ thường. Bạn có thể phải định dạng lại.',
      okText: 'Chuyển về Markdown',
    });
    if (ok) { onChange(htmlToText(html)); setTab('write'); }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 mb-2">
        {(['write', 'preview'] as const).map(t => (
          <button key={t} type="button" onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === t ? 'border-indigo-600 text-indigo-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {t === 'write' ? (rich ? 'Soạn trực quan' : 'Soạn (Markdown)') : 'Xem trước'}
          </button>
        ))}
        {!disabled && (
          <button type="button" onClick={rich ? toMarkdown : toRich}
            className="ml-auto mb-1 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5">
            {rich ? <><FileCode2 className="w-3.5 h-3.5" />Dùng Markdown</> : <><Blocks className="w-3.5 h-3.5 text-indigo-600" />Dùng trình soạn trực quan</>}
          </button>
        )}
      </div>

      {tab === 'write' ? (
        rich ? (
          <Suspense fallback={<div className="h-40 flex items-center justify-center text-sm text-slate-500 gap-2"><Loader2 className="w-4 h-4 animate-spin" />Đang mở trình soạn…</div>}>
            <RichEditor value={html} onChange={h => onChange(wrapRich(h))} readOnly={disabled} />
            <p className="text-xs text-slate-500 mt-1">Dùng tiêu đề mục (H2, H3) để chia bài; tiêu đề bài đã là tiêu đề lớn nhất. Ảnh cần có mô tả (alt) để chuẩn SEO.</p>
          </Suspense>
        ) : (
          <>
            <textarea value={value} onChange={e => onChange(e.target.value)} rows={rows} spellCheck={false} disabled={disabled}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-200" />
            {mdHint && <p className="text-xs text-slate-500 mt-1">{mdHint}</p>}
          </>
        )
      ) : rich ? (
        <div className="rounded-lg border border-slate-100 p-4">
          {previewTitle && <h1 className="text-2xl font-semibold mb-3">{previewTitle}</h1>}
          {/* HTML do chính trình soạn tạo ra (chỉ các khối se-*); trang công khai còn lọc lại lần nữa khi dựng */}
          <div className="se-content" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      ) : (
        <div className="prose prose-slate max-w-none text-sm rounded-lg border border-slate-100 p-4 [&_table]:w-full [&_td]:border-b [&_td]:border-slate-100 [&_td]:p-2 [&_th]:p-2 [&_th]:text-left [&_th]:bg-slate-50">
          {previewTitle && <h1 className="text-2xl font-semibold mb-2">{previewTitle}</h1>}
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
        </div>
      )}
    </div>
  );
};

export default BodyEditor;
