/**
 * v12.5: Quản trị → Thông báo Telegram (chỉ Quản trị viên chính).
 * Mã bot nằm ở biến môi trường TELEGRAM_BOT_TOKEN trên Vercel — trang này không bao giờ thấy mã.
 * Cuộc trò chuyện nhận tin lưu ở notifyConfig/main, chỉ máy chủ đọc/ghi (qua /api/admin/notify).
 */
import React from 'react';
import { Send, Loader2, CheckCircle2, AlertTriangle, Link2, Unlink, BellRing } from 'lucide-react';
import { TelegramBots, type BotStatus } from './TelegramBots';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Status = {
  tokenSet: boolean; bot: { username: string; name: string } | null; connected: boolean; chatTitle: string; chatHint: string;
  events: Record<string, boolean>; connectedAt: string | null; cronSet: boolean; webhook?: boolean;
  secretOk?: boolean; bots?: BotStatus[];
};
const EVENTS: Array<[string, string, string]> = [
  ['signup', 'Tài khoản mới', 'Ai vừa đăng nhập lần đầu'],
  ['upgrade', 'Yêu cầu nâng hạng', 'Người dùng báo đã chuyển khoản gói Level, Lưu trữ'],
  ['keyorder', 'Đơn Hỗ trợ lấy key', 'Đơn mua gói Hỗ trợ lấy key (mã MK…)'],
  ['trial', 'Xin thêm trang dịch thử', 'Đơn mới và kết quả duyệt / từ chối'],
  ['payment', 'Tiền về (MB Bank, SePay)', 'Mọi khoản tiền vào có mã đơn hoặc đúng số tiền một đơn: số tiền, nội dung, nguồn, kết quả khớp đơn'],
  ['station', 'Trạm MB ở nhà, lỗi đọc MB', 'Trạm mất kết nối, kết nối lại, trạm dự phòng nhận việc, MB từ chối đăng nhập'],
  ['decision', 'Kết quả duyệt / từ chối', 'Đơn nâng hạng, Hỗ trợ lấy key được duyệt hoặc từ chối (kể cả ngân hàng tự duyệt)'],
  ['keystock', 'Kho key cấp sắp hết', 'Còn 2 key trống trở xuống, hoặc đã hết'],
  ['keyrevoke', 'Thu hồi key hỗ trợ', 'Quản trị thu hồi key đã cấp'],
  ['promo', 'Dùng mã khuyến mại', 'Người dùng nhập mã nhận quà (cấp Level, Lưu trữ, key) và số lượt còn lại'],
  ['account', 'Xoá, khôi phục, bỏ chặn tài khoản', 'Xoá, khôi phục, xoá vĩnh viễn, bỏ chặn email'],
  ['contact', 'Tin nhắn Liên hệ', 'Tin gửi từ trang Liên hệ'],
  ['feedback', 'Góp ý', 'Góp ý viết tay và câu trả lời trợ lý bị chấm "Chưa đúng"'],
  ['pagereport', 'Báo lỗi trang', 'Người dùng bấm "Báo lỗi trang": ảnh trang gốc + bản dịch'],
  ['daily', 'Tổng kết cuối ngày', 'Khoảng 21:00 mỗi ngày (cần CRON_SECRET)'],
];

