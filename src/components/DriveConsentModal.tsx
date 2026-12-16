/**
 * v12.10: hỏi quyền Google Drive ĐÚNG LÚC — chỉ khi người dùng chọn lưu tài liệu (hoặc mở tài liệu đã lưu trên Drive).
 * Đăng nhập không xin quyền Drive nữa: khách chỉ muốn thử thì mở PDF trên máy, không tải lên đâu cả.
 * Nút "Kết nối Google Drive" gọi cửa sổ Google ngay trong cú bấm (trình duyệt không chặn cửa sổ bật lên).
 */
import React, { useState } from 'react';
import { HardDrive, ShieldCheck, FolderOpen, Loader2, X, Laptop } from 'lucide-react';
import { connectGoogleDrive } from '../services/googleDriveService';

export type DriveConsentReason = 'save' | 'open' | 'share' | 'receive';

const TITLE: Record<DriveConsentReason, string> = {
  save: 'Lưu tài liệu lên Google Drive',
  open: 'Mở tài liệu đã lưu trên Google Drive',
  share: 'Chia sẻ tài liệu qua Google Drive',
  receive: 'Nhận tài liệu được chia sẻ',
};
const LEAD: Record<DriveConsentReason, string> = {
  save: 'Tệp PDF sẽ được lưu vào thư mục MedTran trên Google Drive của bạn, để mở lại trên máy khác và chia sẻ cho đồng nghiệp.',
  open: 'Tài liệu này được lưu trên Google Drive của bạn. MedTran cần quyền Drive để mở lại tệp.',
  share: 'Để người nhận mở được tệp, MedTran cần cấp quyền xem tệp trên Google Drive của bạn.',
  receive: 'Bản sao tài liệu sẽ được lưu vào thư mục MedTran trên Google Drive của bạn, kèm toàn bộ bản dịch.',
};

export const DriveConsentModal: React.FC<{ reason: DriveConsentReason; onDone: (ok: boolean) => void }> = ({ reason, onDone }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const connect = async () => {
    setBusy(true); setErr(null);
    try { await connectGoogleDrive(); onDone(true); }
    catch (e: any) { setErr(e?.message || 'Chưa kết nối được Google Drive.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="drive-consent-title">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => !busy && onDone(false)} />
      <div className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-y-auto max-h-[90dvh]">
        <button type="button" aria-label="Đóng" onClick={() => onDone(false)} disabled={busy} className="absolute top-3 right-3 p-2 rounded-full hover:bg-slate-100 text-slate-400"><X className="w-5 h-5" /></button>
        <div className="p-6 pb-4">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 flex items-center justify-center mb-3"><HardDrive className="w-5 h-5 text-indigo-600" /></div>
          <h3 id="drive-consent-title" className="text-lg font-semibold text-slate-900">{TITLE[reason]}</h3>
          <p className="mt-1 text-sm text-slate-600 leading-relaxed">{LEAD[reason]}</p>
          <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
            <li className="flex gap-2.5"><ShieldCheck className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" /><span><b>Quyền hẹp nhất của Google:</b> MedTran chỉ thấy các tệp do MedTran tạo hoặc bạn tự chọn, không đọc được tệp khác trong Drive.</span></li>
            <li className="flex gap-2.5"><FolderOpen className="w-4 h-4 mt-0.5 text-amber-600 shrink-0" /><span>Tệp nằm trong Drive của <b>chính bạn</b>, thư mục <b>MedTran</b>. Bạn xoá được bất cứ lúc nào.</span></li>
            {reason === 'save' && <li className="flex gap-2.5"><Laptop className="w-4 h-4 mt-0.5 text-slate-500 shrink-0" /><span>Chỉ muốn dịch thử? Bấm <b>Để sau</b>: tài liệu vẫn mở và dịch bình thường trên máy này.</span></li>}
          </ul>
          {err && <p className="mt-4 p-3 rounded-xl bg-rose-50 text-rose-700 text-xs leading-relaxed">{err}</p>}
        </div>
        <div className="px-6 pb-6 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
          <button type="button" onClick={() => onDone(false)} disabled={busy} className="h-11 px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50">Để sau</button>
          <button type="button" onClick={connect} disabled={busy} className="h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <HardDrive className="w-4 h-4" />}{busy ? 'Đang chờ Google…' : 'Kết nối Google Drive'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DriveConsentModal;
