/**
 * v19.4: Quản trị → Thông báo Telegram → 4 bot riêng theo việc (MeT Tiền về, MeT Duyệt đơn, MeT Hệ thống, MeT Chuyên môn).
 * Mã bot dán ở đây được gửi một lần lên máy chủ, máy chủ mã hoá rồi lưu; trang này không bao giờ nhận lại mã.
 * Mỗi bot nhiều người nhận: người đó nhắn /start (kèm mã liên kết) cho bot → hiện ở "Chờ chấp nhận" → bấm Chấp nhận.
 */
import React from 'react';
import { Loader2, Send, Check, X, Trash2, KeyRound, RefreshCw, Tag, ShieldCheck, ChevronDown, Users, AlertTriangle, ExternalLink } from 'lucide-react';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
export type BotRec = { chatId: string; title: string; type: string; userId: string; approve: boolean; addedAt: string };
export type BotPend = { chatId: string; title: string; type: string; username: string; at: number; codeOk: boolean };
export type BotStatus = {
  id: string; name: string; suggestedUsername: string; about: string; control: string; events: string[];
  tokenSet: boolean; issue: '' | 'nosecret' | 'badsecret'; username: string; botName: string; savedAt: string;
  webhook: boolean; webhookError: string; code: string; recipients: BotRec[]; pending: BotPend[]; active: boolean;
};

