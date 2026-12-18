/**
 * v12.22: Dịch thử miễn phí (key Gemini của hệ thống, N trang/tài khoản).
 *  - TrialIntroModal: hiện 1 lần khi tài khoản mới / chưa có key mở ứng dụng.
 *  - TrialEndedModal: hiện khi dùng hết số trang dịch thử → hướng dẫn tự thêm key Gemini miễn phí.
 *  - v13 TrialRequestModal: xin thêm trang dịch thử cho riêng tài khoản này (quản trị duyệt).
 * Không bao giờ hiện số key hay thông tin key của hệ thống.
 */
import React from 'react';
import { X, Sparkles, KeyRound, Info, ShieldAlert, Check, Clock, Loader2, PlusCircle } from 'lucide-react';

interface Limits { normal: number; layout: number; summary: number }

function Shell({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  return (
    <div className="fixed inset-0 z-[125] flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92dvh] overflow-y-auto">
        <button type="button" onClick={onClose} aria-label="Đóng" className="absolute right-3 top-3 p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"><X className="w-4 h-4" /></button>
        {children}
      </div>
    </div>
  );
}

function LimitList({ l }: { l: Limits }) {
  return (
    <ul className="text-[13px] text-slate-700 space-y-1.5">
      <li className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /><span><b className="tabular-nums">{l.normal}</b> trang dịch thường mỗi ngày</span></li>
      <li className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /><span><b className="tabular-nums">{l.layout}</b> trang dịch giữ định dạng mỗi ngày</span></li>
      <li className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /><span><b className="tabular-nums">{l.summary}</b> trang tóm tắt mỗi ngày</span></li>
    </ul>
  );
}

const PRIVACY = 'Dịch thử chạy trên gói miễn phí của Google Gemini: Google có thể dùng nội dung gửi lên để cải thiện sản phẩm. Đừng dịch thử tài liệu có thông tin nhận dạng người bệnh.';

export function TrialIntroModal({ total, left, limits, onTry, onGuide }: { total: number; left: number; limits: Limits; onTry: () => void; onGuide: () => void }) {
  return (
    <Shell onClose={onTry} label="Dịch thử miễn phí">
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0"><Sparkles className="w-5 h-5" /></span>
          <div>
            <h3 className="text-base font-semibold text-slate-900">Dịch thử {total} trang miễn phí</h3>
            <p className="text-xs text-slate-500">Còn <b className="tabular-nums">{left}/{total}</b> trang · không cần cài đặt gì</p>
          </div>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed">
          Mở một file PDF và bấm dịch để xem MedTran làm việc thế nào. Sau {total} trang này, bạn thêm <b>key Gemini miễn phí của riêng mình</b> (khoảng 2 phút) để dùng tiếp mỗi ngày:
        </p>
        <LimitList l={limits} />
        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed flex gap-1.5"><ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />{PRIVACY}</p>
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
          <button type="button" onClick={onGuide} className="h-10 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"><KeyRound className="w-4 h-4" />Cài key của tôi</button>
          <button type="button" onClick={onTry} className="h-10 px-5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700">Dịch thử ngay</button>
        </div>
      </div>
    </Shell>
  );
}

export type TrialRequestState = { status: 'pending' | 'approved' | 'rejected'; pages?: number } | undefined;

export function TrialEndedModal({ total, limits, onClose, onGuide, onAddKey, request, onRequestMore }: { total: number; limits: Limits; onClose: () => void; onGuide: () => void; onAddKey: () => void; request?: TrialRequestState; onRequestMore?: () => void }) {
  return (
    <Shell onClose={onClose} label="Đã dùng hết lượt dịch thử">
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><KeyRound className="w-5 h-5" /></span>
          <div>
            <h3 className="text-base font-semibold text-slate-900">Bạn đã dùng hết {total} trang dịch thử</h3>
            <p className="text-xs text-slate-500">Thêm key Gemini miễn phí để dịch tiếp</p>
          </div>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed">
          Key Gemini lấy miễn phí ở Google AI Studio bằng Gmail cá nhân, mất khoảng 2 phút. Có key rồi, mỗi ngày bạn được:
        </p>
        <LimitList l={limits} />
        <p className="text-[11px] text-slate-500 flex gap-1.5"><Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />Key chỉ lưu trong tài khoản của bạn; quản trị viên cũng không đọc được.</p>
        {onRequestMore && (request?.status === 'pending'
          ? <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex gap-1.5"><Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />Yêu cầu thêm trang dịch thử của bạn đang chờ quản trị viên duyệt.</p>
          : <button type="button" onClick={onRequestMore} className="w-full text-left text-[12px] text-indigo-700 bg-indigo-50/60 border border-indigo-100 rounded-xl p-2.5 flex gap-1.5 hover:bg-indigo-50"><PlusCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" /><span>Chưa cài được key? <b>Xin thêm trang dịch thử</b> cho tài khoản của bạn.</span></button>)}
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
          <button type="button" onClick={onAddKey} className="h-10 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">Tôi đã có key</button>
          <button type="button" onClick={onGuide} className="h-10 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center justify-center gap-1.5"><Info className="w-4 h-4" />Xem hướng dẫn có ảnh</button>
        </div>
      </div>
    </Shell>
  );
}

const REASONS: Array<[string, string]> = [
  ['evaluate', 'Cần dịch thêm để đánh giá trước khi cài key'],
  ['key_trouble', 'Chưa cài được key Gemini'],
  ['urgent', 'Cần dịch gấp cho công việc hoặc học tập'],
  ['other', 'Lý do khác'],
];

/** v13: xin thêm trang dịch thử cho RIÊNG tài khoản này. Quản trị duyệt số trang thêm hoặc từ chối; kết quả về chuông thông báo. */
export function TrialRequestModal({ used, total, request, onClose, onSubmit, onGuide }: {
  used: number; total: number; request?: TrialRequestState; onClose: () => void;
  onSubmit: (reason: string, note: string) => Promise<void>; onGuide: () => void;
}) {
  const [reason, setReason] = React.useState('');
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const pending = request?.status === 'pending';
  const submit = async () => {
    setErr('');
    if (!reason) { setErr('Bạn chọn một lý do nhé.'); return; }
    if (reason === 'other' && note.trim().length < 3) { setErr('Bạn ghi ngắn lý do vào ô ghi chú nhé.'); return; }
    setBusy(true);
    try { await onSubmit(reason, note.trim()); }
    catch (e: any) { setErr(e?.message || 'Chưa gửi được yêu cầu. Bạn thử lại sau ít phút.'); }
    finally { setBusy(false); }
  };
  return (
    <Shell onClose={onClose} label="Xin thêm trang dịch thử">
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><PlusCircle className="w-5 h-5" /></span>
          <div>
            <h3 className="text-base font-semibold text-slate-900">Xin thêm trang dịch thử</h3>
            <p className="text-xs text-slate-500">Bạn đã dùng <b className="tabular-nums">{Math.min(used, total)}/{total}</b> trang · chỉ áp dụng cho tài khoản của bạn</p>
          </div>
        </div>
        {pending ? (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3 flex gap-2"><Clock className="w-4 h-4 shrink-0 mt-0.5" />Yêu cầu của bạn đang chờ quản trị viên duyệt. Kết quả sẽ hiện ở chuông thông báo.</p>
        ) : (
          <>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium text-slate-800 mb-1.5">Vì sao bạn cần thêm trang?</legend>
              {REASONS.map(([id, label]) => (
                <label key={id} className={`flex items-center gap-2.5 min-h-[40px] px-3 rounded-xl border cursor-pointer text-[13px] ${reason === id ? 'border-indigo-300 bg-indigo-50/60 text-slate-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                  <input type="radio" name="trial-reason" value={id} checked={reason === id} onChange={() => setReason(id)} className="accent-indigo-600" />
                  {label}
                </label>
              ))}
            </fieldset>
            <div>
              <label htmlFor="trial-note" className="text-sm font-medium text-slate-800">Ghi chú <span className="font-normal text-slate-400">{reason === 'other' ? '(bắt buộc)' : '(không bắt buộc)'}</span></label>
              <textarea id="trial-note" value={note} onChange={e => setNote(e.target.value.slice(0, 500))} rows={3}
                placeholder="Ví dụ: tài liệu bao nhiêu trang, cần trong bao lâu"
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none" />
              <div className="text-[11px] text-slate-400 text-right tabular-nums">{note.length}/500</div>
            </div>
            {request?.status === 'rejected' && <p className="text-[12px] text-slate-500">Yêu cầu trước chưa được duyệt; lý do nằm ở chuông thông báo. Bạn vẫn gửi lại được.</p>}
            {err && <p role="alert" className="text-[12px] text-rose-700">{err}</p>}
          </>
        )}
        <p className="text-[11px] text-slate-500 flex gap-1.5"><Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />Cách lâu dài là thêm key Gemini miễn phí của bạn, khoảng 2 phút.<button type="button" onClick={onGuide} className="text-indigo-700 font-medium hover:underline whitespace-nowrap">Xem hướng dẫn</button></p>
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">{pending ? 'Đóng' : 'Để sau'}</button>
          {!pending && (
            <button type="button" onClick={submit} disabled={busy} className="h-10 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60 inline-flex items-center justify-center gap-1.5">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}Gửi yêu cầu
            </button>
          )}
        </div>
      </div>
    </Shell>
  );
}
