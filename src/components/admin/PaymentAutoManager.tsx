/**
 * v12.7: Quản trị → Thanh toán tự động (SePay). Chỉ Quản trị viên chính.
 * Mặc định TẮT: chưa bật thì MedTran duyệt tay như cũ. Khoá API lưu ở payConfig/sepay (chỉ máy chủ đọc/ghi),
 * trang này nhận khoá qua /api/admin/payments để quản trị viên chính sao chép sang SePay.
 */
import React from 'react';
import { Loader2, CheckCircle2, Copy, Eye, EyeOff, KeyRound, Zap, FlaskConical, ExternalLink, RefreshCw, Power } from 'lucide-react';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Ev = { id: string; at: string | null; amount: number; gateway: string; content: string; outcome: string; outcomeLabel: string; note: string; email: string; codes: string[] };
type State = { enabled: boolean; autoApprove: boolean; apiKey: string; hasKey: boolean; accountNumber: string; webhookUrl: string; updatedAt?: string; updatedBy?: string; events: Ev[] };

const vnd = (n: number) => `${Math.round(n || 0).toLocaleString('vi-VN')}đ`;
const OUT_STYLE: Record<string, string> = {
  approved: 'bg-emerald-50 text-emerald-700', paid_waiting: 'bg-amber-50 text-amber-700', underpaid: 'bg-amber-50 text-amber-700',
  unmatched: 'bg-slate-100 text-slate-600', already: 'bg-slate-100 text-slate-600', ignored: 'bg-slate-100 text-slate-500', error: 'bg-rose-50 text-rose-700',
};

