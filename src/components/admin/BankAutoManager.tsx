/**
 * v18: Quản trị → Ngân hàng tự động (thay "Thanh toán tự động" v12.7). Chỉ Quản trị viên chính.
 * Hai nguồn báo tiền về, bật/tắt riêng, cùng một cách đối soát và duyệt đơn:
 *   - MB Bank: máy chủ tự đăng nhập internet banking MB (tên đăng nhập/mật khẩu ở biến môi trường Vercel) và đọc giao dịch
 *   - SePay: SePay gọi webhook mỗi khi có tiền vào (khoá API ở biến môi trường SEPAY_API_KEY hoặc tạo trong app)
 * Trang này KHÔNG bao giờ nhận mật khẩu, tên đăng nhập hay số tài khoản đầy đủ từ máy chủ.
 */
import React from 'react';
import { Loader2, CheckCircle2, Copy, Zap, FlaskConical, ExternalLink, RefreshCw, Power, Landmark, AlertTriangle, XCircle, KeyRound, Search } from 'lucide-react';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Ev = { id: string; at: string | null; provider: 'sepay' | 'mbbank'; providerLabel: string; amount: number; gateway: string; content: string; outcome: string; outcomeLabel: string; note: string; email: string; codes: string[] };
type Sepay = { enabled: boolean; autoApprove: boolean; accountNumber: string; hasKey: boolean; keySource: 'env' | 'app' | 'none'; webhookUrl: string; updatedAt?: string; updatedBy?: string };
type Mb = {
  enabled: boolean; autoApprove: boolean; updatedAt?: string; updatedBy?: string; authBlock: { at: string; code: string; message: string } | null;
  hasUsername: boolean; hasPassword: boolean; accountTail: string; accountFromEnv: boolean; hasCronSecret: boolean; cronUrl: string;
  lastRunAt: string | null; lastOk: boolean; lastError: string; lastReason: string; lastCounts: { credits: number; candidates: number; approved: number; unmatched: number; others: number } | null;
};
type State = { sepay: Sepay; mbbank: Mb; events: Ev[] };
export type BankTab = 'overview' | 'mbbank' | 'sepay';

const vnd = (n: number) => `${Math.round(n || 0).toLocaleString('vi-VN')}đ`;
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN') : '');
const OUT_STYLE: Record<string, string> = {
  approved: 'bg-emerald-50 text-emerald-700', paid_waiting: 'bg-amber-50 text-amber-700', underpaid: 'bg-amber-50 text-amber-700', disabled: 'bg-amber-50 text-amber-700',
  unmatched: 'bg-slate-100 text-slate-600', already: 'bg-slate-100 text-slate-600', ignored: 'bg-slate-100 text-slate-500', error: 'bg-rose-50 text-rose-700',
};
const REASON: Record<string, string> = { user: 'khách chờ sau chuyển khoản', admin: 'Kiểm tra ngay', cron: 'hẹn giờ' };

