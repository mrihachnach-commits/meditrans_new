/**
 * v13: Quản trị → Key hệ thống → Kho key cấp (v14: trước là Kho key hỗ trợ; gói "Hỗ trợ lấy key"). Quyền "Key hệ thống"; Level 6 luôn có.
 * Kho này tách riêng khỏi key hệ thống và key người dùng tự thêm. Duyệt gói Hỗ trợ lấy key ở Yêu cầu → Hỗ trợ lấy key
 * → máy chủ gắn MỘT key còn trống cho người mua, vĩnh viễn. Key luôn được che bớt, không hiện đầy đủ ở đây.
 * v16: thêm "Cấp key cho người": quản trị nhập email tài khoản để cấp key trong kho ngay, không cần đơn mua gói.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Plus, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Item = { id: string; masked: string; provider: string; label: string; isActive: boolean; status: 'free' | 'assigned'; assignedEmail: string; assignedAt: number; createdAt: number; revokedAt?: number; revokedBy?: string; revokeReason?: string; revokedFromEmail?: string; assignedVia?: string; assignedBy?: string };
const PROVIDERS: Array<{ id: string; name: string }> = [
  { id: 'gemini', name: 'Google Gemini' }, { id: 'openrouter', name: 'OpenRouter' }, { id: 'shopaikey', name: 'ShopAIKey' }, { id: 'coarena', name: 'Coarena' }, { id: 'gemini', name: 'Coarena' },
  { id: 'openai', name: 'OpenAI' }, { id: 'deepseek', name: 'DeepSeek' }, { id: 'groq', name: 'Groq' }, { id: 'together', name: 'Together' },
  { id: 'custom', name: 'Khác (nhập Base URL)' },
];
// Base URL mặc định theo nhà cung cấp (giống form Thêm key hệ thống); kho hỗ trợ không có cổng Google
const PRESET_BASE: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',openrouter: 'https://openrouter.ai/api/v1', shopaikey: 'https://api.shopaikey.com/v1', coarena: 'https://coarena.ai/api/v1',
  openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com', groq: 'https://api.groq.com/openai/v1', together: 'https://api.together.xyz/v1', custom: '',
};
/** v13: nút Thu hồi key hỗ trợ đã cấp (quyền Xoá). Dùng ở Kho key hỗ trợ và ở cửa sổ Key của tài khoản. */
export const RevokeSupportKeyButton: React.FC<{ id: string; masked: string; email: string; getIdToken: () => Promise<string>; showToast: Toast; onDone: () => void }> = ({ id, masked, email, getIdToken, showToast, onDone }) => {
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const token = await getIdToken();
      const r = await fetch('/api/admin/support-keys', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: 'revoke', id, reason: reason.trim() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || 'Chưa thu hồi được.');
      showToast('Đã thu hồi key hỗ trợ.', 'success');
      setOpen(false); setReason(''); onDone();
    } catch (e: any) { showToast(e?.message || 'Chưa thu hồi được.', 'error'); }
    finally { setBusy(false); }
  };
  const close = () => { if (!busy) { setOpen(false); setReason(''); } };
  // v14: lý do thu hồi nằm trong hộp thoại riêng, không chen vào hàng nữa
  return (<>
    <button type="button" onClick={() => setOpen(true)} className="h-8 px-3 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 text-xs font-medium">Thu hồi</button>
    {open && createPortal(
      <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={`rv-${id}`}>
        <div className="absolute inset-0 bg-slate-900/50" onClick={close} />
        <form className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 space-y-3" onSubmit={e => { e.preventDefault(); go(); }}>
          <h3 id={`rv-${id}`} className="text-base font-semibold text-slate-900">Thu hồi key {masked}?</h3>
          <p className="text-sm text-slate-600">Gỡ key khỏi {email || 'tài khoản này'} ngay. Từ lúc này người đó không dịch được bằng key này. Key về lại trạng thái trống để cấp cho người mua khác. Người đó nhận thông báo ở chuông.</p>
          <label className="block"><span className="text-xs text-slate-500">Lý do (không bắt buộc)</span>
            <input autoFocus value={reason} onChange={e => setReason(e.target.value)} maxLength={200} className="mt-1 w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" /></label>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className="h-10 px-4 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
            <button type="submit" disabled={busy} className="h-10 px-4 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}Thu hồi key</button>
          </div>
        </form>
      </div>, document.body)}
  </>);
};
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');

