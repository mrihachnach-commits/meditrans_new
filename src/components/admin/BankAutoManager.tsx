/**
 * v18: Quản trị → Ngân hàng tự động (thay "Thanh toán tự động" v12.7). Chỉ Quản trị viên chính.
 * Hai nguồn báo tiền về, bật/tắt riêng, cùng một cách đối soát và duyệt đơn:
 *   - MB Bank: máy chủ tự đăng nhập internet banking MB và đọc giao dịch. v19: tài khoản MB nhập ngay ở trang này, máy chủ mã hoá
 *     bằng BANK_SECRET (mã bí mật duy nhất đặt trên Vercel) rồi mới lưu; mật khẩu không bao giờ gửi ngược về trình duyệt
 *   - SePay: SePay gọi webhook mỗi khi có tiền vào (khoá API ở biến môi trường SEPAY_API_KEY hoặc tạo trong app)
 * v19.2: MB chặn địa chỉ máy chủ → "trạm ở nhà": máy Windows ở nhà đọc MB qua mạng nhà rồi gửi về (mã trạm tạo ở thẻ MB Bank).
 * Trang này KHÔNG bao giờ nhận mật khẩu, tên đăng nhập hay số tài khoản đầy đủ từ máy chủ (chỉ gửi lên khi anh bấm Lưu).
 */
import React from 'react';
import { Loader2, CheckCircle2, Copy, Zap, FlaskConical, ExternalLink, RefreshCw, Power, Landmark, AlertTriangle, XCircle, KeyRound, Search, Home, Server, Download } from 'lucide-react';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Ev = { id: string; at: string | null; provider: 'sepay' | 'mbbank'; providerLabel: string; amount: number; gateway: string; content: string; outcome: string; outcomeLabel: string; note: string; email: string; codes: string[] };
type Sepay = { enabled: boolean; autoApprove: boolean; accountNumber: string; hasKey: boolean; keySource: 'env' | 'app' | 'none'; webhookUrl: string; updatedAt?: string; updatedBy?: string };
type Mb = {
  enabled: boolean; autoApprove: boolean; updatedAt?: string; updatedBy?: string; authBlock: { at: string; code: string; message: string } | null;
  hasSecret: boolean; credSource: 'web' | 'env' | 'none'; credIssue: '' | 'nosecret' | 'badsecret'; hasCreds: boolean;
  stored: { userTail: string; accountTail: string; savedAt: string; savedBy: string } | null;
  accountTail: string; accountFromCreds: boolean; hasCronSecret: boolean; cronUrl: string;
  region?: string; regionNearVn?: boolean; lastErrorCode?: string;
  lastRunAt: string | null; lastOk: boolean; lastError: string; lastReason: string; lastCounts: { credits: number; candidates: number; approved: number; unmatched: number; others: number } | null;
  mode?: 'vercel' | 'station';
  station?: Station;
};
type Station = {
  hasKey: boolean; keyTail: string; createdAt: string | null; online: boolean; lastSeenAt: string | null; lastReportAt: string | null;
  version: string; host: string; minVersion: string; outdated: boolean; lastOk: boolean; lastError: string; lastErrorCode: string; checkPending: boolean; serverUrl: string;
  // v19.3: nhiều máy trạm (máy dự phòng)
  stations?: StationRow[]; activeId?: string; maxStations?: number;
};
type StationRow = {
  id: string; name: string; keyTail: string; createdAt: string | null; online: boolean; active: boolean; lastSeenAt: string | null; lastReportAt: string | null;
  version: string; host: string; outdated: boolean; lastOk: boolean; lastError: string; lastErrorCode: string; paused: boolean;
};
type State = { sepay: Sepay; mbbank: Mb; events: Ev[] };
export type BankTab = 'overview' | 'mbbank' | 'sepay';

const vnd = (n: number) => `${Math.round(n || 0).toLocaleString('vi-VN')}đ`;
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('vi-VN') : '');
const OUT_STYLE: Record<string, string> = {
  approved: 'bg-emerald-50 text-emerald-700', paid_waiting: 'bg-amber-50 text-amber-700', underpaid: 'bg-amber-50 text-amber-700', disabled: 'bg-amber-50 text-amber-700',
  unmatched: 'bg-slate-100 text-slate-600', already: 'bg-slate-100 text-slate-600', ignored: 'bg-slate-100 text-slate-500', error: 'bg-rose-50 text-rose-700',
};
const REASON: Record<string, string> = { user: 'khách chờ sau chuyển khoản', admin: 'Kiểm tra ngay', cron: 'hẹn giờ', station: 'trạm ở nhà' };

