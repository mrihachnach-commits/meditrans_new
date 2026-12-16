/**
 * v12.18: "Báo lỗi trang" — người dùng thấy trang dịch chưa đúng → gửi ảnh trang gốc + ảnh bản dịch cho quản trị.
 * Ảnh được chụp ngay trên máy (trang gốc vẽ lại từ PDF, bản dịch chụp từ khung dịch), nén JPEG, gửi lên /api/site.
 * Máy chủ lưu vào Firestore + báo Telegram cho quản trị. Quản trị xuất ZIP để gửi cho người sửa lỗi.
 */
import React from 'react';
import { Flag, Loader2, X, ShieldAlert, Check } from 'lucide-react';
import { auth } from '../firebase';
import { readApiJson } from '../lib/apiError';

export type ReportMode = 'translation' | 'layout' | 'summary';
export interface PageReportCapture {
  orig?: string;      // data:image/jpeg;base64,...
  trans?: string;
  origText: string;
  transText: string;
}

const ISSUES = [
  { id: 'meaning', label: 'Dịch sai nghĩa' },
  { id: 'missing', label: 'Thiếu / sót chữ' },
  { id: 'layout', label: 'Vỡ bố cục, chữ đè nhau' },
  { id: 'term', label: 'Sai thuật ngữ y khoa' },
  { id: 'table', label: 'Bảng / hình bị lỗi' },
  { id: 'other', label: 'Lỗi khác' },
] as const;

const MODE_LABEL: Record<ReportMode, string> = { translation: 'Dịch thường', layout: 'Giữ định dạng', summary: 'Tóm tắt' };

interface Props {
  open: boolean;
  page: number;
  totalPages: number;
  mode: ReportMode;
  docName: string;
  engine?: string;
  level?: number;
  collect: () => Promise<PageReportCapture>;
  onClose: () => void;
  showToast: (m: string, t?: 'success' | 'error' | 'info') => void;
}

export function PageReportDialog({ open, page, totalPages, mode, docName, engine, level, collect, onClose, showToast }: Props) {
  const [cap, setCap] = React.useState<PageReportCapture | null>(null);
  const [capturing, setCapturing] = React.useState(false);
  const [issues, setIssues] = React.useState<string[]>([]);
  const [note, setNote] = React.useState('');
  const [agree, setAgree] = React.useState(false);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setCap(null); setIssues([]); setNote(''); setAgree(false); setCapturing(true);
    let alive = true;
    collect().then(c => { if (alive) setCap(c); })
      .catch(() => { if (alive) setCap({ origText: '', transText: '' }); })
      .finally(() => { if (alive) setCapturing(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, page, mode]);

  if (!open) return null;

  const toggle = (id: string) => setIssues(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]);
  const canSend = !!cap && !capturing && agree && (issues.length > 0 || note.trim().length > 0) && !sending;

  const send = async () => {
    if (!canSend || !cap) return;
    setSending(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Hãy đăng nhập để gửi báo lỗi.');
      const r = await fetch('/api/site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          type: 'pagereport', page, totalPages, mode, docName: docName.slice(0, 200), engine, level,
          issues, note: note.trim().slice(0, 1000),
          orig: cap.orig || '', trans: cap.trans || '',
          origText: cap.origText.slice(0, 8000), transText: cap.transText.slice(0, 12000),
          ver: '12.18.0', dev: window.innerWidth < 640 ? 'phone' : window.innerWidth < 1100 ? 'tablet' : 'pc',
          ua: navigator.userAgent.slice(0, 200),
        }),
      });
      await readApiJson(r);
      showToast('Đã gửi báo lỗi trang. Cảm ơn bạn — quản trị sẽ xem và sửa.', 'success');
      onClose();
    } catch (e: any) {
      showToast(e?.message || 'Không gửi được báo lỗi. Thử lại sau.', 'error');
    } finally { setSending(false); }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={`Báo lỗi trang ${page}`}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh]">
        <div className="flex items-start gap-3 px-5 pt-5 pb-3 border-b border-slate-100">
          <span className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0"><Flag className="w-4 h-4" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-slate-900">Báo lỗi trang {page}</h3>
            <p className="text-xs text-slate-500 truncate">{MODE_LABEL[mode]} · {docName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
        </div>

        <div className="px-5 py-4 overflow-y-auto space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(['orig', 'trans'] as const).map(k => (
              <figure key={k} className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
                <div className="aspect-[3/4] flex items-center justify-center">
                  {capturing ? <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
                    : cap?.[k] ? <img src={cap[k]} alt={k === 'orig' ? 'Trang gốc' : 'Bản dịch'} className="w-full h-full object-contain bg-white" />
                    : <span className="text-[11px] text-slate-400 px-2 text-center">Không chụp được ảnh</span>}
                </div>
                <figcaption className="text-[11px] text-slate-500 text-center py-1 border-t border-slate-200 bg-white">{k === 'orig' ? 'Trang gốc' : 'Bản dịch'}</figcaption>
              </figure>
            ))}
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-700 mb-2">Lỗi gì? <span className="font-normal text-slate-400">(chọn một hoặc nhiều)</span></p>
            <div className="flex flex-wrap gap-1.5">
              {ISSUES.map(i => {
                const on = issues.includes(i.id);
                return (
                  <button key={i.id} type="button" onClick={() => toggle(i.id)} aria-pressed={on}
                    className={`h-8 px-3 rounded-full text-xs border transition inline-flex items-center gap-1 ${on ? 'bg-rose-600 border-rose-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'}`}>
                    {on && <Check className="w-3 h-3" />}{i.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700">Mô tả thêm <span className="font-normal text-slate-400">(không bắt buộc)</span></span>
            <textarea value={note} onChange={e => setNote(e.target.value.slice(0, 1000))} rows={3}
              placeholder="VD: đoạn thứ 2 dịch sai 'nodule' thành 'cục u'; bảng cuối trang bị mất cột…"
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-rose-200" />
          </label>

          <label className="flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3 cursor-pointer">
            <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-0.5 w-4 h-4 accent-amber-600 shrink-0" />
            <span className="text-xs text-amber-900 leading-relaxed">
              <ShieldAlert className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
              Ảnh và chữ của <b>trang {page}</b> (bản gốc và bản dịch) sẽ được gửi cho quản trị MedTran để sửa lỗi.
              Tôi xác nhận trang này <b>không chứa thông tin nhận dạng người bệnh</b> (họ tên, mã hồ sơ, ngày sinh…).
            </span>
          </label>
        </div>

        <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
          <button type="button" onClick={send} disabled={!canSend}
            className="h-10 px-5 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-40 inline-flex items-center gap-2">
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Flag className="w-4 h-4" />}Gửi báo lỗi
          </button>
        </div>
      </div>
    </div>
  );
}