const EVENT_LABEL: Record<string, string> = {
  payment: 'Tiền về', upgrade: 'Đơn nâng hạng', keyorder: 'Đơn Hỗ trợ lấy key', decision: 'Kết quả duyệt', trial: 'Xin thêm trang dịch thử',
  station: 'Trạm MB, lỗi đọc MB', keystock: 'Kho key cấp', daily: 'Tổng kết cuối ngày',
  signup: 'Tài khoản mới', account: 'Xoá, khôi phục tài khoản', promo: 'Mã khuyến mại', keyrevoke: 'Thu hồi key', contact: 'Liên hệ', feedback: 'Góp ý', pagereport: 'Báo lỗi trang dịch',
};
const kind = (t: string) => (t === 'private' ? 'Người' : t === 'channel' ? 'Kênh' : 'Nhóm');
const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? 'vừa xong' : m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`;
};

export const TelegramBots: React.FC<{
  bots: BotStatus[]; secretOk: boolean; busy: string | null;
  run: (op: string, extra: any, okMsg?: string) => Promise<boolean>;
}> = ({ bots, secretOk, busy, run }) => {
  const [open, setOpen] = React.useState<string | null>(null);
  const [tokens, setTokens] = React.useState<Record<string, string>>({});
  const [grant, setGrant] = React.useState<Record<string, boolean>>({});

  const act = (bot: string, a: string, extra: any = {}, ok?: string) => run('bot', { bot, act: a, ...extra }, ok);
  const btn = 'h-9 px-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 text-[13px] text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h4 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2"><Users className="w-4 h-4 text-slate-400" />4 bot riêng theo việc</h4>
      <p className="mt-1 text-xs text-slate-500 leading-relaxed">Mỗi bot chở một loại tin và gửi được cho nhiều người hoặc nhóm. Bot nào chưa có mã hoặc chưa có người nhận thì tin của nó vẫn đi qua bot chính ở trên. </p>
      {/* v19.4: hướng dẫn tạo bot ngay trong trang (chỉ quản trị thấy; không đưa lên trang Hướng dẫn công khai) */}
      <details className="mt-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-700 [&_li]:leading-relaxed">
        <summary className="cursor-pointer font-medium text-indigo-700">Cách tạo bot qua @BotFather (5 phút mỗi bot)</summary>
        <ol className="mt-2 mb-1 list-decimal pl-5 space-y-1.5">
          <li>Mở Telegram, tìm <b>@BotFather</b> (có dấu tích xanh), bấm <b>Start</b>.</li>
          <li>Gõ <code className="px-1 rounded bg-white">/newbot</code>. Khi được hỏi tên, gõ tên hiển thị, ví dụ <b>MeT Tiền về</b>.</li>
          <li>Khi được hỏi username, gõ tên không dấu kết thúc bằng <b>bot</b>, ví dụ <b>MedTranTienVeBot</b> (gợi ý cho từng bot có ở ô bên dưới). Nếu báo trùng, thêm số: MedTranTienVe2Bot.</li>
          <li>BotFather gửi lại một mã dạng <code className="px-1 rounded bg-white">123456789:AA…</code>. Chép mã, mở bot tương ứng ở dưới, dán vào ô <b>Mã bot</b> rồi bấm <b>Lưu</b>. Mã này như mật khẩu: không gửi cho ai, kể cả qua tin nhắn.</li>
          <li>Làm lại cho 3 bot còn lại: <b>MeT Duyệt đơn</b>, <b>MeT Hệ thống</b>, <b>MeT Chuyên môn</b>.</li>
          <li>Thêm người nhận: mỗi người bấm liên kết bot và nhắn <b>/start</b> kèm mã liên kết; với nhóm, thêm bot vào nhóm rồi nhắn mã trong nhóm. Sau đó bấm <b>Chấp nhận</b> ở đây. Ai được bấm Duyệt / Từ chối thì đánh dấu ô quyền.</li>
          <li>Bấm <b>Gửi tin thử</b>. Muốn bot có tên, mô tả gọn gàng thì bấm <b>Đặt tên hiển thị</b> (không bấm thì giữ tên bạn đặt ở BotFather).</li>
        </ol>
      </details>
      {!secretOk && <p className="mt-2 inline-flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />Máy chủ cần BANK_SECRET (đã dùng cho tài khoản MB) để mã hoá mã bot.</p>}

      <ul className="mt-3 space-y-2">
        {bots.map(b => {
          const isOpen = open === b.id;
          const state = b.active ? { t: `${b.recipients.length} người nhận`, c: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
            : b.tokenSet ? { t: 'Chưa có người nhận', c: 'bg-amber-50 text-amber-700 border-amber-200' }
            : b.issue ? { t: 'Cần dán lại mã', c: 'bg-rose-50 text-rose-700 border-rose-200' }
            : { t: 'Đang dùng bot chính', c: 'bg-slate-50 text-slate-600 border-slate-200' };
          return (
            <li key={b.id} className="rounded-xl border border-slate-200 overflow-hidden">
              <button type="button" onClick={() => setOpen(isOpen ? null : b.id)} aria-expanded={isOpen}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-slate-900 truncate">{b.name}</span>
                    {!!b.pending.length && <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-semibold inline-flex items-center justify-center">{b.pending.length}</span>}
                  </span>
                  <span className="block text-[11px] text-slate-500 truncate">{b.events.map(e => EVENT_LABEL[e] || e).join(', ')}</span>
                </span>
                <span className={`shrink-0 text-[11px] px-2 py-0.5 rounded-full border ${state.c}`}>{state.t}</span>
                <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>

              {isOpen && (
                <div className="border-t border-slate-200 px-3 py-3 space-y-4 bg-slate-50/50">
                  {/* Mã bot */}
                  <div>
                    <p className="text-xs font-medium text-slate-700">Mã bot</p>
                    {b.tokenSet ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className="text-[13px] text-slate-800">Đã lưu{b.username ? <> · <a className="text-indigo-700 underline" href={`https://t.me/${b.username}`} target="_blank" rel="noopener noreferrer">@{b.username}</a></> : ''}</span>
                        <span className={`text-[11px] ${b.webhook ? 'text-emerald-700' : 'text-amber-700'}`}>{b.webhook ? 'Webhook đang bật' : `Webhook chưa bật${b.webhookError ? `: ${b.webhookError}` : ''}`}</span>
                      </div>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500">Tạo ở @BotFather với tên <b>{b.name}</b>, tên đăng nhập gợi ý <code>{b.suggestedUsername}</code> (nếu đã có người dùng, thêm số, ví dụ <code>{b.suggestedUsername.replace(/Bot$/, '2Bot')}</code>).{b.issue === 'badsecret' && ' Mã đã lưu không mở được vì BANK_SECRET đã đổi: dán lại mã.'}</p>
                    )}
                    <form className="mt-2 flex gap-2" onSubmit={async e => {
                      e.preventDefault();
                      const t = (tokens[b.id] || '').trim();
                      if (!t) return;
                      if (await act(b.id, 'save', { token: t }, 'Đã lưu mã bot.')) setTokens(p => ({ ...p, [b.id]: '' }));
                    }}>
                      <label className="sr-only" htmlFor={`tok-${b.id}`}>Mã bot {b.name}</label>
                      <input id={`tok-${b.id}`} type="password" autoComplete="off" spellCheck={false} placeholder={b.tokenSet ? 'Dán mã mới để thay' : 'Dán mã BotFather gửi (123456789:AA…)'}
                        value={tokens[b.id] || ''} onChange={e => setTokens(p => ({ ...p, [b.id]: e.target.value }))}
                        className="min-w-0 flex-1 h-9 px-3 rounded-lg border border-slate-200 bg-white text-[13px] outline-none focus:ring-2 focus:ring-indigo-500" />
                      <button type="submit" disabled={!secretOk || !!busy || !(tokens[b.id] || '').trim()} className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-[13px] font-semibold shrink-0">
                        {busy === `bot:${b.id}:save` ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}Lưu
                      </button>
                    </form>
                    {b.tokenSet && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" className={btn} disabled={!!busy || !b.recipients.length} onClick={() => act(b.id, 'test', {}, 'Đã gửi tin thử.')}>
                          {busy === `bot:${b.id}:test` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Gửi tin thử</button>
                        <button type="button" className={btn} disabled={!!busy} onClick={() => act(b.id, 'brand', {}, `Đã đặt tên hiển thị "${b.name}".`)} title="Đặt tên hiển thị và lời giới thiệu chuẩn cho bot">
                          {busy === `bot:${b.id}:brand` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Tag className="w-4 h-4" />}Đặt tên hiển thị</button>
                        {!b.webhook && <button type="button" className={btn} disabled={!!busy} onClick={() => act(b.id, 'webhook', {}, 'Đã bật webhook.')}><RefreshCw className="w-4 h-4" />Bật lại webhook</button>}
                        <button type="button" className={`${btn} text-rose-700 hover:bg-rose-50`} disabled={!!busy} onClick={() => { if (window.confirm(`Xoá mã bot "${b.name}"? Người nhận của bot này cũng bị bỏ, tin quay về bot chính.`)) act(b.id, 'clear', {}, 'Đã xoá mã bot.'); }}>
                          <Trash2 className="w-4 h-4" />Xoá mã</button>
                      </div>
                    )}
                  </div>

                  {b.tokenSet && (
                    <>
                      {/* Cách thêm người nhận */}
                      <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-[12px] text-slate-600 leading-relaxed">
                        Thêm người nhận: người đó mở {b.username ? <a className="text-indigo-700 underline" href={`https://t.me/${b.username}?start=${b.code}`} target="_blank" rel="noopener noreferrer">@{b.username} <ExternalLink className="inline w-3 h-3" /></a> : 'bot'} và nhắn <code className="px-1 rounded bg-slate-100">/start {b.code}</code>. Muốn cả nhóm nhận: thêm bot vào nhóm rồi nhắn <code className="px-1 rounded bg-slate-100">/start {b.code}</code> trong nhóm. Sau đó bấm Chấp nhận ở dưới.
                        <button type="button" className="ml-1 text-indigo-700 underline disabled:opacity-40" disabled={!!busy} onClick={() => act(b.id, 'code', {}, 'Đã đổi mã liên kết.')}>Đổi mã</button>
                      </div>

                      {!!b.pending.length && (
                        <div>
                          <p className="text-xs font-medium text-slate-700">Chờ chấp nhận</p>
                          <ul className="mt-1.5 space-y-1.5">
                            {b.pending.map(p => (
                              <li key={p.chatId} className="rounded-lg border border-amber-200 bg-amber-50/60 px-2.5 py-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-[13px] font-medium text-slate-900 truncate">{p.title}{p.username ? <span className="font-normal text-slate-500"> @{p.username}</span> : ''}</span>
                                    <span className="block text-[11px] text-slate-500">{kind(p.type)} · {ago(p.at)}{p.codeOk ? <span className="text-emerald-700"> · đã gửi đúng mã</span> : <span className="text-amber-700"> · chưa gửi mã</span>}</span>
                                  </span>
                                  <button type="button" disabled={!!busy} onClick={() => act(b.id, 'accept', { chatId: p.chatId, approve: !!grant[`${b.id}:${p.chatId}`] }, `Đã thêm ${p.title}.`)}
                                    className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold disabled:opacity-40 shrink-0"><Check className="w-3.5 h-3.5" />Chấp nhận</button>
                                  <button type="button" aria-label="Bỏ qua" disabled={!!busy} onClick={() => act(b.id, 'dismiss', { chatId: p.chatId })}
                                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-40 shrink-0"><X className="w-4 h-4" /></button>
                                </div>
                                {b.control && (
                                  <label className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] text-slate-700">
                                    <input type="checkbox" checked={!!grant[`${b.id}:${p.chatId}`]} onChange={e => setGrant(g => ({ ...g, [`${b.id}:${p.chatId}`]: e.target.checked }))} className="rounded border-slate-300" />
                                    {b.control}
                                  </label>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div>
                        <p className="text-xs font-medium text-slate-700">Người nhận ({b.recipients.length}/10)</p>
                        {!b.recipients.length ? <p className="mt-1 text-[12px] text-slate-500">Chưa có ai. Tin loại này vẫn đi qua bot chính.</p> : (
                          <ul className="mt-1.5 space-y-1.5">
                            {b.recipients.map(r => (
                              <li key={r.chatId} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 min-w-0">
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[13px] text-slate-900 truncate">{r.title || 'Telegram'}</span>
                                  <span className="block text-[11px] text-slate-500">{kind(r.type)}{r.approve ? <span className="text-indigo-700"> · {b.control.toLowerCase()}</span> : ''}</span>
                                </span>
                                {b.control && (
                                  <button type="button" role="switch" aria-checked={r.approve} aria-label={b.control} title={b.control} disabled={!!busy}
                                    onClick={() => act(b.id, 'approve', { chatId: r.chatId, approve: !r.approve })}
                                    className={`h-8 px-2 inline-flex items-center gap-1 rounded-lg border text-[12px] shrink-0 disabled:opacity-40 ${r.approve ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-500'}`}>
                                    <ShieldCheck className="w-3.5 h-3.5" /><span className="hidden sm:inline">{r.approve ? 'Có quyền bấm' : 'Chỉ xem'}</span>
                                  </button>
                                )}
                                <button type="button" aria-label={`Bỏ ${r.title}`} disabled={!!busy} onClick={() => { if (window.confirm(`Ngừng gửi tin "${b.name}" cho ${r.title}?`)) act(b.id, 'remove', { chatId: r.chatId }, 'Đã bỏ người nhận.'); }}
                                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] text-slate-500">Mã bot được mã hoá trên máy chủ và không hiện lại ở đây. Tin không có số tài khoản đầy đủ hay mã trạm.</p>
    </section>
  );
};