export const PaymentAutoManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string> }> = ({ showToast, getIdToken }) => {
  const [st, setSt] = React.useState<State | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [showKey, setShowKey] = React.useState(false);
  const [acc, setAcc] = React.useState('');
  const [sim, setSim] = React.useState({ content: '', amount: '' });
  const [simOut, setSimOut] = React.useState<any>(null);

  const call = React.useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const res = await fetch('/api/admin/payments', {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error || 'Máy chủ không phản hồi.');
    return j;
  }, [getIdToken]);

  const load = React.useCallback(() => call('GET').then((j: State) => { setSt(j); setAcc(j.accountNumber || ''); }).catch(e => showToast(e.message, 'error')), [call, showToast]);
  React.useEffect(() => { load(); }, [load]);

  const run = async (op: string, extra: any = {}, okMsg?: string) => {
    setBusy(op);
    try { const j = await call('POST', { op, ...extra }); if (j && 'webhookUrl' in j) setSt(j); if (okMsg) showToast(okMsg, 'success'); return j; }
    catch (e: any) { showToast(e.message, 'error'); return null; }
    finally { setBusy(null); }
  };
  const save = (patch: Partial<State>, msg: string) => st && run('save', { enabled: st.enabled, autoApprove: st.autoApprove, accountNumber: acc, ...patch }, msg);
  const copy = (t: string, what: string) => navigator.clipboard?.writeText(t).then(() => showToast(`Đã chép ${what}`, 'success')).catch(() => showToast('Không chép được, hãy chọn và sao chép tay.', 'error'));

  if (!st) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>;

  const step = (n: number, done: boolean, title: string, body: React.ReactNode) => (
    <li className="flex gap-3">
      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{done ? <CheckCircle2 className="w-4 h-4" /> : n}</span>
      <div className="min-w-0 pb-4 flex-1"><p className="text-sm font-medium text-slate-900">{title}</p><div className="mt-1 text-xs text-slate-600 leading-relaxed space-y-2">{body}</div></div>
    </li>
  );
  const field = (label: string, value: string, what: string, secret = false) => (
    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 h-9 max-w-full">
      <span className="text-[11px] text-slate-500 shrink-0">{label}</span>
      <code className="text-xs text-slate-800 truncate flex-1 min-w-0">{secret && !showKey ? '•'.repeat(24) : value}</code>
      {secret && <button type="button" onClick={() => setShowKey(v => !v)} aria-label={showKey ? 'Ẩn khoá' : 'Hiện khoá'} className="p-1 text-slate-400 hover:text-slate-700">{showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button>}
      <button type="button" onClick={() => copy(value, what)} aria-label={`Chép ${what}`} className="p-1 text-slate-400 hover:text-slate-700"><Copy className="w-3.5 h-3.5" /></button>
    </div>
  );

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Zap className="w-4 h-4 text-indigo-600" />Thanh toán tự động (SePay)</h3>
        <p className="mt-1 text-sm text-slate-600">Khi tiền về tài khoản với nội dung là mã chuyển khoản <code className="text-xs bg-slate-100 px-1 rounded">MT…</code> và đủ số tiền, MedTran tự nâng cấp tài khoản, báo cho người dùng và báo Telegram. Chưa bật thì vẫn duyệt tay như hiện nay.</p>
      </div>

      <div className={`rounded-xl border p-4 flex flex-wrap items-center gap-3 ${st.enabled ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-200 bg-slate-50'}`}>
        <Power className={`w-5 h-5 ${st.enabled ? 'text-emerald-600' : 'text-slate-400'}`} />
        <div className="flex-1 min-w-[180px]">
          <p className="text-sm font-medium text-slate-900">{st.enabled ? 'Đang bật' : 'Đang tắt'}{st.enabled && (st.autoApprove ? ' · tự duyệt' : ' · chỉ báo, duyệt tay')}</p>
          <p className="text-xs text-slate-500">{st.updatedAt ? `Cập nhật ${new Date(st.updatedAt).toLocaleString('vi-VN')} bởi ${st.updatedBy || '—'}` : 'Chưa cấu hình'}</p>
        </div>
        <button type="button" disabled={!!busy || (!st.enabled && !st.hasKey)} onClick={() => save({ enabled: !st.enabled }, st.enabled ? 'Đã tắt thanh toán tự động' : 'Đã bật thanh toán tự động')}
          className={`h-9 px-4 rounded-lg text-sm font-medium disabled:opacity-50 ${st.enabled ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
          {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : st.enabled ? 'Tắt' : 'Bật'}
        </button>
      </div>

      <section>
        <h4 className="text-sm font-semibold text-slate-900 mb-3">Hướng dẫn kết nối</h4>
        <ol>
          {step(1, false, 'Tạo tài khoản SePay và liên kết ngân hàng', <>
            <p>Vào <a href="https://my.sepay.vn/register" target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline inline-flex items-center gap-0.5">my.sepay.vn<ExternalLink className="w-3 h-3" /></a>, đăng ký, chọn gói (gói Free nếu đủ hạn mức), rồi <b>Ngân hàng → Thêm tài khoản</b>: chọn đúng ngân hàng và số tài khoản nhận tiền nâng cấp — phải trùng với số tài khoản ở <b>Gói &amp; bảng giá</b>.</p>
          </>)}
          {step(2, false, 'Khai báo cấu trúc mã thanh toán', <>
            <p>Trong SePay: <b>Cấu hình chung → Cấu trúc mã thanh toán</b>, thêm tiền tố <code className="bg-slate-100 px-1 rounded">MT</code>, phần sau gồm <b>6 ký tự</b> chữ và số. SePay sẽ tách mã MT… ra khỏi nội dung chuyển khoản.</p>
          </>)}
          {step(3, st.hasKey, 'Tạo khoá API ở MedTran', <>
            {st.hasKey ? field('Khoá', st.apiKey, 'khoá API', true) : <p>Chưa có khoá.</p>}
            <button type="button" disabled={!!busy} onClick={() => { if (!st.hasKey || window.confirm('Tạo khoá mới? Khoá cũ hết hiệu lực ngay, phải dán khoá mới vào SePay.')) run('genKey', {}, 'Đã tạo khoá API mới'); }}
              className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
              {busy === 'genKey' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}{st.hasKey ? 'Tạo khoá mới' : 'Tạo khoá API'}
            </button>
            <p className="text-slate-500">Khoá chỉ dùng để SePay chứng minh với MedTran; không ai khác được xem. Lộ khoá thì bấm "Tạo khoá mới".</p>
          </>)}
          {step(4, false, 'Thêm webhook trong SePay', <>
            <p><b>Tích hợp Webhook → Thêm webhook</b>, điền:</p>
            {field('Gọi đến URL', st.webhookUrl, 'địa chỉ webhook')}
            <ul className="list-disc pl-4 space-y-0.5">
              <li>Sự kiện / Loại giao dịch: <b>Có tiền vào</b></li>
              <li>Tài khoản ngân hàng: tài khoản nhận tiền nâng cấp</li>
              <li>Bật <b>Chỉ gửi khi có mã thanh toán</b> (giao dịch khác không bị gửi sang MedTran)</li>
              <li>Kiểu chứng thực: <b>API Key</b>, dán khoá ở bước 3</li>
              <li>Request Content type: <b>application/json</b>; bật gửi lại khi lỗi</li>
            </ul>
            <p>Lưu xong, bấm <b>Gửi thử</b> trong SePay: giao dịch thử sẽ hiện ở bảng "Giao dịch gần đây" bên dưới với kết quả "Không khớp mã" — nghĩa là kết nối đã thông.</p>
          </>)}
          {step(5, st.enabled, 'Bật ở MedTran', <>
            <div className="flex flex-wrap items-center gap-2">
              <input value={acc} onChange={e => setAcc(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" placeholder="Số tài khoản nhận (không bắt buộc)"
                className="h-9 px-3 rounded-lg border border-slate-300 text-sm w-64 max-w-full" />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={st.autoApprove} onChange={e => setSt({ ...st, autoApprove: e.target.checked })} />Tự duyệt khi đủ tiền
              </label>
              <button type="button" disabled={!!busy} onClick={() => save({}, 'Đã lưu')} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50">Lưu</button>
            </div>
            <p className="text-slate-500">Nhập số tài khoản thì MedTran chỉ nhận giao dịch của tài khoản đó. Bỏ "Tự duyệt" nếu muốn SePay chỉ báo tiền về, anh vẫn bấm Duyệt (trong app hoặc Telegram).</p>
            <p>Sau đó bấm <b>Bật</b> ở khung trạng thái phía trên.</p>
          </>)}
        </ol>
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
          Trường hợp không tự duyệt: chuyển <b>thiếu tiền</b>, <b>sai hoặc thiếu mã</b>, mã của yêu cầu <b>đã xử lý</b>. Các trường hợp này đều báo Telegram kèm nút Duyệt/Từ chối để anh xem tay. Chuyển thừa vẫn duyệt.
        </div>
      </section>

      <section>
        <h4 className="text-sm font-semibold text-slate-900 mb-2 flex items-center gap-2"><FlaskConical className="w-4 h-4 text-slate-500" />Thử khớp mã (không duyệt, không ghi gì)</h4>
        <div className="flex flex-wrap gap-2">
          <input value={sim.content} onChange={e => setSim({ ...sim, content: e.target.value })} placeholder="Nội dung chuyển khoản, ví dụ MTK7Q2XP" className="h-9 px-3 rounded-lg border border-slate-300 text-sm flex-1 min-w-[200px]" />
          <input value={sim.amount} onChange={e => setSim({ ...sim, amount: e.target.value.replace(/[^\d]/g, '') })} inputMode="numeric" placeholder="Số tiền" className="h-9 px-3 rounded-lg border border-slate-300 text-sm w-32" />
          <button type="button" disabled={!!busy || !sim.content} onClick={async () => { const j = await run('simulate', { content: sim.content, amount: Number(sim.amount || 0) }); if (j) setSimOut(j); }}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">{busy === 'simulate' ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Thử'}</button>
        </div>
        {simOut && <p className="mt-2 text-xs text-slate-700"><span className={`px-1.5 py-0.5 rounded ${OUT_STYLE[simOut.outcome] || 'bg-slate-100'}`}>{simOut.label}</span>{simOut.email && <> · {simOut.email} · cần {vnd(simOut.due)}</>}{simOut.note && <> · {simOut.note}</>}</p>}
      </section>

      <section>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-semibold text-slate-900">Giao dịch gần đây</h4>
          <button type="button" onClick={() => load()} className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
        </div>
        {st.events.length === 0 ? <p className="text-xs text-slate-500">Chưa có giao dịch nào từ SePay.</p> : (
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {st.events.map(e => (
              <li key={e.id} className="px-3 py-2.5 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-slate-900 tabular-nums w-24">{vnd(e.amount)}</span>
                <span className={`px-1.5 py-0.5 rounded ${OUT_STYLE[e.outcome] || 'bg-slate-100 text-slate-600'}`}>{e.outcomeLabel}</span>
                <span className="text-slate-600 truncate flex-1 min-w-[140px]">{e.email || e.content}</span>
                <span className="text-slate-400 tabular-nums">{e.at ? new Date(e.at).toLocaleString('vi-VN') : ''}</span>
                {e.note && <span className="basis-full text-slate-500">{e.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
