/**
 * v12.22: Dịch thử miễn phí (key Gemini của hệ thống, N trang/tài khoản).
 *  - TrialIntroModal: hiện 1 lần khi tài khoản mới / chưa có key mở ứng dụng.
 *  - TrialEndedModal: hiện khi dùng hết số trang dịch thử → hướng dẫn tự thêm key Gemini miễn phí.
 * Không bao giờ hiện số key hay thông tin key của hệ thống.
 */
import React from 'react';
import { X, Sparkles, KeyRound, Info, ShieldAlert, Check } from 'lucide-react';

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

export function TrialEndedModal({ total, limits, onClose, onGuide, onAddKey }: { total: number; limits: Limits; onClose: () => void; onGuide: () => void; onAddKey: () => void }) {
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
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
          <button type="button" onClick={onAddKey} className="h-10 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">Tôi đã có key</button>
          <button type="button" onClick={onGuide} className="h-10 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center justify-center gap-1.5"><Info className="w-4 h-4" />Xem hướng dẫn có ảnh</button>
        </div>
      </div>
    </Shell>
  );
}