export const BankAutoManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; tab: BankTab; onTab: (t: BankTab) => void }> = ({ showToast, getIdToken, tab, onTab }) => {
  const [st, setSt] = React.useState<State | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [acc, setAcc] = React.useState('');
  const [newKey, setNewKey] = React.useState('');
  const [sim, setSim] = React.useState({ content: '', amount: '' });
  const [simOut, setSimOut] = React.useState<any>(null);
  const [check, setCheck] = React.useState<any>(null);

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

  const apply = (j: any) => { if (j?.sepay && j?.mbbank) { setSt({ sepay: j.sepay, mbbank: j.mbbank, events: j.events || [] }); setAcc(j.sepay.accountNumber || ''); } };
  const load = React.useCallback(() => call('GET').then(apply).catch(e => showToast(e.message, 'error')), [call, showToast]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { load(); }, [load]);

  const run = async (op: string, extra: any = {}, okMsg?: string) => {
    setBusy(op);
    try { const j = await call('POST', { op, ...extra }); apply(j); if (okMsg) showToast(okMsg, 'success'); return j; }
    catch (e: any) { showToast(e.message, 'error'); return null; }
    finally { setBusy(null); }
  };
  const copy = (t: string, what: string) => navigator.clipboard?.writeText(t).then(() => showToast(`Đã chép ${what}`, 'success')).catch(() => showToast('Không chép được, hãy chọn và sao chép tay.', 'error'));

  if (!st) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>;
  const { sepay, mbbank: mb } = st;
  const mbReady = mb.hasUsername && mb.hasPassword && !!mb.accountTail;

  const saveMb = (patch: Partial<Mb>, msg: string) => run('mbSave', { enabled: mb.enabled, autoApprove: mb.autoApprove, ...patch }, msg);
  const saveSepay = (patch: Partial<Sepay>, msg: string) => run('sepaySave', { enabled: sepay.enabled, autoApprove: sepay.autoApprove, accountNumber: acc, ...patch }, msg);
  const checkNow = async () => { const j = await run('mbCheck'); if (j?.check) setCheck(j.check); };

  const step = (n: number, done: boolean, title: string, body: React.ReactNode) => (
    <li className="flex gap-3">
      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{done ? <CheckCircle2 className="w-4 h-4" /> : n}</span>
      <div className="min-w-0 pb-4 flex-1"><p className="text-sm font-medium text-slate-900">{title}</p><div className="mt-1 text-xs text-slate-600 leading-relaxed space-y-2">{body}</div></div>
    </li>
  );
  const field = (label: string, value: string, what: string) => (
    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 h-9 max-w-full">
      <span className="text-[11px] text-slate-500 shrink-0">{label}</span>
      <code className="text-xs text-slate-800 truncate flex-1 min-w-0">{value}</code>
      <button type="button" onClick={() => copy(value, what)} aria-label={`Chép ${what}`} className="p-1 text-slate-400 hover:text-slate-700"><Copy className="w-3.5 h-3.5" /></button>
    </div>
  );
  const envRow = (name: string, ok: boolean, note: string) => (
    <li className="flex items-center gap-2">
      {ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 text-slate-300 shrink-0" />}
      <code className="text-[11px] bg-slate-100 px-1.5 py-0.5 rounded text-slate-800">{name}</code>
      <span className="text-slate-500">{note}</span>
    </li>
  );

  /* ---------- thẻ một nguồn (dùng ở Tổng quan) ---------- */
  const sourceCard = (p: 'mbbank' | 'sepay') => {
    const on = p === 'mbbank' ? mb.enabled : sepay.enabled;
    const auto = p === 'mbbank' ? mb.autoApprove : sepay.autoApprove;
    const canOn = p === 'mbbank' ? mbReady : sepay.hasKey;
    const blocked = p === 'mbbank' && !!mb.authBlock;
    const sub = p === 'mbbank'
      ? (blocked ? `Tạm dừng: MB từ chối đăng nhập (${mb.authBlock!.code})` : !mbReady ? 'Chưa đặt tài khoản MB trên Vercel' : mb.lastRunAt ? `Đọc lần cuối ${when(mb.lastRunAt)}${mb.lastOk ? '' : ' · lỗi'}` : 'Chưa đọc lần nào')
      : (!sepay.hasKey ? 'Chưa có khoá API' : `Khoá ${sepay.keySource === 'env' ? 'ở biến môi trường' : 'tạo trong app'}`);
    return (
      <div className={`rounded-xl border p-4 ${blocked ? 'border-rose-200 bg-rose-50/60' : on ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-200 bg-white'}`}>
        <div className="flex items-start gap-3">
          <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${on ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{p === 'mbbank' ? <Landmark className="w-4 h-4" /> : <Zap className="w-4 h-4" />}</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900">{p === 'mbbank' ? 'MB Bank' : 'SePay'}</p>
            <p className="text-xs text-slate-600">{on ? (auto ? 'Đang bật · tự duyệt' : 'Đang bật · chỉ báo, duyệt tay') : 'Đang tắt'}</p>
            <p className={`text-xs mt-0.5 ${blocked ? 'text-rose-700' : 'text-slate-500'}`}>{sub}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={!!busy || (!on && !canOn)}
            onClick={() => p === 'mbbank' ? saveMb({ enabled: !on }, on ? 'Đã tắt MB Bank tự động' : 'Đã bật MB Bank tự động') : saveSepay({ enabled: !on }, on ? 'Đã tắt SePay' : 'Đã bật SePay')}
            className={`h-9 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50 ${on ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
            {busy === (p === 'mbbank' ? 'mbSave' : 'sepaySave') ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}{on ? 'Tắt' : 'Bật'}
          </button>
          <button type="button" onClick={() => onTab(p)} className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50">Cài đặt</button>
          {p === 'mbbank' && mb.enabled && !blocked && (
            <button type="button" disabled={!!busy} onClick={checkNow} className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
              {busy === 'mbCheck' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}Kiểm tra ngay
            </button>
          )}
        </div>
        {!on && !canOn && <p className="mt-2 text-[11px] text-slate-500">{p === 'mbbank' ? 'Đặt tài khoản MB trên Vercel trước (xem Cài đặt).' : 'Đặt khoá API trước (xem Cài đặt).'}</p>}
      </div>
    );
  };

  const checkLine = check && (
    <p className="text-xs text-slate-700 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
      {check.ran && !check.why
        ? `Đã đọc MB: ${check.credits} giao dịch tiền vào mới, ${check.candidates} giao dịch liên quan đơn hàng, tự duyệt ${check.approved}, cần xem tay ${check.unmatched}.`
        : check.message || 'Chưa đọc được.'}
    </p>
  );

  const events = (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-sm font-semibold text-slate-900">Giao dịch gần đây</h4>
        <button type="button" onClick={() => load()} className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
      </div>
      {st.events.length === 0 ? <p className="text-xs text-slate-500">Chưa có giao dịch nào. Chỉ giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ mới hiện ở đây.</p> : (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {st.events.map(e => (
            <li key={e.id} className="px-3 py-2.5 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium text-slate-900 tabular-nums w-24">{vnd(e.amount)}</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">{e.providerLabel}</span>
              <span className={`px-1.5 py-0.5 rounded ${OUT_STYLE[e.outcome] || 'bg-slate-100 text-slate-600'}`}>{e.outcomeLabel}</span>
              <span className="text-slate-600 truncate flex-1 min-w-[140px]">{e.email || e.content}</span>
              <span className="text-slate-400 tabular-nums">{when(e.at)}</span>
              {e.note && <span className="basis-full text-slate-500">{e.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="space-y-6 max-w-3xl">
      {tab === 'overview' && (<>
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Landmark className="w-4 h-4 text-indigo-600" />Ngân hàng tự động</h3>
          <p className="mt-1 text-sm text-slate-600">Tiền về tài khoản với nội dung là mã chuyển khoản <code className="text-xs bg-slate-100 px-1 rounded">MT…</code> và đủ số tiền thì MedTran tự nâng cấp, báo người dùng và báo Telegram. Bật một hoặc cả hai nguồn; mỗi giao dịch chỉ được tính một lần. Đang tắt cả hai thì vẫn duyệt tay như cũ.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">{sourceCard('mbbank')}{sourceCard('sepay')}</div>
        {checkLine}
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
          Không tự duyệt khi chuyển <b>thiếu tiền</b> (chuyển bù sau sẽ được cộng dồn), <b>sai hoặc thiếu mã</b>, hoặc mã của đơn <b>đã xử lý</b>. Các trường hợp này đều báo Telegram kèm nút Duyệt/Từ chối. Chuyển thừa vẫn duyệt.
        </div>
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
        {events}
      </>)}

      {tab === 'mbbank' && (<>
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Landmark className="w-4 h-4 text-indigo-600" />MB Bank (miễn phí)</h3>
          <p className="mt-1 text-sm text-slate-600">Máy chủ MedTran đăng nhập internet banking MB bằng tài khoản của anh, đọc lịch sử tiền vào và đối soát mã chuyển khoản. Không mất phí giao dịch. Chỉ đọc, không có chức năng chuyển tiền.</p>
        </div>

        {mb.authBlock && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4" />Đang tạm dừng: MB từ chối đăng nhập ({mb.authBlock.code})</p>
            <p className="mt-1 text-xs">{mb.authBlock.message} · {when(mb.authBlock.at)}. MedTran dừng hẳn để MB không khoá tài khoản vì đăng nhập sai nhiều lần. Kiểm tra tên đăng nhập, mật khẩu trên Vercel (đổi xong phải Redeploy) và thử đăng nhập trên trang MB, rồi bấm Thử lại.</p>
            <button type="button" disabled={!!busy} onClick={() => run('mbUnblock', {}, 'Đã bỏ tạm dừng')} className="mt-2 h-8 px-3 rounded-lg bg-white border border-rose-300 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50">{busy === 'mbUnblock' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Thử lại'}</button>
          </div>
        )}

        <ol>
          {step(1, mbReady, 'Đặt tài khoản MB trên Vercel', <>
            <p>Vercel → dự án MedTran → <b>Settings → Environment Variables</b>, thêm (môi trường Production):</p>
            <ul className="space-y-1.5">
              {envRow('MBBANK_USERNAME', mb.hasUsername, 'tên đăng nhập MB (thường là số điện thoại)')}
              {envRow('MBBANK_PASSWORD', mb.hasPassword, 'mật khẩu đăng nhập MB')}
              {envRow('MBBANK_ACCOUNT_NO', mb.accountFromEnv, mb.accountTail ? `tài khoản nhận …${mb.accountTail}${mb.accountFromEnv ? '' : ' (đang lấy ở Gói & bảng giá)'}` : 'số tài khoản nhận tiền (bỏ trống thì lấy ở Gói & bảng giá)')}
            </ul>
            <p>Lưu xong vào <b>Deployments</b>, bấm <b>Redeploy</b> bản mới nhất để máy chủ nhận. Mật khẩu chỉ nằm trên Vercel, không lưu trong MedTran, không hiện ở trang này.</p>
          </>)}
          {step(2, mb.enabled, 'Bật MB Bank', <>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={mb.autoApprove} onChange={e => saveMb({ autoApprove: e.target.checked }, e.target.checked ? 'Đã bật tự duyệt' : 'Đã chuyển sang chỉ báo')} />Tự duyệt khi đủ tiền
              </label>
              <button type="button" disabled={!!busy || (!mb.enabled && !mbReady)} onClick={() => saveMb({ enabled: !mb.enabled }, mb.enabled ? 'Đã tắt MB Bank tự động' : 'Đã bật MB Bank tự động')}
                className={`h-9 px-4 rounded-lg text-sm font-medium disabled:opacity-50 ${mb.enabled ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
                {busy === 'mbSave' ? <Loader2 className="w-4 h-4 animate-spin" /> : mb.enabled ? 'Tắt' : 'Bật'}
              </button>
              {mb.enabled && !mb.authBlock && (
                <button type="button" disabled={!!busy} onClick={checkNow} className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
                  {busy === 'mbCheck' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}Kiểm tra ngay
                </button>
              )}
            </div>
            <p>Lần bật đầu chỉ xét giao dịch từ lúc bật trở đi. Bấm <b>Kiểm tra ngay</b> để thử đăng nhập: thấy dòng "Đã đọc MB…" là chạy được.</p>
            {checkLine}
            {mb.lastRunAt && <p className="text-slate-500">Đọc lần cuối {when(mb.lastRunAt)} ({REASON[mb.lastReason] || mb.lastReason}){mb.lastOk ? ' · thành công' : ` · lỗi: ${mb.lastError}`}</p>}
          </>)}
          {step(3, mb.hasCronSecret, 'Khi nào MedTran đọc MB', <>
            <p>Không có đơn nào đang chờ tiền thì MedTran <b>không đăng nhập MB</b>. Khi khách bấm "Tôi đã chuyển khoản", trang của khách nhờ máy chủ đọc MB khoảng 15 giây một lần trong 10 phút, các lần đọc cách nhau ít nhất 20 giây. Thường khách được nâng cấp sau vài chục giây.</p>
            <p>Khách chuyển tiền rồi đóng trang ngay: đơn vẫn chờ, anh duyệt tay hoặc bấm Kiểm tra ngay. Muốn máy chủ tự đọc định kỳ (không bắt buộc), đặt thêm <code className="bg-slate-100 px-1 rounded">BANK_CRON_SECRET</code> trên Vercel rồi cho một dịch vụ hẹn giờ miễn phí (như cron-job.org) gọi địa chỉ dưới đây 5–10 phút một lần, kèm header <code className="bg-slate-100 px-1 rounded">Authorization: Bearer &lt;BANK_CRON_SECRET&gt;</code>:</p>
            {field('Địa chỉ', mb.cronUrl, 'địa chỉ hẹn giờ')}
          </>)}
        </ol>
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed space-y-1">
          <p><b>Lưu ý:</b> cách này dùng mã nguồn mở không chính thức (thư viện mbbank), không phải dịch vụ của MB. MB đổi trang đăng nhập thì có thể ngừng chạy cho tới khi cập nhật; khi đó MedTran báo Telegram và anh duyệt tay như cũ.</p>
          <p>Điều khoản internet banking của MB có thể không cho phép phần mềm tự đăng nhập. Khi có khách chờ tiền, máy chủ sẽ đăng nhập MB nhiều lần trong ngày; app MB có thể báo đăng nhập mới hoặc đăng xuất phiên internet banking khác của anh.</p>
          <p>Riêng tư: chỉ giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ mới được ghi nhật ký và báo Telegram. Giao dịch khác của anh bỏ qua, không lưu.</p>
        </div>
      </>)}

      {tab === 'sepay' && (<>
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2"><Zap className="w-4 h-4 text-indigo-600" />SePay</h3>
          <p className="mt-1 text-sm text-slate-600">SePay báo cho MedTran ngay khi có tiền vào. Gói Free của SePay có giới hạn số giao dịch mỗi tháng; quá hạn mức thì dùng MB Bank hoặc duyệt tay.</p>
        </div>
        <ol>
          {step(1, false, 'Tạo tài khoản SePay và liên kết ngân hàng', <>
            <p>Vào <a href="https://my.sepay.vn/register" target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline inline-flex items-center gap-0.5">my.sepay.vn<ExternalLink className="w-3 h-3" /></a>, đăng ký, rồi <b>Ngân hàng → Thêm tài khoản</b>: chọn đúng tài khoản nhận tiền nâng cấp (trùng với <b>Gói &amp; bảng giá</b>).</p>
            <p>Trong <b>Cấu hình chung → Cấu trúc mã thanh toán</b>, thêm tiền tố <code className="bg-slate-100 px-1 rounded">MT</code> với <b>6 ký tự</b> chữ và số.</p>
          </>)}
          {step(2, sepay.hasKey, 'Khoá API', <>
            {sepay.keySource === 'env' && <p className="text-emerald-700">Đang dùng khoá ở biến môi trường <code className="bg-slate-100 px-1 rounded">SEPAY_API_KEY</code> trên Vercel.</p>}
            {sepay.keySource !== 'env' && <>
              <p>Cách khuyên dùng: tự đặt một chuỗi ngẫu nhiên dài làm <code className="bg-slate-100 px-1 rounded">SEPAY_API_KEY</code> trên Vercel (Settings → Environment Variables), Redeploy, rồi dán đúng chuỗi đó vào SePay ở bước 3.</p>
              <p>Hoặc tạo khoá ngay tại đây; khoá chỉ hiện <b>một lần</b> để chép sang SePay.{sepay.keySource === 'app' && ' Đã có khoá tạo trong app (không hiện lại).'}</p>
              <button type="button" disabled={!!busy} onClick={async () => { if (sepay.hasKey && !window.confirm('Tạo khoá mới? Khoá cũ hết hiệu lực ngay, phải dán khoá mới vào SePay.')) return; const j = await run('genKey', {}, 'Đã tạo khoá API mới'); if (j?.newKey) setNewKey(j.newKey); }}
                className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50">
                {busy === 'genKey' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}{sepay.hasKey ? 'Tạo khoá mới' : 'Tạo khoá API'}
              </button>
              {newKey && <>{field('Khoá mới', newKey, 'khoá API')}<p className="text-amber-700">Chép ngay, khoá sẽ không hiện lại sau khi rời trang.</p></>}
            </>}
          </>)}
          {step(3, false, 'Thêm webhook trong SePay', <>
            <p><b>Tích hợp Webhook → Thêm webhook</b>, điền:</p>
            {field('Gọi đến URL', sepay.webhookUrl, 'địa chỉ webhook')}
            <ul className="list-disc pl-4 space-y-0.5">
              <li>Sự kiện: <b>Có tiền vào</b>; tài khoản: tài khoản nhận tiền nâng cấp</li>
              <li>Bật <b>Chỉ gửi khi có mã thanh toán</b></li>
              <li>Kiểu chứng thực: <b>API Key</b>, dán khoá ở bước 2</li>
              <li>Content type: <b>application/json</b>; bật gửi lại khi lỗi</li>
            </ul>
            <p>Bấm <b>Gửi thử</b> trong SePay: giao dịch thử hiện ở Tổng quan với kết quả "Không khớp mã" là kết nối đã thông.</p>
          </>)}
          {step(4, sepay.enabled, 'Bật SePay', <>
            <div className="flex flex-wrap items-center gap-2">
              <input value={acc} onChange={e => setAcc(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" placeholder="Số tài khoản nhận (không bắt buộc)" className="h-9 px-3 rounded-lg border border-slate-300 text-sm w-64 max-w-full" />
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={sepay.autoApprove} onChange={e => setSt({ ...st, sepay: { ...sepay, autoApprove: e.target.checked } })} />Tự duyệt khi đủ tiền
              </label>
              <button type="button" disabled={!!busy} onClick={() => saveSepay({}, 'Đã lưu')} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50">Lưu</button>
              <button type="button" disabled={!!busy || (!sepay.enabled && !sepay.hasKey)} onClick={() => saveSepay({ enabled: !sepay.enabled }, sepay.enabled ? 'Đã tắt SePay' : 'Đã bật SePay')}
                className={`h-9 px-4 rounded-lg text-sm font-medium disabled:opacity-50 ${sepay.enabled ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
                {busy === 'sepaySave' ? <Loader2 className="w-4 h-4 animate-spin" /> : sepay.enabled ? 'Tắt' : 'Bật'}
              </button>
            </div>
            <p className="text-slate-500">Nhập số tài khoản thì chỉ nhận giao dịch của tài khoản đó. Bỏ "Tự duyệt" nếu muốn SePay chỉ báo, anh vẫn bấm Duyệt trong app hoặc Telegram.</p>
          </>)}
        </ol>
      </>)}
    </div>
  );
};
