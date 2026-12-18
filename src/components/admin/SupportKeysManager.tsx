/**
 * v13: Quản trị → Kho key hỗ trợ (gói "Hỗ trợ lấy key"). Quyền "Key hệ thống"; Level 6 luôn có.
 * Kho này tách riêng khỏi key hệ thống và key người dùng tự thêm. Duyệt gói Hỗ trợ lấy key ở "Duyệt nâng hạng"
 * → máy chủ gắn MỘT key còn trống cho người mua, vĩnh viễn. Key luôn được che bớt, không hiện đầy đủ ở đây.
 */
import React from 'react';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';

type Toast = (m: string, t: 'success' | 'error' | 'info') => void;
type Item = { id: string; masked: string; provider: string; label: string; isActive: boolean; status: 'free' | 'assigned'; assignedEmail: string; assignedAt: number; createdAt: number; revokedAt?: number; revokedBy?: string; revokeReason?: string; revokedFromEmail?: string };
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
    if (!(await askConfirm({ title: 'Thu hồi key hỗ trợ?', danger: true, okText: 'Thu hồi',
      message: `Gỡ key ${masked} khỏi ${email || 'tài khoản này'} ngay. Từ lúc này người đó không dịch được bằng key này. Key về lại trạng thái trống để cấp cho người mua khác. Người đó nhận thông báo ở chuông.` }))) return;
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
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className="h-8 px-3 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 text-xs font-medium">Thu hồi</button>
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
      <input value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder="Lý do (không bắt buộc)" aria-label="Lý do thu hồi"
        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs outline-none focus:ring-2 focus:ring-rose-500/30 flex-1 min-w-[160px]" />
      <button type="button" onClick={go} disabled={busy} className="h-8 px-3 inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold">
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}Thu hồi</button>
      <button type="button" onClick={() => { setOpen(false); setReason(''); }} className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs">Huỷ</button>
    </div>
  );
};
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—');

export const SupportKeysManager: React.FC<{ showToast: Toast; getIdToken: () => Promise<string>; canDelete: boolean }> = ({ showToast, getIdToken, canDelete }) => {
  const [items, setItems] = React.useState<Item[]>([]);
  const [free, setFree] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState('');
  const [value, setValue] = React.useState('');
  const [provider, setProvider] = React.useState('openrouter');
  const [baseUrl, setBaseUrl] = React.useState(PRESET_BASE.openrouter);
  const [label, setLabel] = React.useState('');
  const [filter, setFilter] = React.useState<'all' | 'free' | 'assigned'>('all');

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
    catch (e: any) { showToast(e?.message || 'Không đọc được kho key hỗ trợ.', 'error'); }
    finally { setLoading(false); }
  }, [call, showToast]);
  React.useEffect(() => { load(); }, [load]);

  const add = async () => {
    setBusy('add');
    try {
      await call({ action: 'add', value: value.trim(), provider: provider === 'custom' ? '' : provider, baseUrl: baseUrl.trim(), label: label.trim() });
      setValue(''); setLabel('');
      showToast('Đã thêm key vào kho hỗ trợ.', 'success');
      await load();
    } catch (e: any) { showToast(e?.message || 'Chưa thêm được key.', 'error'); }
    finally { setBusy(''); }
  };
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
        </div>
        <button type="button" onClick={add} disabled={busy === 'add' || value.trim().length < 12 || (provider === 'custom' && !baseUrl.trim())}
          className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold">
          {busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}Thêm key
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
                  {k.status === 'assigned' ? <>Đã cấp cho <b className="text-slate-800 break-all">{k.assignedEmail || '—'}</b> ngày {day(k.assignedAt)}</>
                    : <>Còn trống · thêm ngày {day(k.createdAt)}{k.revokedFromEmail ? <span className="text-slate-500"> · thu hồi từ {k.revokedFromEmail} ngày {day(k.revokedAt || 0)}{k.revokeReason ? `, lý do: ${k.revokeReason}` : ''}</span> : ''}</>}
                  {!k.isActive && <span className="ml-1.5 text-rose-700">· đang tắt</span>}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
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
