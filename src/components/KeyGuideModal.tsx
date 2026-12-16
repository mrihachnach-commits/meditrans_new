/**
 * v12.21.4: Hướng dẫn lấy key Google Gemini miễn phí, từng bước, có ảnh thực tế.
 * Ảnh đặt tại public/huong-dan/key-gemini/{may-tinh|dien-thoai}-{1..5}.webp — thiếu ảnh thì bước đó chỉ hiện chữ.
 */
import React from 'react';
import { X, Info, Monitor, Smartphone, ExternalLink, Copy, Check, AlertTriangle, ShieldAlert, KeyRound } from 'lucide-react';

type Device = 'may-tinh' | 'dien-thoai';
interface Step { title: string; body: React.ReactNode; img?: string; alt: string }

const AISTUDIO = 'https://aistudio.google.com/apikey';

function StepImage({ src, alt }: { src: string; alt: string }) {
  const [ok, setOk] = React.useState(true);
  if (!ok) return null;
  return (
    <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setOk(false)}
      className="mt-2 w-full rounded-xl border border-slate-200 shadow-sm bg-slate-50" />
  );
}

export function KeyGuideModal({ level, onClose, onAddKey }: { level: number; onClose: () => void; onAddKey: () => void }) {
  const [device, setDevice] = React.useState<Device>(() => (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'dien-thoai' : 'may-tinh'));
  const [copied, setCopied] = React.useState(false);
  const phone = device === 'dien-thoai';
  const img = (n: number) => `/huong-dan/key-gemini/${device}-${n}.webp?v=1`;

  const steps: Step[] = [
    {
      title: 'Mở trang lấy key của Google',
      alt: 'Trang API Keys của Google AI Studio',
      body: <>
        Mở <a href={AISTUDIO} target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-semibold hover:underline inline-flex items-center gap-0.5">aistudio.google.com/apikey<ExternalLink className="w-3 h-3" /></a>{' '}
        {phone ? 'bằng Chrome hoặc Safari trên điện thoại' : 'trong trình duyệt'} và đăng nhập <b>Gmail cá nhân</b> (Gmail của cơ quan có thể bị chặn tạo key).
        <button type="button" onClick={() => { void navigator.clipboard?.writeText(AISTUDIO).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}
          className="ml-1.5 inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 align-middle">
          {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}{copied ? 'Đã chép địa chỉ' : 'Chép địa chỉ'}
        </button>
      </>,
    },
    {
      title: 'Đồng ý điều khoản (chỉ lần đầu)',
      alt: 'Hộp đồng ý điều khoản của Google AI Studio',
      body: <>Lần đầu vào, Google hỏi đồng ý điều khoản: tích ô đồng ý rồi bấm <b>Continue</b> (Tiếp tục). Với người mới, Google <b>tự tạo sẵn 1 project và 1 key</b> — nếu thấy key trong danh sách thì sang ngay bước 4.</>,
    },
    {
      title: 'Bấm "Create API key" (Tạo khoá API)',
      alt: 'Nút Create API key và hộp chọn project',
      body: <>Nếu danh sách còn trống: bấm <b>Create API key</b>{phone ? ' (có thể phải kéo xuống hoặc mở menu ☰ → API keys)' : ' ở góc trên bên phải'}. Hộp chọn project hiện ra: chọn project có sẵn hoặc <b>Create project</b> (đặt tên gì cũng được, VD "MedTran"), rồi bấm <b>Create key</b>.</>,
    },
    {
      title: 'Sao chép key',
      alt: 'Nút sao chép key trong Google AI Studio',
      body: <>Bấm vào key vừa tạo, rồi bấm biểu tượng <b>Copy</b> (hai ô vuông chồng nhau). Key là một chuỗi dài bắt đầu bằng <span className="font-mono bg-slate-100 px-1 rounded">AIza…</span> hoặc <span className="font-mono bg-slate-100 px-1 rounded">AQ.…</span>{phone ? '. Trên điện thoại, đợi hiện chữ "Copied" rồi mới chuyển ứng dụng.' : '.'}</>,
    },
    {
      title: 'Dán vào MedTran và lưu',
      alt: 'Ô thêm key trong Kho API Key của MedTran',
      body: <>Quay lại MedTran → <b>Kho API Key</b> → <b>Thêm Key mới</b> → dán key vào ô (giữ ngón tay trên ô → Dán, nếu dùng điện thoại). Bấm <b>Dịch thử 1 đoạn</b>: thấy chữ <b>OK</b> màu xanh là key dùng được, rồi bấm <b>Lưu vào Vault</b>.</>,
    },
  ];

  return (
    <div className="fixed inset-0 z-[160] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/60 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="key-guide-title">
        <div className="flex items-start justify-between gap-3 p-5 pb-3 border-b border-slate-100">
          <div className="min-w-0">
            <h3 id="key-guide-title" className="font-semibold text-slate-900 text-base flex items-center gap-2"><Info className="w-5 h-5 text-emerald-600" /> Lấy key Gemini miễn phí (khoảng 3 phút)</h3>
            <p className="text-xs text-slate-500 mt-0.5">Key là "chìa khoá" để MedTran gọi AI của Google dịch tài liệu cho bạn. Miễn phí, chỉ cần tài khoản Gmail.</p>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="p-1.5 hover:bg-slate-100 rounded-full text-slate-400 shrink-0"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl" role="tablist" aria-label="Thiết bị">
            {([['may-tinh', 'Máy tính', Monitor], ['dien-thoai', 'Điện thoại', Smartphone]] as const).map(([id, label, Icon]) => (
              <button key={id} role="tab" aria-selected={device === id} onClick={() => setDevice(id)}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${device === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
                <Icon className="w-3.5 h-3.5" />{label}
              </button>
            ))}
          </div>

          <ol className="space-y-4">
            {steps.map((st, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-7 h-7 rounded-full bg-emerald-600 text-white text-sm font-semibold flex items-center justify-center shrink-0">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">{st.title}</p>
                  <p className="text-[13px] text-slate-700 leading-relaxed mt-0.5">{st.body}</p>
                  <StepImage src={img(i + 1)} alt={`Bước ${i + 1}: ${st.alt}`} />
                </div>
              </li>
            ))}
          </ol>

          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2 text-[12.5px] text-amber-900">
            <p className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" />Gặp lỗi khi thêm key?</p>
            <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
              <li><b>"Key không hợp lệ" / bị từ chối:</b> thường do chép thiếu ký tự — sao chép lại bằng nút Copy, không bôi đen bằng tay. Key tạo đã lâu có nhãn <b>Unrestricted</b>: trong AI Studio di chuột (hoặc chạm) vào nhãn → <b>Add restrictions</b> → <b>Restrict to Gemini API only</b> → <b>Restrict key</b>, vì Google đã ngừng nhận key cũ chưa giới hạn.</li>
              <li><b>"You do not have permission to create a key":</b> Gmail của cơ quan bị giới hạn — dùng Gmail cá nhân, hoặc tạo project mới không thuộc tổ chức.</li>
              <li><b>"Hết lượt" / 429:</b> gói miễn phí giới hạn số lần gọi mỗi phút và mỗi ngày (tính chung cho cả project). Chờ một lát, hoặc sang ngày mới (Google đặt lại vào khoảng 14–15 giờ chiều giờ Việt Nam).</li>
              <li><b>Dịch thử báo lỗi mạng:</b> thử lại sau vài giây; vẫn lỗi thì tải lại trang.</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-[12px] text-slate-600 leading-relaxed">
            <p className="flex items-start gap-1.5"><ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" /><span><b>Bảo mật:</b> key lưu trong kho riêng của bạn, luôn hiện dạng che (••••1234); quản trị viên cũng không xem được. Không gửi key cho người khác — ai có key là dùng được lượt của bạn.</span></p>
            <p className="flex items-start gap-1.5"><Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" /><span><b>Dữ liệu:</b> với gói miễn phí, Google có thể dùng nội dung gửi lên để cải thiện AI. Hãy xoá tên, mã bệnh nhân… trước khi dịch tài liệu có thông tin người bệnh.</span></p>
            <p className="flex items-start gap-1.5"><KeyRound className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" /><span>
              {level <= 2 ? <><b>Level {level}:</b> dùng 1 key Gemini miễn phí{level === 1 ? ', giới hạn số trang mỗi ngày' : ''}. Nâng lên Level 3 để thêm nhiều key, tự đảo key khi một key hết lượt.</>
                : <><b>Level 3:</b> thêm được nhiều key Gemini (mỗi key ở một project riêng mới có hạn mức riêng); MedTran tự đảo sang key khác khi một key hết lượt.</>}
            </span></p>
          </div>
        </div>

        <div className="p-4 border-t border-slate-100 flex justify-between gap-2">
          <a href={AISTUDIO} target="_blank" rel="noopener noreferrer" className="h-10 px-4 rounded-xl border border-slate-200 text-sm text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"><ExternalLink className="w-4 h-4" /><span className="sm:hidden">Mở AI Studio</span><span className="hidden sm:inline">Mở Google AI Studio</span></a>
          <button onClick={() => { onClose(); onAddKey(); }} className="h-10 px-4 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700"><span className="sm:hidden">Thêm key ngay</span><span className="hidden sm:inline">Tôi đã có key — Thêm ngay</span></button>
        </div>
      </div>
    </div>
  );
}