export const SupportKeysManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; canDelete: boolean; userEmails?: string[] }> = ({ showToast, getIdToken, canDelete, userEmails = [] }) => {
  const [items, setItems] = React.useState<Item[]>([]);
  const [free, setFree] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState('');
  const [value, setValue] = React.useState('');
  const [provider, setProvider] = React.useState('openrouter');
  const [baseUrl, setBaseUrl] = React.useState(PRESET_BASE.openrouter);
  const [label, setLabel] = React.useState('');
  const [filter, setFilter] = React.useState<'all' | 'free' | 'assigned'>('all');
  // v16: cấp key cho một tài khoản cụ thể
  const [addFor, setAddFor] = React.useState('');
  const [toEmail, setToEmail] = React.useState('');
  const [toKey, setToKey] = React.useState('');
  const [toReason, setToReason] = React.useState('');
  const assignRef = React.useRef<HTMLDivElement>(null);
  const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

  const call = React.useCallback(async (body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/support-keys', body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }
      : { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || 'Không xử lý được.');
    return j;
  }, [getIdToken]);
  const load = React.useCallback(async () => {
    setLoading(true);
    try { const j = await call(); setItems(j.items || []); setFree(Number(j.free) || 0); }
    catch (e: any) { showToast(e?.message || 'Không đọc được Kho key cấp.', 'error'); }
    finally { setLoading(false); }
  }, [call, showToast]);
  React.useEffect(() => { load(); }, [load]);

  const add = async () => {
    setBusy('add');
    try {
      const j = await call({ action: 'add', value: value.trim(), provider: provider === 'custom' ? '' : provider, baseUrl: baseUrl.trim(), label: label.trim(), ...(addFor.trim() ? { assignEmail: addFor.trim() } : {}) });
      setValue(''); setLabel(''); setAddFor('');
      if (j?.assignError) showToast(`Đã thêm key vào kho nhưng chưa cấp được: ${j.assignError}`, 'error');
      else showToast(j?.assignedEmail ? `Đã thêm key và cấp cho ${j.assignedEmail}.` : 'Đã thêm key vào kho hỗ trợ.', 'success');
      await load();
    } catch (e: any) { showToast(e?.message || 'Chưa thêm được key.', 'error'); }
    finally { setBusy(''); }
  };
  const assign = async () => {
    const email = toEmail.trim();
    const k = items.find(x => x.id === toKey);
    if (!(await askConfirm({ title: 'Cấp key cho tài khoản này?', message: `Cấp ${k ? `key ${k.masked}` : '1 key còn trống trong kho'} cho ${email}. Người này dịch được bằng key ngay và nhận thông báo ở chuông. Anh chị thu hồi được bất cứ lúc nào.`, okText: 'Cấp key' }))) return;
    setBusy('assign');
    try {
      const j = await call({ action: 'assign', email, id: toKey, reason: toReason.trim() });
      showToast(`Đã cấp key${j.masked ? ` ${j.masked}` : ''} cho ${j.email || email}.`, 'success');
      setToEmail(''); setToKey(''); setToReason('');
      await load();
    } catch (e: any) { showToast(e?.message || 'Chưa cấp được key.', 'error'); }
    finally { setBusy(''); }
  };
  const pickForAssign = (k: Item) => {
    setToKey(k.id);
    assignRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => assignRef.current?.querySelector('input')?.focus(), 300);
  };
  const freeActive = items.filter(k => k.status === 'free' && k.isActive);
  const act = async (k: Item, action: 'toggle' | 'delete') => {
    if (action === 'delete' && !(await askConfirm({ title: 'Xoá key khỏi kho?', message: `Xoá key ${k.masked}. Key chưa gắn cho ai nên không ảnh hưởng người dùng.`, okText: 'Xoá key' }))) return;
    if (action === 'toggle' && k.isActive && k.status === 'assigned' && !(await askConfirm({ title: 'Tắt key đã cấp?', message: `${k.assignedEmail} sẽ không dịch được bằng key này cho tới khi bật lại.`, okText: 'Tắt key' }))) return;
    setBusy(k.id);
    try { await call({ action, id: k.id, ...(action === 'toggle' ? { isActive: !k.isActive } : {}) }); await load(); }
    catch (e: any) { showToast(e?.message || 'Không xử lý được.', 'error'); }
    finally { setBusy(''); }
  };

  const shown = items.filter(k => filter === 'all' || k.status === filter);
  const input = 'h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:ring-2 focus:ring-indigo-500/30';
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <p className="text-sm font-semibold text-slate-900">Thêm key vào kho</p>
        {/* v13: cùng bố cục form "Thêm key hệ thống": Tên gợi nhớ, Nhà cung cấp, Giá trị key, Base URL */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block"><span className="text-xs text-slate-500">Tên gợi nhớ (không bắt buộc)</span>
            <input value={label} onChange={e => setLabel(e.target.value)} placeholder="VD: OpenRouter, lô tháng 12" maxLength={60} className={input + ' mt-1 w-full'} /></label>
          <label className="block"><span className="text-xs text-slate-500">Nhà cung cấp</span>
            <select value={provider} onChange={e => { setProvider(e.target.value); setBaseUrl(PRESET_BASE[e.target.value] ?? ''); }} className={input + ' mt-1 w-full'}>
              {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          <label className="block"><span className="text-xs text-slate-500">Giá trị key</span>
            <input type="password" autoComplete="off" value={value} onChange={e => setValue(e.target.value)} placeholder="sk-… (lưu xong không hiển thị lại)" className={input + ' mt-1 w-full font-mono'} /></label>
          <label className="block"><span className="text-xs text-slate-500">Base URL (để trống = theo nhà cung cấp)</span>
            <input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://… (cổng tương thích OpenAI)" className={input + ' mt-1 w-full font-mono'} /></label>
          <label className="block sm:col-span-2"><span className="text-xs text-slate-500">Cấp ngay cho email (không bắt buộc, để trống = để key trong kho)</span>
            <input type="email" list="sk-user-emails" value={addFor} onChange={e => setAddFor(e.target.value)} placeholder="email tài khoản MedTran" className={input + ' mt-1 w-full'} /></label>
        </div>
        <button type="button" onClick={add} disabled={busy === 'add' || value.trim().length < 12 || (provider === 'custom' && !baseUrl.trim())}
          className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold">
          {busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}{addFor.trim() ? 'Thêm và cấp key' : 'Thêm key'}
        </button>
      </div>

      {/* v16: cấp key trong kho cho một tài khoản cụ thể, không cần đơn mua gói Hỗ trợ lấy key */}
      <div ref={assignRef} className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
        <div>
          <p className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5"><UserPlus className="w-4 h-4 text-emerald-600" />Cấp key cho người</p>
          <p className="mt-0.5 text-xs text-slate-600">Nhập email tài khoản MedTran. Máy chủ gắn key cho tài khoản đó vĩnh viễn, giống khi duyệt gói Hỗ trợ lấy key. Người đó cần đăng nhập MedTran ít nhất một lần.</p>
        </div>
        <datalist id="sk-user-emails">{userEmails.slice(0, 500).map(e => <option key={e} value={e} />)}</datalist>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block"><span className="text-xs text-slate-500">Email tài khoản</span>
            <input type="email" list="sk-user-emails" value={toEmail} onChange={e => setToEmail(e.target.value)} placeholder="ten@gmail.com" className={input + ' mt-1 w-full'} /></label>
          <label className="block"><span className="text-xs text-slate-500">Key cấp</span>
            <select value={toKey} onChange={e => setToKey(e.target.value)} className={input + ' mt-1 w-full'}>
              <option value="">Key trống bất kỳ ({freeActive.length})</option>
              {freeActive.map(k => <option key={k.id} value={k.id}>{k.masked}{k.label ? ` · ${k.label}` : ''}</option>)}
            </select></label>
          <label className="block"><span className="text-xs text-slate-500">Ghi chú (không bắt buộc)</span>
            <input value={toReason} onChange={e => setToReason(e.target.value)} maxLength={200} placeholder="VD: tặng, bù lỗi" className={input + ' mt-1 w-full'} /></label>
        </div>
        <button type="button" onClick={assign} disabled={busy === 'assign' || !emailOk(toEmail) || freeActive.length === 0}
          className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold">
          {busy === 'assign' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}Cấp key
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">Còn trống <b className="text-slate-900">{free}</b> key · đã cấp {items.filter(k => k.status === 'assigned').length} · tổng {items.length}</p>
        <div className="flex items-center gap-2">
          <div className="inline-flex bg-slate-100 rounded-lg p-0.5" role="radiogroup" aria-label="Lọc">
            {([['all', 'Tất cả'], ['free', 'Còn trống'], ['assigned', 'Đã cấp']] as const).map(([id, name]) => (
              <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)}
                className={`px-2.5 h-7 rounded-md text-[11px] font-medium ${filter === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>{name}</button>
            ))}
          </div>
          <button type="button" onClick={load} aria-label="Tải lại" className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"><RefreshCw className="w-3.5 h-3.5" /></button>
        </div>
      </div>
      {free === 0 && !loading && <p className="text-xs text-rose-700">Kho đã hết key trống. Yêu cầu mua gói Hỗ trợ lấy key sẽ chưa duyệt được cho tới khi anh chị thêm key.</p>}

      {loading ? (
        <div className="py-8 flex justify-center text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : shown.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">Chưa có key nào.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {shown.map(k => (
            <li key={k.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-mono text-slate-900">{k.masked} <span className="font-sans text-slate-500">· {PROVIDERS.find(p => p.id === k.provider)?.name || 'Base URL riêng'}{k.label ? ` · ${k.label}` : ''}</span></p>
                <p className="mt-0.5 text-slate-500">
                  {k.status === 'assigned' ? <>Đã cấp cho <b className="text-slate-800 break-all">{k.assignedEmail || '—'}</b> ngày {day(k.assignedAt)}{k.assignedVia === 'admin' ? <span> · quản trị cấp{k.assignedBy ? ` (${k.assignedBy})` : ''}</span> : k.assignedVia?.startsWith('promo') ? <span> · qua mã {k.assignedVia.slice(6) || 'khuyến mại'}</span> : k.assignedVia === 'order' ? <span> · theo đơn mua gói</span> : null}</>
                    : <>Còn trống · thêm ngày {day(k.createdAt)}{k.revokedFromEmail ? <span className="text-slate-500"> · thu hồi từ {k.revokedFromEmail} ngày {day(k.revokedAt || 0)}{k.revokeReason ? `, lý do: ${k.revokeReason}` : ''}</span> : ''}</>}
                  {!k.isActive && <span className="ml-1.5 text-rose-700">· đang tắt</span>}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {k.status === 'free' && k.isActive && (
                  <button type="button" onClick={() => pickForAssign(k)} className="h-8 px-3 rounded-lg border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 font-medium">Cấp</button>
                )}
                <button type="button" onClick={() => act(k, 'toggle')} disabled={busy === k.id}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium">{k.isActive ? 'Tắt' : 'Bật'}</button>
                {canDelete && k.status === 'assigned' && <RevokeSupportKeyButton id={k.id} masked={k.masked} email={k.assignedEmail} getIdToken={getIdToken} showToast={showToast} onDone={load} />}
                {canDelete && k.status !== 'assigned' && (
                  <button type="button" onClick={() => act(k, 'delete')} disabled={busy === k.id} aria-label={`Xoá key ${k.masked}`}
                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50"><Trash2 className="w-3.5 h-3.5" /></button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
