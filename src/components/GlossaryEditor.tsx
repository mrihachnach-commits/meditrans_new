/**
 * v13: khung soạn bảng thuật ngữ chung (tab Cài đặt → Thuật ngữ).
 * Đếm thuật ngữ, tìm nhanh, thêm từng thuật ngữ, kiểm tra trùng / mâu thuẫn, nhập / xuất CSV · TSV · TBX,
 * khôi phục mặc định và xoá bộ nhớ dịch có hỏi lại (theo mục 31 bản soát giao diện).
 * Vẫn là một ô chữ thuần (giữ id "meditrans-glossary") để người quen gõ tay không phải đổi thói quen.
 */
import React, { useMemo, useRef, useState } from 'react';
import {
  getEffectiveGlossaryText, setGlossaryText, DEFAULT_GLOSSARY_TEXT, lintGlossary, exportGlossary,
  parseGlossaryFile, mergeGlossaryLines, formatGlossaryLine, parseGlossaryLine, GlossaryLint,
} from '../services/medicalGlossary';
import { clearLayoutTranslationMemory, layoutTranslationMemorySize } from '../services/layoutTranslationService';
import { askConfirm } from './ConfirmDialog';

type Toast = (message: string, type?: 'success' | 'error' | 'info') => void;

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const GlossaryEditor: React.FC<{ showToast: Toast }> = ({ showToast }) => {
  const [text, setText] = useState<string>(() => getEffectiveGlossaryText());
  const [saved, setSaved] = useState<string>(text);
  const [query, setQuery] = useState('');
  const [newEn, setNewEn] = useState('');
  const [newVi, setNewVi] = useState('');
  const [newSoft, setNewSoft] = useState(false);
  const [lint, setLint] = useState<GlossaryLint | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const stats = useMemo(() => lintGlossary(text), [text]);
  const dirty = text !== saved;

  /** Chọn (bôi đen) dòng thứ n trong ô soạn và cuộn tới đó. */
  const selectLine = (n: number) => {
    const el = areaRef.current;
    if (!el) return;
    const lines = text.split('\n');
    const start = lines.slice(0, n - 1).reduce((s, l) => s + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[n - 1] || '').length);
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
    el.scrollTop = Math.max(0, (n - 3) * lh);
  };

  const hits = useMemo(() => {
    const q = fold(query.trim());
    if (q.length < 2) return [];
    const out: { n: number; line: string }[] = [];
    text.split('\n').forEach((l, i) => { if (!l.trim().startsWith('#') && fold(l).includes(q)) out.push({ n: i + 1, line: l }); });
    return out.slice(0, 8);
  }, [query, text]);

  const save = () => {
    setGlossaryText(text);
    setSaved(text);
    const l = lintGlossary(text);
    const warn = l.conflicts.length + l.invalid.length;
    showToast(warn ? `Đã lưu. Có ${warn} dòng cần xem lại, bấm "Kiểm tra" để xem.` : 'Đã lưu bảng thuật ngữ.', warn ? 'info' : 'success');
  };

  const addOne = () => {
    const en = newEn.trim(), vi = newVi.trim();
    if (!en || !vi) return;
    if (/[=~|]/.test(en)) { showToast('Thuật ngữ tiếng Anh không được chứa dấu =, ~ hoặc |.', 'error'); return; }
    const exist = text.split('\n').map((l, i) => ({ g: parseGlossaryLine(l), n: i + 1 })).find(x => x.g && x.g.en.toLowerCase() === en.toLowerCase());
    if (exist) { selectLine(exist.n); showToast(`"${exist.g!.en}" đã có trong bảng (dòng ${exist.n}). Bạn sửa trực tiếp ở dòng đó.`, 'info'); return; }
    setText(t => `${t.replace(/\s+$/, '')}\n${formatGlossaryLine({ en, vi, kind: newSoft ? 'soft' : 'hard', avoid: [] })}\n`);
    setNewEn(''); setNewVi('');
    showToast('Đã thêm vào cuối bảng. Bấm "Lưu bảng thuật ngữ" để dùng.', 'info');
  };

  const onImport = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { showToast('Tệp lớn hơn 5 MB. Bạn tách thành tệp nhỏ hơn rồi nhập lại.', 'error'); return; }
    try {
      const list = parseGlossaryFile(await f.text(), f.name);
      if (!list.length) { showToast('Không đọc được thuật ngữ nào. Tệp cần 2 cột: tiếng Anh, tiếng Việt (CSV, TSV) hoặc là tệp TBX.', 'error'); return; }
      const r = mergeGlossaryLines(text, list, `Nhập từ ${f.name}`);
      setText(r.text);
      showToast(`Thêm ${r.added} thuật ngữ mới, ${r.same} đã có. ${r.differ ? `${r.differ} thuật ngữ đã có nhưng khác cách dịch, MedTran giữ cách dịch cũ. ` : ''}Bấm "Lưu bảng thuật ngữ" để dùng.`, r.added ? 'success' : 'info');
    } catch {
      showToast('Không đọc được tệp này.', 'error');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const doExport = (fmt: 'tsv' | 'csv' | 'tbx') => {
    const day = new Date().toISOString().slice(0, 10);
    const mime = fmt === 'tbx' ? 'application/x-tbx+xml' : fmt === 'csv' ? 'text/csv' : 'text/tab-separated-values';
    download(`medtran-thuat-ngu-${day}.${fmt}`, exportGlossary(text, fmt), `${mime};charset=utf-8`);
  };

  const btn = 'h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-100';

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-2 text-[11px] text-slate-500">
        <span><b className="text-slate-800">{stats.count}</b> thuật ngữ</span>
        <span>{stats.hard} bắt buộc · {stats.soft} theo ngữ cảnh</span>
        {dirty && <span className="text-amber-700 font-medium">Chưa lưu</span>}
      </div>

      <details className="mt-2 text-[11px] text-slate-600 leading-snug">
        <summary className="cursor-pointer text-indigo-700 font-medium">Cách ghi thuật ngữ</summary>
        <ul className="mt-1 ml-4 list-disc space-y-0.5">
          <li><code>tiếng Anh = tiếng Việt</code>: bắt buộc. AI phải dùng, nếu AI để nguyên tiếng Anh web tự thay.</li>
          <li><code>tiếng Anh ~ tiếng Việt</code>: theo ngữ cảnh, cho từ nhiều nghĩa (ví dụ <code>radial ~ theo hướng nan hoa</code>). AI chỉ dùng khi đúng nghĩa.</li>
          <li>Thêm <code>| tránh: cách dịch 1; cách dịch 2</code> cho cách dịch không được dùng. AI được dặn tránh; nếu vẫn dùng, web tự thay bằng cách dịch chuẩn (khi cách dịch cần tránh dài từ hai tiếng trở lên, để không đụng chữ "nhân" trong "bệnh nhân").</li>
          <li>Thêm <code>| lĩnh vực: …</code> hoặc <code>| nguồn: …</code> để ghi chú. Phần này không gửi cho AI.</li>
          <li>Chỉ cần ghi một dạng: web tự nhận số nhiều (<code>nodule</code> ↔ <code>nodules</code>), gạch nối (<code>fine-needle</code> ↔ <code>fine needle</code>) và chính tả Anh / Mỹ (<code>tumour</code> ↔ <code>tumor</code>). Chữ viết tắt (TI-RADS, TDLU) phân biệt hoa thường.</li>
          <li>Dòng bắt đầu bằng <code>#</code> là ghi chú.</li>
        </ul>
      </details>

      <div className="mt-2 relative">
        <input
          type="search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="Tìm thuật ngữ (tiếng Anh hoặc tiếng Việt)"
          className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500"
        />
        {query.trim().length >= 2 && (
          <div className="mt-1 rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {hits.length ? hits.map(h => (
              <button key={h.n} type="button" onClick={() => selectLine(h.n)} className="w-full text-left px-2.5 py-1.5 text-[11px] font-mono text-slate-700 hover:bg-indigo-50 truncate">
                <span className="text-slate-400 mr-2">{h.n}</span>{h.line}
              </button>
            )) : <p className="px-2.5 py-1.5 text-[11px] text-slate-500">Chưa có trong bảng. Bạn thêm ở ô bên dưới.</p>}
          </div>
        )}
      </div>

      <textarea
        id="meditrans-glossary"
        ref={areaRef}
        value={text}
        onChange={e => setText(e.target.value)}
        rows={12}
        spellCheck={false}
        className="mt-2 w-full px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-[11px] font-mono leading-snug outline-none focus:ring-2 focus:ring-indigo-500"
      />

      <div className="mt-2 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-2 items-center">
        <input value={newEn} onChange={e => setNewEn(e.target.value)} placeholder="Tiếng Anh" className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500" />
        <input value={newVi} onChange={e => setNewVi(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addOne(); }} placeholder="Tiếng Việt" className="h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500" />
        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 whitespace-nowrap">
          <input type="checkbox" checked={newSoft} onChange={e => setNewSoft(e.target.checked)} />Theo ngữ cảnh
        </label>
        <button type="button" onClick={addOne} disabled={!newEn.trim() || !newVi.trim()} className={`${btn} disabled:opacity-50`}>Thêm</button>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={save} className="h-10 px-4 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700">Lưu bảng thuật ngữ</button>
        <div className="flex items-center gap-3">
          <button type="button" onClick={async () => {
              if (!(await askConfirm({ title: 'Khôi phục bảng thuật ngữ mặc định?', message: 'Các thuật ngữ bạn tự thêm sẽ bị xoá và không lấy lại được. Bạn có thể bấm "Xuất TSV" trước để giữ một bản.', okText: 'Khôi phục', danger: true }))) return;
              setGlossaryText(DEFAULT_GLOSSARY_TEXT);
              setText(DEFAULT_GLOSSARY_TEXT); setSaved(DEFAULT_GLOSSARY_TEXT); setLint(null);
              showToast('Đã khôi phục bảng thuật ngữ mặc định.', 'info');
            }} className="text-xs font-medium text-slate-500 hover:text-rose-600">Khôi phục mặc định</button>
          <button type="button" onClick={async () => {
              const n = layoutTranslationMemorySize();
              if (!(await askConfirm({ title: 'Xoá bộ nhớ dịch?', message: `${n} tiêu đề, tên mục đã dịch sẽ được dịch lại ở lần sau.`, okText: 'Xoá', danger: true }))) return;
              clearLayoutTranslationMemory();
              showToast(`Đã xoá bộ nhớ dịch (${n} chuỗi).`, 'info');
            }} className="text-xs font-medium text-amber-700 hover:text-rose-600"
            title="Bộ nhớ dịch: tiêu đề đầu trang, tên sách, tên mục đã dịch được dùng lại y hệt ở mọi trang">Xoá bộ nhớ dịch</button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setLint(lintGlossary(text))} className={btn}>Kiểm tra</button>
        <button type="button" onClick={() => fileRef.current?.click()} className={btn} title="CSV hoặc TSV (cột 1 tiếng Anh, cột 2 tiếng Việt), tệp .txt theo cách ghi của MedTran, hoặc TBX">Nhập tệp</button>
        <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.tbx,.xml" className="hidden" onChange={e => onImport(e.target.files?.[0])} />
        <span className="text-[11px] text-slate-400 ml-1">Xuất:</span>
        <button type="button" onClick={() => doExport('tsv')} className={btn} title="Mở bằng Excel; nhập được vào DeepL, Google Dịch, memoQ, Trados">TSV</button>
        <button type="button" onClick={() => doExport('csv')} className={btn}>CSV</button>
        <button type="button" onClick={() => doExport('tbx')} className={btn} title="Chuẩn trao đổi thuật ngữ TBX (ISO 30042)">TBX</button>
      </div>

      {lint && (
        <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-700 space-y-1.5">
          {!lint.conflicts.length && !lint.duplicates.length && !lint.invalid.length
            ? <p className="text-emerald-700">Bảng ổn: không có dòng trùng, mâu thuẫn hay sai cách ghi.</p>
            : <>
              {lint.conflicts.length > 0 && <div>
                <p className="font-semibold text-rose-700">{lint.conflicts.length} thuật ngữ có hai cách dịch khác nhau (web dùng dòng đầu tiên):</p>
                {lint.conflicts.slice(0, 20).map(c => (
                  <button key={c.en} type="button" onClick={() => selectLine(c.lines[0])} className="block text-left hover:underline">{c.en}: {c.vis.join(' / ')} <span className="text-slate-400">(dòng {c.lines.join(', ')})</span></button>
                ))}
              </div>}
              {lint.duplicates.length > 0 && <div>
                <p className="font-semibold text-slate-700">{lint.duplicates.length} thuật ngữ ghi lặp (cùng cách dịch, có thể xoá bớt):</p>
                {lint.duplicates.slice(0, 20).map(d => (
                  <button key={d.en} type="button" onClick={() => selectLine(d.lines[1])} className="block text-left hover:underline">{d.en} <span className="text-slate-400">(dòng {d.lines.join(', ')})</span></button>
                ))}
              </div>}
              {lint.invalid.length > 0 && <div>
                <p className="font-semibold text-amber-700">{lint.invalid.length} dòng sai cách ghi (thiếu dấu = hoặc ~):</p>
                <p>{lint.invalid.slice(0, 30).map(n => (
                  <button key={n} type="button" onClick={() => selectLine(n)} className="mr-2 hover:underline">dòng {n}</button>
                ))}</p>
              </div>}
            </>}
        </div>
      )}
    </div>
  );
};

export default GlossaryEditor;