export const TelegramManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string> }> = ({ showToast, getIdToken }) => {
  const [st, setSt] = React.useState<Status | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const call = React.useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const res = await fetch('/api/admin/notify', {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error || 'Máy chủ không phản hồi.');
    return j;
  }, [getIdToken]);

  React.useEffect(() => { call('GET').then(setSt).catch(e => showToast(e.message, 'error')); }, [call, showToast]);

  const run = async (op: string, extra: any = {}, okMsg?: string) => {
    setBusy(op === 'bot' ? `bot:${extra.bot}:${extra.act}` : op);
    try {
      const j = await call('POST', { op, ...extra });
      if (j && 'tokenSet' in j) setSt(j);
      if (okMsg) showToast(okMsg, 'success');
      return true;
    } catch (e: any) { showToast(e.message, 'error'); return false; }
    finally { setBusy(null); }
  };

  if (!st) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang kiểm tra…</div>;

  const step = (n: number, done: boolean, title: string, body: React.ReactNode) => (
    <li className="flex gap-3">
      <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{done ? <CheckCircle2 className="w-4 h-4" /> : n}</span>
      <div className="min-w-0 pb-4"><p className="text-sm font-medium text-slate-900">{title}</p><div className="mt-1 text-xs text-slate-600 leading-relaxed">{body}</div></div>
    </li>
  );

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h3 className="text-base font-semibold text-slate-900">Thông báo Telegram</h3>
        <p className="mt-1 text-xs text-slate-500">Nhận tin ngay trên điện thoại khi có tài khoản mới, yêu cầu nâng hạng, liên hệ hay góp ý. Muốn cả nhóm quản trị cùng nhận: thêm bot vào một nhóm Telegram, nhắn một tin trong nhóm rồi bấm Kết nối.</p>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <ol>
          {step(1, st.tokenSet, 'Bot chính: tạo bot và đặt mã bot trên Vercel', st.tokenSet
            ? <>Máy chủ đã có mã bot{st.bot?.username ? <> của <b>@{st.bot.username}</b></> : ''}.</>
            : <>Trong Telegram, mở <b>@BotFather</b> → gõ <code>/newbot</code> → đặt tên và tên đăng nhập (kết thúc bằng <code>bot</code>). BotFather gửi một mã dạng <code>123456789:AA…</code>. Vào Vercel → Project → Settings → Environment Variables, thêm <code>TELEGRAM_BOT_TOKEN</code> = mã đó, rồi <b>Redeploy</b>. Không dán mã vào đây hay gửi cho ai.</>)}
          {step(2, st.connected, 'Nhắn cho bot rồi bấm Kết nối', st.connected
            ? <>Đang gửi tới <b>{st.chatTitle || 'Telegram'}</b> {st.chatHint ? <span className="text-slate-400">({st.chatHint})</span> : null}. {st.webhook
                ? <span className="text-emerald-700">Duyệt / từ chối nâng hạng bấm được ngay trên Telegram.</span>
                : <span className="text-amber-700">Bấm <b>Kết nối lại</b> để bật nút Duyệt / Từ chối ngay trên Telegram.</span>}</>
            : <>Mở bot{st.bot?.username ? <> <a className="text-indigo-700 underline" href={`https://t.me/${st.bot.username}`} target="_blank" rel="noopener noreferrer">@{st.bot.username}</a></> : ''} trong Telegram, bấm <b>Start</b>, rồi bấm nút bên dưới. MedTran gửi một tin xác nhận.</>)}
          {step(3, st.cronSet, 'Bật tổng kết cuối ngày (không bắt buộc)', st.cronSet
            ? <>Đã có <code>CRON_SECRET</code>; Vercel gửi tổng kết khoảng 21:00 mỗi ngày.</>
            : <>Thêm biến <code>CRON_SECRET</code> trên Vercel (một chuỗi ngẫu nhiên dài, ví dụ 32 ký tự) rồi Redeploy.</>)}
        </ol>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!st.tokenSet || !!busy} onClick={() => run('connect', {}, 'Đã kết nối. Kiểm tra Telegram nhé.')}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm font-semibold">
            {busy === 'connect' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}{st.connected ? 'Kết nối lại' : 'Kết nối Telegram'}
          </button>
          <button type="button" disabled={!st.connected || !!busy} onClick={() => run('test', {}, 'Đã gửi tin thử.')}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40">
            {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Gửi tin thử
          </button>
          {st.connected && (
            <button type="button" disabled={!!busy} onClick={() => { if (window.confirm('Ngừng gửi thông báo tới cuộc trò chuyện này?')) run('disconnect', {}, 'Đã ngắt kết nối.'); }}
              className="h-10 px-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-40"><Unlink className="w-4 h-4" />Ngắt kết nối</button>
          )}
        </div>
        {!st.tokenSet && <p className="mt-3 inline-flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />Chưa có mã bot trên máy chủ nên chưa kết nối được.</p>}
      </section>

      {!!st.bots?.length && <TelegramBots bots={st.bots} secretOk={!!st.secretOk} busy={busy} run={run} />}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h4 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2"><BellRing className="w-4 h-4 text-slate-400" />Báo những việc nào</h4>
        <ul className="mt-3 space-y-2">
          {EVENTS.map(([k, l, hint]) => {
            const on = st.events?.[k] !== false;
            return (
              <li key={k} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
                <div className="min-w-0"><p className="text-sm text-slate-900">{l}</p><p className="text-[11px] text-slate-500">{hint}</p></div>
                <button type="button" role="switch" aria-checked={on} aria-label={l} disabled={!!busy}
                  onClick={() => run('events', { events: { ...st.events, [k]: !on } })}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${on ? 'bg-indigo-600' : 'bg-slate-300'}`}>
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-[11px] text-slate-500">Tin chỉ có email, tên, gói, số tiền và nội dung người dùng tự gửi; không có key hay nội dung tài liệu.</p>
      </section>
    </div>
  );
};