export const BankAutoManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; tab: BankTab; onTab: (t: BankTab) => void }> = ({ showToast, getIdToken, tab, onTab }) => {
  const [st, setSt] = React.useState<State | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [acc, setAcc] = React.useState('');
  const [newKey, setNewKey] = React.useState('');
  const [sim, setSim] = React.useState({ content: '', amount: '' });
  const [simOut, setSimOut] = React.useState<any>(null);
  const [check, setCheck] = React.useState<any>(null);
  const [cred, setCred] = React.useState({ user: '', pass: '', account: '' });
  const [showPass, setShowPass] = React.useState(false);
  const [stationKey, setStationKey] = React.useState<{ key: string; name: string } | null>(null);
  const [newName, setNewName] = React.useState('');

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
  // v19.2: đang chờ trạm ở nhà (vừa tạo mã, hoặc vừa nhờ trạm đọc MB) → tự tải lại mỗi 15 giây
  const stw = st?.mbbank?.mode === 'station' ? st.mbbank.station : undefined;
  const waitStation = !!stw && (stw.checkPending || (stw.hasKey && (stw.stations ? stw.stations.some(x => !x.lastSeenAt) : !stw.lastSeenAt)));
  React.useEffect(() => { if (!waitStation) return; const t = setInterval(() => { load(); }, 15000); return () => clearInterval(t); }, [waitStation, load]);
  const pending = !!stw?.checkPending;
  React.useEffect(() => { if (!pending) setCheck((c: any) => (c?.why === 'station' ? null : c)); }, [pending]);

  const run = async (op: string, extra: any = {}, okMsg?: string) => {
    setBusy(op);
    try { const j = await call('POST', { op, ...extra }); apply(j); if (okMsg) showToast(okMsg, 'success'); return j; }
    catch (e: any) { showToast(e.message, 'error'); return null; }
    finally { setBusy(null); }
  };
  const copy = (t: string, what: string) => navigator.clipboard?.writeText(t).then(() => showToast(`Đã chép ${what}`, 'success')).catch(() => showToast('Không chép được, hãy chọn và sao chép tay.', 'error'));

  if (!st) return <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" />Đang tải…</div>;
  const { sepay, mbbank: mb } = st;
  const mbReady = mb.hasCreds && !!mb.accountTail;
  const useStation = mb.mode === 'station';
  const sta: Station = mb.station || { hasKey: false, keyTail: '', createdAt: null, online: false, lastSeenAt: null, lastReportAt: null, version: '', host: '', minVersion: '', outdated: false, lastOk: true, lastError: '', lastErrorCode: '', checkPending: false, serverUrl: '' };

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
    const blocked = p === 'mbbank' && (!!mb.authBlock || (useStation && mb.enabled && !sta.online));
    const sub = p === 'mbbank'
      ? (mb.authBlock ? `Tạm dừng: MB từ chối đăng nhập (${mb.authBlock.code})` : useStation && mb.enabled && !sta.online ? (sta.hasKey ? 'Trạm ở nhà mất kết nối: đang duyệt tay' : 'Chưa cài trạm ở nhà') : useStation && sta.stations && sta.stations.length ? `${sta.stations.filter(x => x.online).length}/${sta.stations.length} máy trạm đang liên lạc${mb.lastRunAt ? ` · đọc lần cuối ${when(mb.lastRunAt)}${mb.lastOk ? '' : ' (lỗi)'}` : ''}` : !mb.hasSecret && !mb.hasCreds ? 'Chưa đặt BANK_SECRET trên Vercel' : !mbReady ? 'Chưa lưu tài khoản MB' : mb.lastRunAt ? `Đọc lần cuối ${when(mb.lastRunAt)}${mb.lastOk ? '' : ' · lỗi'}` : 'Chưa đọc lần nào')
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
        {!on && !canOn && <p className="mt-2 text-[11px] text-slate-500">{p === 'mbbank' ? 'Lưu tài khoản MB trước (xem Cài đặt).' : 'Đặt khoá API trước (xem Cài đặt).'}</p>}
      </div>
    );
  };

  // v19.1: MB không trả lời máy chủ (quá giờ chờ / ngắt kết nối) → hướng dẫn đổi vùng máy chủ Vercel
  const NET = ['TIMEOUT', 'DNS', 'NET'];
  const netErr = (check && check.why === 'error' && NET.includes(check.code)) || (!check && mb.lastRunAt && !mb.lastOk && NET.includes(mb.lastErrorCode || ''));
  // v19.2: đã kiểm chứng MB bỏ qua địa chỉ máy chủ (Vercel lẫn hosting trong nước) → chỉ cách đọc qua mạng nhà mới chạy
  const netHint = netErr && !useStation && (
    <div className="text-xs text-amber-900 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 space-y-1 leading-relaxed">
      <p><b>MB không trả lời máy chủ của MedTran.</b> MB chặn địa chỉ của máy chủ (cả Vercel lẫn hosting), đổi vùng máy chủ không giúp được.</p>
      <p>Dùng <b>trạm ở nhà</b>: một máy Windows ở nhà đọc MB qua mạng gia đình rồi gửi về MedTran. Xem bước 3 ở thẻ MB Bank.</p>
      {tab !== 'mbbank' && <button type="button" onClick={() => onTab('mbbank')} className="underline font-medium">Mở thẻ MB Bank</button>}
    </div>
  );

  const checkLine = check && (<>
    <p className="text-xs text-slate-700 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
      {check.ran && !check.why
        ? `Đã đọc MB: ${check.credits} giao dịch tiền vào mới, ${check.candidates} giao dịch liên quan đơn hàng, tự duyệt ${check.approved}, cần xem tay ${check.unmatched}.`
        : check.message || 'Chưa đọc được.'}
    </p>
    {netHint}
  </>);

  /* ---------- v19.2/v19.3: trạm ở nhà (nhiều máy, một máy đọc MB, các máy khác chờ sẵn) ---------- */
  const rows: StationRow[] = sta.stations || [];
  const onlineN = rows.filter(r => r.online).length;
  const maxN = sta.maxStations || 5;
  const badge = (r: StationRow) => r.paused ? ['Tạm dừng', 'bg-slate-200 text-slate-700']
    : r.active ? ['Đang đọc MB', 'bg-emerald-100 text-emerald-800']
    : r.online ? ['Chờ sẵn', 'bg-amber-100 text-amber-800']
    : r.lastSeenAt ? ['Mất kết nối', 'bg-rose-100 text-rose-800'] : ['Chưa kết nối', 'bg-slate-100 text-slate-600'];
  const renameStation = (r: StationRow) => {
    const name = window.prompt('Tên máy trạm (ví dụ: Máy bàn ở nhà, Laptop phòng khám):', r.name);
    if (name == null) return; const t = name.trim(); if (!t || t === r.name) return;
    run('stationRename', { id: r.id, name: t }, 'Đã đổi tên máy trạm');
  };
  const stationStatus = (
    <div className="space-y-2">
      <div className={`rounded-lg border px-3 py-2 ${!rows.length ? 'border-slate-200 bg-slate-50' : onlineN ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
        <p className={`font-medium ${!rows.length ? 'text-slate-700' : onlineN ? 'text-emerald-800' : 'text-rose-800'}`}>
          {!rows.length ? 'Chưa có máy trạm: tạo mã trạm rồi cài chương trình trên máy ở nhà.'
            : `${onlineN}/${rows.length} máy trạm đang liên lạc${onlineN ? '' : ': đơn đang duyệt tay trên Telegram'}`}
        </p>
        {rows.length > 1 && <p className="text-slate-600">Mỗi lúc chỉ một máy đọc MB. Máy đó im lặng quá 3 phút (hoặc đọc MB lỗi mạng liền 3 lần) thì máy chờ sẵn tự nhận việc, Telegram báo anh.</p>}
        {sta.checkPending && <p className="text-indigo-700">Đã báo máy trạm đọc MB, chờ kết quả (khoảng nửa phút đến 1 phút).</p>}
      </div>
      {rows.length > 0 && (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
          {rows.map(r => { const [bt, bc] = badge(r); return (
            <li key={r.id} className="px-3 py-2 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-900">{r.name}</span>
                <span className={`px-1.5 py-0.5 rounded text-[11px] ${bc}`}>{bt}</span>
                <span className="text-[11px] text-slate-400">mã …{r.keyTail}</span>
              </div>
              <p className="text-slate-600">
                {r.lastSeenAt ? `Liên lạc lần cuối ${when(r.lastSeenAt)}` : `Tạo ${when(r.createdAt)}, chưa kết nối`}
                {r.lastReportAt ? ` · đọc MB lần cuối ${when(r.lastReportAt)}${r.lastOk ? '' : ' (lỗi)'}` : ''}
                {r.version ? ` · bản ${r.version}` : ''}{r.host ? ` · máy ${r.host}` : ''}
              </p>
              {!r.lastOk && r.lastError && <p className="text-rose-700">{r.lastError}</p>}
              {r.outdated && <p className="text-amber-700">Máy này chạy bản cũ (cần {sta.minVersion}): tải chương trình trạm mới, chạy lại cai-dat.bat.</p>}
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button type="button" disabled={!!busy} onClick={() => renameStation(r)} className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">Đổi tên</button>
                {rows.length > 1 && !r.active && r.online && !r.paused && <button type="button" disabled={!!busy} onClick={() => run('stationActivate', { id: r.id }, `Đã giao đọc MB cho ${r.name}`)} className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">Giao đọc MB</button>}
                <button type="button" disabled={!!busy} onClick={() => run('stationPause', { id: r.id, paused: !r.paused }, r.paused ? `Đã cho ${r.name} chạy lại` : `Đã tạm dừng ${r.name}`)} className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">{r.paused ? 'Chạy lại' : 'Tạm dừng'}</button>
                <button type="button" disabled={!!busy} onClick={() => { if (window.confirm(`Thu hồi mã của "${r.name}"? Máy này bị ngắt ngay; muốn dùng lại phải tạo mã mới.`)) run('stationRevoke', { id: r.id }, `Đã thu hồi mã của ${r.name}`); }} className="h-7 px-2 rounded border border-rose-200 bg-white text-[11px] text-rose-700 hover:bg-rose-50 disabled:opacity-50">Thu hồi</button>
              </div>
            </li>
          ); })}
        </ul>
      )}
    </div>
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
        {!check && mb.enabled && netHint}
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
          <p className="mt-1 text-sm text-slate-600">MedTran đăng nhập internet banking MB bằng tài khoản của anh, đọc lịch sử tiền vào và đối soát mã chuyển khoản. Không mất phí giao dịch. Chỉ đọc, không có chức năng chuyển tiền. MB chặn địa chỉ máy chủ nên việc đăng nhập MB làm bằng <b>trạm ở nhà</b> (bước 3).</p>
        </div>

        {mb.authBlock && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            <p className="font-medium flex items-center gap-2"><AlertTriangle className="w-4 h-4" />Đang tạm dừng: MB từ chối đăng nhập ({mb.authBlock.code})</p>
            <p className="mt-1 text-xs">{mb.authBlock.message} · {when(mb.authBlock.at)}. MedTran dừng hẳn để MB không khoá tài khoản vì đăng nhập sai nhiều lần. Thử đăng nhập trên trang MB; nếu mật khẩu đã đổi, lưu lại tài khoản ở bước 2 (lưu xong tự bỏ tạm dừng), hoặc bấm Thử lại.</p>
            <button type="button" disabled={!!busy} onClick={() => run('mbUnblock', {}, 'Đã bỏ tạm dừng')} className="mt-2 h-8 px-3 rounded-lg bg-white border border-rose-300 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50">{busy === 'mbUnblock' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Thử lại'}</button>
          </div>
        )}

        <ol>
          {step(1, mb.hasSecret, 'Đặt một mã bí mật trên Vercel', <>
            <p>Vercel → dự án MedTran → <b>Settings → Environment Variables</b>, thêm (môi trường Production):</p>
            <ul className="space-y-1.5">
              {envRow('BANK_SECRET', mb.hasSecret, mb.hasSecret ? 'đã có' : 'chuỗi ngẫu nhiên dài, từ 24 ký tự (chữ và số)')}
            </ul>
            <p>Lưu xong vào <b>Deployments</b>, bấm <b>Redeploy</b> bản mới nhất. Đây là biến duy nhất cần đặt: máy chủ dùng nó để mã hoá tài khoản MB nhập ở bước 2 và tạo địa chỉ hẹn giờ ở bước 4. Đổi mã này thì phải nhập lại tài khoản MB.</p>
          </>)}
          {step(2, mb.hasCreds, 'Nhập tài khoản internet banking MB', <>
            {mb.stored && mb.credSource === 'web' && (
              <p className="text-emerald-700">Đã lưu tài khoản MB: tên đăng nhập …{mb.stored.userTail}{mb.stored.accountTail ? `, tài khoản nhận …${mb.stored.accountTail}` : ''} · {when(mb.stored.savedAt)}. Mật khẩu đã mã hoá, không hiện lại.</p>
            )}
            {mb.credIssue === 'nosecret' && <p className="text-rose-700">Có tài khoản MB đã lưu nhưng máy chủ chưa có BANK_SECRET nên chưa mở được. Đặt lại đúng mã ở bước 1 rồi Redeploy.</p>}
            {mb.credIssue === 'badsecret' && <p className="text-rose-700">BANK_SECRET đã đổi nên tài khoản MB đã lưu không mở được. Nhập lại tài khoản bên dưới.</p>}
            {mb.credSource === 'env' && <p className="text-slate-500">Đang dùng tài khoản ở biến môi trường MBBANK_USERNAME / MBBANK_PASSWORD (cách của v18). Lưu tài khoản ở đây thì MedTran dùng tài khoản này thay thế.</p>}
            <form className="grid gap-2 sm:grid-cols-2 max-w-xl" autoComplete="off" onSubmit={async e => {
              e.preventDefault();
              const j = await run('mbCred', { mbUser: cred.user, mbPass: cred.pass, mbAccount: cred.account }, 'Đã lưu tài khoản MB (đã mã hoá)');
              if (j) { setCred({ user: '', pass: '', account: '' }); setShowPass(false); }
            }}>
              <input value={cred.user} onChange={e => setCred({ ...cred, user: e.target.value.trim() })} placeholder="Tên đăng nhập MB (thường là số điện thoại)" aria-label="Tên đăng nhập MB"
                autoComplete="off" name="mb-user-medtran" className="h-9 px-3 rounded-lg border border-slate-300 text-sm" />
              <div className="flex gap-1">
                <input value={cred.pass} onChange={e => setCred({ ...cred, pass: e.target.value })} type={showPass ? 'text' : 'password'} aria-label="Mật khẩu MB"
                  placeholder={mb.credSource === 'web' ? 'Mật khẩu (để trống = giữ mật khẩu cũ)' : 'Mật khẩu internet banking MB'}
                  autoComplete="new-password" name="mb-pass-medtran" className="h-9 px-3 rounded-lg border border-slate-300 text-sm flex-1 min-w-0" />
                <button type="button" onClick={() => setShowPass(v => !v)} className="h-9 px-2 rounded-lg border border-slate-300 bg-white text-[11px] text-slate-600 hover:bg-slate-50 shrink-0">{showPass ? 'Ẩn' : 'Hiện'}</button>
              </div>
              <input value={cred.account} onChange={e => setCred({ ...cred, account: e.target.value.replace(/[^\d]/g, '') })} inputMode="numeric" aria-label="Số tài khoản MB nhận tiền"
                placeholder={mb.accountTail && !mb.accountFromCreds ? `Số tài khoản nhận (bỏ trống: dùng …${mb.accountTail})` : 'Số tài khoản nhận (bỏ trống: lấy ở Gói & bảng giá)'}
                autoComplete="off" className="h-9 px-3 rounded-lg border border-slate-300 text-sm" />
              <div className="flex gap-2">
                <button type="submit" disabled={!!busy || !mb.hasSecret || !cred.user || (!cred.pass && mb.credSource !== 'web')}
                  className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-1.5">
                  {busy === 'mbCred' ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}Lưu tài khoản
                </button>
                {mb.stored && (
                  <button type="button" disabled={!!busy} onClick={() => { if (window.confirm('Xoá tài khoản MB đã lưu? MB Bank tự động sẽ tắt nếu không còn tài khoản nào.')) run('mbCredDelete', {}, 'Đã xoá tài khoản MB đã lưu'); }}
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Xoá</button>
                )}
              </div>
            </form>
            {!mb.hasSecret && <p className="text-amber-700">Làm bước 1 trước: chưa có BANK_SECRET thì máy chủ không lưu tài khoản.</p>}
            <p>Máy chủ mã hoá tên đăng nhập, mật khẩu và số tài khoản bằng BANK_SECRET rồi mới lưu. Trang này không bao giờ hiện lại mật khẩu; chỉ Quản trị viên chính mở được thẻ này.</p>
          </>)}
          {step(3, useStation ? sta.online : false, 'Chọn ai đăng nhập MB', <>
            <div className="grid gap-2 sm:grid-cols-2">
              {([['station', Home, 'Trạm ở nhà (nên dùng)', 'Máy Windows ở nhà đọc MB qua mạng gia đình, gửi giao dịch về MedTran.'],
                 ['vercel', Server, 'Máy chủ MedTran', 'Máy chủ tự đăng nhập MB. MB đang chặn địa chỉ máy chủ nên thường không chạy.']] as const).map(([m, Icon, t, d]) => (
                <button key={m} type="button" disabled={!!busy} aria-pressed={(mb.mode || 'vercel') === m}
                  onClick={() => (mb.mode || 'vercel') !== m && run('mbMode', { mode: m }, m === 'station' ? 'Đã chọn đọc MB bằng trạm ở nhà' : 'Đã chọn đọc MB bằng máy chủ')}
                  className={`text-left rounded-lg border p-3 disabled:opacity-60 ${(mb.mode || 'vercel') === m ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                  <span className="flex items-center gap-1.5 text-sm font-medium text-slate-900"><Icon className="w-4 h-4 text-indigo-600" />{t}</span>
                  <span className="block mt-0.5 text-[11px] text-slate-600">{d}</span>
                </button>
              ))}
            </div>
            {useStation && <>
              {stationStatus}
              <p><b>Cài trên máy ở nhà</b> (một lần, chi tiết trong tệp HUONG-DAN-TRAM-MB.txt kèm chương trình):</p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>Cài <b>Node.js</b> bản LTS: <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline inline-flex items-center gap-0.5">nodejs.org<ExternalLink className="w-3 h-3" /></a>, bấm Next đến hết.</li>
                <li>Tải chương trình trạm rồi giải nén (chuột phải → Extract All):{' '}
                  <a href="/tram-mb.zip" download className="text-indigo-600 underline inline-flex items-center gap-0.5"><Download className="w-3 h-3" />tram-mb.zip</a></li>
                <li>Tạo <b>mã trạm</b> bên dưới và chép lại.</li>
                <li>Trong thư mục vừa giải nén, nhấp đúp <b>cai-dat.bat</b>, bấm <b>Có</b>, dán mã trạm, Enter. Thấy chữ <b>XONG</b> là được.</li>
                <li>Đặt máy <b>không tự ngủ</b> khi cắm điện (Cài đặt → Hệ thống → Nguồn). Trong khoảng 1 phút, khung trên chuyển sang "Trạm đang chạy".</li>
              </ol>
              <div className="flex flex-wrap items-center gap-2">
                <input type="text" value={newName} maxLength={40} onChange={e => setNewName(e.target.value)} placeholder={`Tên máy (ví dụ: Máy ${rows.length + 1} ở nhà)`}
                  aria-label="Tên máy trạm mới" className="h-8 px-2 rounded-lg border border-slate-300 text-xs w-56 max-w-full" />
                <button type="button" disabled={!!busy || rows.length >= maxN} onClick={async () => {
                  const name = newName.trim() || `Máy ${rows.length + 1}`;
                  const j = await run('stationKey', { name }, rows.length ? 'Đã thêm máy trạm' : 'Đã tạo mã trạm');
                  if (j?.stationKey) { setStationKey({ key: j.stationKey, name }); setNewName(''); }
                }} className="h-8 px-3 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 inline-flex items-center gap-1.5 disabled:opacity-50">
                  {busy === 'stationKey' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}{rows.length ? 'Thêm máy trạm' : 'Tạo mã trạm'}
                </button>
                <button type="button" onClick={() => load()} className="h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5" />Tải lại</button>
              </div>
              {rows.length >= maxN && <p className="text-slate-500">Đã đủ {maxN} máy trạm. Thu hồi một máy để thêm máy khác.</p>}
              {stationKey && <>{field(`Mã cho ${stationKey.name}`, stationKey.key, 'mã trạm')}<p className="text-amber-700">Chép ngay: mã chỉ hiện một lần. Mỗi máy dùng mã riêng của nó. Giữ kín như mật khẩu (ai có mã thì nhận được tài khoản MB đã mã hoá).</p></>}
              <p><b>Máy dự phòng:</b> cài thêm chương trình trên máy thứ hai (ở nhà hoặc nơi khác có mạng gia đình), tạo mã mới bằng nút "Thêm máy trạm" rồi dán vào máy đó. Hai máy không đăng nhập MB cùng lúc: máy thứ hai chỉ chờ, máy chính im lặng quá 3 phút thì nó nhận việc.</p>
              <p>Trên Telegram (nhóm quản trị đã cài), gõ <b>/tram</b> để xem máy nào đang chạy, giao đọc MB cho máy khác hoặc tạm dừng một máy.</p>
              <p>Trạm chỉ gọi ra ngoài, không mở cổng, không cần IP tĩnh. Tên đăng nhập và mật khẩu MB vẫn nhập ở bước 2; trạm nhận về dạng mã hoá, giải mã trong bộ nhớ, không lưu chữ rõ trên máy. Trạm mất kết nối quá 3–4 phút thì khách thấy lại nút "Tôi đã chuyển khoản", đơn duyệt tay trên Telegram, Telegram báo cho anh một lần.</p>
            </>}
          </>)}
          {step(4, mb.enabled, 'Bật MB Bank', <>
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
            {!check && netHint}
            {mb.region && !useStation && <p className="text-slate-500">Máy chủ đọc MB đang chạy ở: {mb.region}.</p>}
          </>)}
          {step(5, mb.hasCronSecret, 'Khi nào MedTran đọc MB', <>
            {useStation && <p>Dùng trạm ở nhà: <b>không có đơn nào chờ tiền thì trạm không đụng tới MB</b>, chỉ báo về MedTran mỗi 30 giây là máy còn chạy. Có khách đang ở màn chuyển khoản (hoặc đơn vừa tạo trong 10 phút) thì trạm đọc MB 20 giây một lần; đơn cũ hơn thì 3 phút một lần. Bấm Kiểm tra ngay thì trạm đọc một lần ngay. Địa chỉ hẹn giờ bên dưới (không bắt buộc) lúc này dùng để canh trạm: trạm im lặng thì Telegram báo.</p>}
            {!useStation && <p>Không có đơn nào đang chờ tiền thì MedTran <b>không đăng nhập MB</b>. Khi khách mở màn chuyển khoản, trang của khách tự nhờ máy chủ đọc MB mỗi 60 giây (tối đa 30 phút, khách không phải bấm gì), các lần đọc cách nhau ít nhất 20 giây. Đơn được duyệt là trang của khách đổi ngay.</p>}
            {useStation && <p>Khách chuyển tiền rồi đóng trang: trạm vẫn đọc tiếp (đơn đã báo chuyển khoản trong 24 giờ, đơn vừa lấy mã trong 3 giờ) và tự duyệt khi tiền về.</p>}
            {!useStation && <p>Khách chuyển tiền rồi đóng trang ngay: đơn vẫn chờ, anh duyệt tay (trong app hoặc nút Duyệt trên Telegram) hoặc bấm Kiểm tra ngay. Muốn máy chủ tự đọc định kỳ (không bắt buộc), cho một dịch vụ hẹn giờ miễn phí (như cron-job.org) gọi địa chỉ dưới đây 5–10 phút một lần. Địa chỉ đã kèm khoá riêng (suy ra từ BANK_SECRET), giữ kín như mật khẩu.</p>}
            {mb.hasCronSecret ? field('Địa chỉ', mb.cronUrl, 'địa chỉ hẹn giờ') : <p className="text-slate-500">Làm bước 1 (BANK_SECRET) thì địa chỉ hẹn giờ hiện ở đây.</p>}
          </>)}
        </ol>
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed space-y-1">
          <p><b>Lưu ý:</b> cách này dùng mã nguồn mở không chính thức (thư viện mbbank), không phải dịch vụ của MB. MB đổi trang đăng nhập thì có thể ngừng chạy cho tới khi cập nhật; khi đó MedTran báo Telegram và anh duyệt tay như cũ.</p>
          <p>Điều khoản internet banking của MB có thể không cho phép phần mềm tự đăng nhập. Khi có khách chờ tiền, máy chủ hoặc trạm ở nhà sẽ đăng nhập MB nhiều lần trong ngày; app MB có thể báo đăng nhập mới hoặc đăng xuất phiên internet banking khác của anh.</p>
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
