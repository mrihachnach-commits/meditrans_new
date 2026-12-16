import { readApiJson } from '../../lib/apiError';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus, Trash2, Edit2, Loader2, Play, RefreshCcw, EyeOff, Zap, Power, Lock, Eye, Copy, Share2, Search, X, Users, Globe2, Archive, AlertTriangle, Check,
} from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';

/** Key hệ thống như máy chủ trả về: KHÔNG có giá trị key, chỉ bản che 4 ký tự cuối. */
type Scope = 'none' | 'all' | 'users';
interface Assignee { uid: string; email: string; name: string }
interface SystemKeyView {
  id: string; name: string; engine: string; provider: string; baseUrl: string; isActive: boolean;
  status: 'active' | 'error'; latencyMs: number | null; masked: string; createdAt: string | null;
  scope: Scope; minLevel: number; assignees: Assignee[]; sharedAt: string | null; lastTestMessage?: string;
}
interface UserLite { uid: string; email: string; name: string; level: number; blocked: boolean }

interface SystemShopAiKeyManagerProps {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string>;
}

const PRESET_BASE: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  shopaikey: 'https://api.shopaikey.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  coarena: 'https://coarena.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
};
const PROVIDERS: Array<[string, string]> = [
  ['gemini', 'Google Gemini (AIza…)'], ['shopaikey', 'ShopAIKey'], ['openrouter', 'OpenRouter'], ['coarena', 'Coarena'], ['openai', 'OpenAI'],
  ['deepseek', 'DeepSeek'], ['groq', 'Groq'], ['together', 'Together'], ['custom', 'Tuỳ chỉnh (nhập Base URL)'],
];
const LEVELS: Array<[number, string]> = [[1, 'Level 1 trở lên (mọi tài khoản)'], [2, 'Level 2 trở lên'], [3, 'Level 3 trở lên'], [4, 'Level 4 trở lên (Chuyên gia)'], [5, 'Chỉ Quản trị']];

type Filter = 'all' | 'none' | 'global' | 'users' | 'dup' | 'off';
type Sort = 'unshared' | 'newest' | 'name' | 'people';
const FILTERS: Array<[Filter, string]> = [['all', 'Tất cả'], ['none', 'Chưa chia sẻ'], ['global', 'Toàn hệ thống'], ['users', 'Từng người'], ['dup', 'Dùng chung nhiều người'], ['off', 'Đã tắt / lỗi']];

const inputCls = 'w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-200';

function ScopeBadge({ k }: { k: SystemKeyView }) {
  if (k.scope === 'none') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200"><Archive className="w-3 h-3" />Chưa chia sẻ</span>;
  if (k.scope === 'all') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200"><Globe2 className="w-3 h-3" />Toàn hệ thống · từ Level {k.minLevel}</span>;
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${k.assignees.length > 1 ? 'bg-orange-50 text-orange-700 border-orange-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}><Users className="w-3 h-3" />{k.assignees.length} người</span>;
}

/**
 * Kho key hệ thống. Mọi thao tác qua /api/admin/system-keys: trình duyệt chỉ thấy 4 ký tự cuối,
 * trừ khi quản trị có quyền "Xem giá trị key hệ thống" bấm xem / sao chép (máy chủ ghi dấu).
 * v12.20: chia sẻ từng key cho toàn hệ thống (từ Level chọn) hoặc từng người — để mỗi người một key, tránh dùng chung.
 */
export const SystemShopAiKeyManager: React.FC<SystemShopAiKeyManagerProps> = ({ showToast, getIdToken }) => {
  const [keys, setKeys] = useState<SystemKeyView[]>([]);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [canReveal, setCanReveal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newKey, setNewKey] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true, scope: 'none' as 'none' | 'all' });
  const [editData, setEditData] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: '', isActive: true });
  const [testingId, setTestingId] = useState<string | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { success: boolean; latencyMs?: number; message?: string; suggestProvider?: string }>>({});
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('unshared');
  const [sharing, setSharing] = useState<SystemKeyView | null>(null);

  const api = useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/system-keys', {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return readApiJson(r);
  }, [getIdToken]);

  const reload = useCallback(async () => {
    try {
      const data = await api('GET');
      setKeys(Array.isArray(data?.keys) ? data.keys : []);
      setUsers(Array.isArray(data?.users) ? data.users : []);
      setCanReveal(data?.canReveal !== false);
    } catch (e: any) {
      showToast('Không tải được kho key hệ thống: ' + (e?.message || ''), 'error');
    } finally {
      setLoading(false);
    }
  }, [api, showToast]);
  useEffect(() => { reload(); }, [reload]);

  const changed = () => window.dispatchEvent(new Event('meditrans:system-pool-changed'));

  // số key chia sẻ riêng của từng người (để tránh một người giữ nhiều key / nhiều người chung một key)
  const perUser = useMemo(() => {
    const m = new Map<string, string[]>();
    keys.forEach(k => { if (k.scope === 'users') k.assignees.forEach(a => m.set(a.uid, [...(m.get(a.uid) || []), k.id])); });
    return m;
  }, [keys]);
  const multiHolders = useMemo(() => [...perUser.entries()].filter(([, ids]) => ids.length > 1), [perUser]);
  const userById = useMemo(() => new Map(users.map(u => [u.uid, u])), [users]);

  // Xem / sao chép key: lấy từ máy chủ khi bấm, tự ẩn lại sau 30 giây
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const fetchValue = async (id: string): Promise<string> => String((await api('POST', { action: 'reveal', id }))?.value || '');
  const handleReveal = async (id: string) => {
    if (revealed[id]) { setRevealed(prev => { const n = { ...prev }; delete n[id]; return n; }); return; }
    try {
      const v = await fetchValue(id);
      setRevealed(prev => ({ ...prev, [id]: v }));
      setTimeout(() => setRevealed(prev => { const n = { ...prev }; delete n[id]; return n; }), 30_000);
    } catch (e: any) { showToast('Không xem được key: ' + (e?.message || ''), 'error'); }
  };
  const handleCopy = async (id: string) => {
    try {
      const v = revealed[id] || await fetchValue(id);
      await navigator.clipboard.writeText(v);
      showToast('Đã sao chép key vào bộ nhớ tạm.', 'success');
    } catch (e: any) { showToast('Không sao chép được key: ' + (e?.message || ''), 'error'); }
  };

  const handleAddKey = async () => {
    if (!newKey.value.trim()) { showToast('Vui lòng nhập giá trị API Key hệ thống', 'error'); return; }
    try {
      await api('POST', { action: 'add', name: newKey.name.trim() || `Key hệ thống #${keys.length + 1}`, value: newKey.value.trim(), provider: newKey.provider, baseUrl: newKey.baseUrl.trim(), isActive: newKey.isActive, scope: newKey.scope });
      showToast(newKey.scope === 'none' ? 'Đã thêm key vào kho (chưa chia sẻ). Bấm "Chia sẻ" để giao cho người dùng.' : 'Đã thêm key hệ thống', 'success');
      setNewKey({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true, scope: 'none' });
      setIsAdding(false);
      changed(); reload();
    } catch (e: any) { showToast('Lỗi thêm key hệ thống: ' + e.message, 'error'); }
  };
  const handleToggleActive = async (key: SystemKeyView) => {
    try { await api('POST', { action: 'toggle', id: key.id }); showToast(`Đã ${!key.isActive ? 'bật' : 'tắt'} key [${key.name}]`, 'info'); changed(); reload(); }
    catch (e: any) { showToast('Lỗi khi đổi trạng thái key: ' + e.message, 'error'); }
  };
  const handleSaveEdit = async (id: string) => {
    try {
      await api('POST', { action: 'update', id, name: editData.name, value: editData.value.trim() || undefined, provider: editData.provider, baseUrl: editData.baseUrl, isActive: editData.isActive });
      showToast('Đã cập nhật thông tin key hệ thống', 'success'); setEditingId(null); changed(); reload();
    } catch (e: any) { showToast('Lỗi cập nhật: ' + e.message, 'error'); }
  };
  const handleDelete = async (k: SystemKeyView) => {
    if (!await askConfirm(`Xoá key "${k.name}"?${k.scope === 'users' && k.assignees.length ? ` ${k.assignees.length} người đang dùng key này sẽ mất quyền (nếu không còn key nào khác, họ được báo).` : ''}`)) return;
    try { await api('POST', { action: 'delete', id: k.id }); showToast('Đã xoá key hệ thống', 'success'); changed(); reload(); }
    catch (e: any) { showToast('Lỗi khi xoá key: ' + e.message, 'error'); }
  };
  const handleTestSingleKey = async (key: SystemKeyView) => {
    setTestingId(key.id);
    try { const res = await api('POST', { action: 'test', id: key.id }); setTestResults(prev => ({ ...prev, [key.id]: res })); }
    catch (e: any) { setTestResults(prev => ({ ...prev, [key.id]: { success: false, message: e.message || 'Lỗi thử nghiệm' } })); }
    finally { setTestingId(null); }
  };
  const handleTestAllKeys = async () => {
    if (!keys.length) return;
    setIsTestingAll(true);
    showToast('Đang kiểm tra toàn bộ key hệ thống...', 'info');
    for (const k of keys) await handleTestSingleKey(k);
    await reload();
    setIsTestingAll(false);
    showToast('Đã kiểm tra xong kho key hệ thống', 'success');
  };

  const counts = {
    total: keys.length, active: keys.filter(k => k.isActive).length,
    none: keys.filter(k => k.scope === 'none').length, global: keys.filter(k => k.scope === 'all').length, users: keys.filter(k => k.scope === 'users').length,
    dup: keys.filter(k => k.scope === 'users' && k.assignees.length > 1).length, off: keys.filter(k => !k.isActive || k.status === 'error').length,
  };
  const needle = q.trim().toLowerCase();
  const shown = keys
    .filter(k => filter === 'all' || (filter === 'none' && k.scope === 'none') || (filter === 'global' && k.scope === 'all') || (filter === 'users' && k.scope === 'users')
      || (filter === 'dup' && k.scope === 'users' && k.assignees.length > 1) || (filter === 'off' && (!k.isActive || k.status === 'error')))
    .filter(k => !needle || [k.name, k.provider, k.masked, ...k.assignees.flatMap(a => [a.email, a.name])].some(v => String(v || '').toLowerCase().includes(needle)))
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'vi');
      if (sort === 'newest') return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      if (sort === 'people') return (b.scope === 'users' ? b.assignees.length : -1) - (a.scope === 'users' ? a.assignees.length : -1);
      const rank = (k: SystemKeyView) => (k.scope === 'none' ? 0 : k.scope === 'users' ? 1 : 2);
      return rank(a) - rank(b) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
  const filterCount: Record<Filter, number> = { all: counts.total, none: counts.none, global: counts.global, users: counts.users, dup: counts.dup, off: counts.off };

  return (
    <div className="space-y-5 @container">
      <div className="bg-white border border-slate-200 p-5 rounded-2xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-8 h-8 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center"><Zap className="w-4 h-4" /></span>
              <h3 className="text-lg font-semibold text-slate-900">Kho key hệ thống</h3>
            </div>
            <p className="text-xs text-slate-500 max-w-2xl">Chia sẻ từng key cho <b>toàn hệ thống</b> (từ Level bạn chọn) hoặc cho <b>từng người</b> ở bất kỳ Level nào. Người được chia sẻ dùng như key bình thường nhưng không bao giờ thấy giá trị key, và chỉ được báo "được chia sẻ key hệ thống" (không biết số key). Mẹo: mỗi người một key riêng để không ai dùng chung, tránh hết lượt.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={handleTestAllKeys} disabled={isTestingAll || !keys.length} className="h-9 px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-sm inline-flex items-center gap-1.5 disabled:opacity-50">
              {isTestingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}Kiểm tra toàn bộ
            </button>
            <button onClick={() => setIsAdding(v => !v)} className="h-9 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm inline-flex items-center gap-1.5"><Plus className="w-4 h-4" />Thêm key</button>
          </div>
        </div>
        <div className="grid grid-cols-2 @lg:grid-cols-5 gap-2">
          {([['Tổng / đang bật', `${counts.total} / ${counts.active}`, ''], ['Chưa chia sẻ', counts.none, 'text-amber-700'], ['Toàn hệ thống', counts.global, 'text-sky-700'], ['Từng người', counts.users, 'text-emerald-700'], ['Người có từ 2 key riêng', multiHolders.length, multiHolders.length ? 'text-orange-700' : '']] as Array<[string, any, string]>).map(([l, v, c]) => (
            <div key={l} className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-100"><span className="text-[11px] text-slate-500 block">{l}</span><span className={`text-lg font-medium tabular-nums ${c || 'text-slate-900'}`}>{v}</span></div>
          ))}
        </div>
        {multiHolders.length > 0 && (
          <p className="text-xs text-orange-800 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2 flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Có người đang giữ nhiều key riêng: {multiHolders.slice(0, 4).map(([uid, ids]) => `${userById.get(uid)?.email || uid} (${ids.length})`).join(', ')}{multiHolders.length > 4 ? '…' : ''}. Nếu muốn mỗi người một key, bỏ bớt trong nút "Chia sẻ".</span></p>
        )}
      </div>

      {isAdding && (
        <div className="p-5 bg-white border border-indigo-100 rounded-2xl space-y-3">
          <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-800">Thêm key hệ thống</span><button onClick={() => setIsAdding(false)} className="text-slate-400 hover:text-slate-600" aria-label="Đóng"><X className="w-4 h-4" /></button></div>
          <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
            <label className="block"><span className="text-xs text-slate-500">Tên gợi nhớ</span><input value={newKey.name} onChange={e => setNewKey({ ...newKey, name: e.target.value })} placeholder="VD: OpenRouter #3 — BS Lan" className={inputCls + ' mt-1'} /></label>
            <label className="block"><span className="text-xs text-slate-500">Nhà cung cấp</span>
              <select value={newKey.provider} onChange={e => setNewKey({ ...newKey, provider: e.target.value, baseUrl: PRESET_BASE[e.target.value] ?? '' })} className={inputCls + ' mt-1'}>{PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="block"><span className="text-xs text-slate-500">Giá trị key</span><input type="password" autoComplete="off" value={newKey.value} onChange={e => { const v = e.target.value; const g = /^(AIza|AQ\.)/.test(v.trim()); setNewKey(prev => ({ ...prev, value: v, ...(g ? { provider: 'gemini', baseUrl: PRESET_BASE.gemini } : {}) })); }} placeholder="sk-… (lưu xong không hiển thị lại)" className={inputCls + ' mt-1 font-mono'} /></label>
            <label className="block"><span className="text-xs text-slate-500">Base URL (để trống = theo nhà cung cấp)</span><input value={newKey.baseUrl} onChange={e => setNewKey({ ...newKey, baseUrl: e.target.value })} className={inputCls + ' mt-1 font-mono'} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-4 justify-between">
            <div className="flex flex-wrap gap-4 text-sm text-slate-700">
              <label className="inline-flex items-center gap-2"><input type="radio" checked={newKey.scope === 'none'} onChange={() => setNewKey({ ...newKey, scope: 'none' })} />Cất kho, chia sẻ sau</label>
              <label className="inline-flex items-center gap-2"><input type="radio" checked={newKey.scope === 'all'} onChange={() => setNewKey({ ...newKey, scope: 'all' })} />Toàn hệ thống (Level 4+)</label>
              <label className="inline-flex items-center gap-2"><input type="checkbox" checked={newKey.isActive} onChange={e => setNewKey({ ...newKey, isActive: e.target.checked })} />Bật ngay</label>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setIsAdding(false)} className="h-9 px-4 bg-slate-100 rounded-lg text-sm text-slate-600">Huỷ</button>
              <button onClick={handleAddKey} className="h-9 px-4 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">Lưu vào kho</button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm tên key, nhà cung cấp, email người dùng" className={inputCls + ' pl-9'} />
        </label>
        <select value={sort} onChange={e => setSort(e.target.value as Sort)} className="h-9 px-2 rounded-lg border border-slate-200 text-sm bg-white" aria-label="Sắp xếp">
          <option value="unshared">Chưa chia sẻ lên đầu</option><option value="newest">Mới thêm trước</option><option value="name">Tên A–Z</option><option value="people">Nhiều người dùng nhất</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc key">
        {FILTERS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={filter === id} onClick={() => setFilter(id)}
            className={`h-8 px-3 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 ${filter === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
            {label}<span className={`tabular-nums ${filter === id ? 'text-white/70' : 'text-slate-400'}`}>{filterCount[id]}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 text-sm">{keys.length ? 'Không có key nào khớp bộ lọc.' : 'Chưa có key hệ thống nào. Bấm "Thêm key".'}</div>
      ) : (
        <div className="space-y-2">
          {shown.map(k => {
            const isEditing = editingId === k.id;
            const res = testResults[k.id];
            return (
              <div key={k.id} className={`bg-white border rounded-2xl p-4 ${k.isActive ? 'border-slate-200' : 'border-slate-200 bg-slate-50/60'}`}>
                <div className="grid grid-cols-1 @3xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_auto] gap-3 items-start">
                  <div className="min-w-0 space-y-1">
                    {isEditing ? (
                      <div className="space-y-2">
                        <input value={editData.name} onChange={e => setEditData({ ...editData, name: e.target.value })} className={inputCls} aria-label="Tên key" />
                        <select value={editData.provider} onChange={e => setEditData({ ...editData, provider: e.target.value })} className={inputCls} aria-label="Nhà cung cấp">{PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                        <input type="password" autoComplete="off" placeholder="Giá trị mới (để trống = giữ key cũ)" value={editData.value} onChange={e => setEditData({ ...editData, value: e.target.value })} className={inputCls + ' font-mono'} />
                        <input placeholder="Base URL (để trống = theo nhà cung cấp)" value={editData.baseUrl} onChange={e => setEditData({ ...editData, baseUrl: e.target.value })} className={inputCls + ' font-mono text-xs'} />
                      </div>
                    ) : (
                      <>
                        <p className={`text-sm font-semibold truncate ${k.isActive ? 'text-slate-900' : 'text-slate-500'}`}>{k.name}</p>
                        <p className="text-[11px] text-slate-400 font-mono truncate">{k.provider || k.engine}{k.baseUrl ? ` · ${k.baseUrl}` : ''}</p>
                        <div className="flex items-center gap-1.5 text-xs font-mono text-slate-600">
                          <Lock className="w-3 h-3 text-slate-400 shrink-0" /><span className="break-all">{revealed[k.id] || k.masked}</span>
                          {canReveal && <>
                            <button onClick={() => handleReveal(k.id)} className="p-1 text-slate-400 hover:text-slate-700" title={revealed[k.id] ? 'Ẩn key' : 'Xem key (tự ẩn sau 30 giây)'} aria-label={revealed[k.id] ? 'Ẩn key' : 'Xem key'}>{revealed[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button>
                            <button onClick={() => handleCopy(k.id)} className="p-1 text-slate-400 hover:text-indigo-600" title="Sao chép key" aria-label="Sao chép key"><Copy className="w-3.5 h-3.5" /></button>
                          </>}
                        </div>
                      </>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <ScopeBadge k={k} />
                    {k.scope === 'users' && (
                      <div className="flex flex-wrap gap-1">
                        {k.assignees.slice(0, 4).map(a => {
                          const many = (perUser.get(a.uid) || []).length > 1;
                          return <span key={a.uid} title={many ? 'Người này đang giữ nhiều key riêng' : a.name} className={`text-[11px] px-1.5 py-0.5 rounded-md border ${many ? 'bg-orange-50 border-orange-200 text-orange-800' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>{a.email || a.uid}</span>;
                        })}
                        {k.assignees.length > 4 && <span className="text-[11px] px-1.5 py-0.5 text-slate-500">+{k.assignees.length - 4}</span>}
                      </div>
                    )}
                    {k.scope === 'none' && <p className="text-[11px] text-slate-400">Chưa ai dùng key này.</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 @3xl:justify-end">
                    {isEditing ? (
                      <>
                        <button onClick={() => setEditingId(null)} className="h-8 px-3 bg-slate-100 rounded-lg text-xs">Huỷ</button>
                        <button onClick={() => handleSaveEdit(k.id)} className="h-8 px-3 bg-indigo-600 text-white rounded-lg text-xs font-medium">Lưu</button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => setSharing(k)} className="h-8 px-3 rounded-lg text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 inline-flex items-center gap-1.5"><Share2 className="w-3.5 h-3.5" />Chia sẻ</button>
                        <button onClick={() => handleToggleActive(k)} className={`h-8 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 ${k.isActive ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}`}><Power className="w-3.5 h-3.5" />{k.isActive ? 'Bật' : 'Tắt'}</button>
                        {res && <span title={res.message || ''} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${res.success ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>{res.success ? `${res.latencyMs || 0}ms` : 'Lỗi'}</span>}
                        {!res && k.status === 'error' && <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-600">Lỗi lần thử trước</span>}
                        <button onClick={() => handleTestSingleKey(k)} disabled={testingId === k.id} className="p-2 hover:bg-slate-100 text-slate-600 rounded-lg" title="Chạy thử" aria-label="Chạy thử">{testingId === k.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Play className="w-3.5 h-3.5" />}</button>
                        <button onClick={() => { setEditingId(k.id); setEditData({ name: k.name, value: '', provider: k.provider || 'shopaikey', baseUrl: k.baseUrl || '', isActive: k.isActive }); }} className="p-2 hover:bg-indigo-50 text-indigo-600 rounded-lg" title="Chỉnh sửa" aria-label="Chỉnh sửa"><Edit2 className="w-3.5 h-3.5" /></button>
                        <button onClick={() => handleDelete(k)} className="p-2 hover:bg-rose-50 text-rose-600 rounded-lg" title="Xoá" aria-label="Xoá"><Trash2 className="w-3.5 h-3.5" /></button>
                      </>
                    )}
                  </div>
                </div>
                {(() => {
                  const msg = res?.message || (k.status === 'error' ? k.lastTestMessage : '');
                  if (!msg || isEditing) return null;
                  const bad = res ? !res.success : k.status === 'error';
                  const sug = res?.suggestProvider;
                  return (
                    <div className={`mt-3 text-xs rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 ${bad ? 'bg-rose-50 text-rose-800 border border-rose-100' : 'bg-slate-50 text-slate-600 border border-slate-100'}`}>
                      <span className="flex-1 min-w-[200px] break-words">{msg}</span>
                      {sug && (
                        <button onClick={async () => {
                          try { await api('POST', { action: 'update', id: k.id, provider: sug, baseUrl: '' }); showToast(`Đã đổi nhà cung cấp sang ${sug}. Đang chạy thử lại…`, 'info'); await reload(); await handleTestSingleKey({ ...k, provider: sug }); }
                          catch (e: any) { showToast('Không đổi được nhà cung cấp: ' + e.message, 'error'); }
                        }} className="h-7 px-2.5 rounded-md bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100">Đổi sang {PROVIDERS.find(p => p[0] === sug)?.[1] || sug}</button>
                      )}
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {sharing && (
        <ShareDialog k={sharing} users={users} perUser={perUser} onClose={() => setSharing(null)}
          onSave={async (scope, minLevel, assignees) => {
            await api('POST', { action: 'share', id: sharing.id, scope, minLevel, assignees });
            showToast(scope === 'none' ? 'Đã thu hồi chia sẻ, key cất trong kho.' : scope === 'all' ? `Đã chia sẻ cho toàn hệ thống từ Level ${minLevel}.` : `Đã chia sẻ cho ${assignees.length} người. Người mới được chia sẻ nhận thông báo.`, 'success');
            setSharing(null); changed(); reload();
          }} onError={m => showToast(m, 'error')} />
      )}
    </div>
  );
};

function ShareDialog({ k, users, perUser, onClose, onSave, onError }: {
  k: SystemKeyView; users: UserLite[]; perUser: Map<string, string[]>;
  onClose: () => void; onSave: (scope: Scope, minLevel: number, assignees: string[]) => Promise<void>; onError: (m: string) => void;
}) {
  const [scope, setScope] = useState<Scope>(k.scope);
  const [minLevel, setMinLevel] = useState(k.minLevel || 4);
  const [sel, setSel] = useState<Set<string>>(new Set(k.assignees.map(a => a.uid)));
  const [q, setQ] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const [busy, setBusy] = useState(false);
  const others = (uid: string) => (perUser.get(uid) || []).filter(id => id !== k.id).length;
  const needle = q.trim().toLowerCase();
  const list = users
    .filter(u => !u.blocked || sel.has(u.uid))
    .filter(u => !needle || u.email.toLowerCase().includes(needle) || u.name.toLowerCase().includes(needle))
    .filter(u => !onlyFree || sel.has(u.uid) || others(u.uid) === 0)
    .sort((a, b) => Number(sel.has(b.uid)) - Number(sel.has(a.uid)) || others(a.uid) - others(b.uid) || a.email.localeCompare(b.email));
  const save = async () => {
    setBusy(true);
    try { await onSave(scope, minLevel, [...sel]); } catch (e: any) { onError(e?.message || 'Không lưu được.'); } finally { setBusy(false); }
  };
  const opt = (v: Scope, icon: React.ReactNode, title: string, hint: string) => (
    <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${scope === v ? 'border-indigo-400 bg-indigo-50/50' : 'border-slate-200 hover:bg-slate-50'}`}>
      <input type="radio" className="mt-1" checked={scope === v} onChange={() => setScope(v)} />
      <span className="min-w-0"><span className="text-sm font-medium text-slate-900 inline-flex items-center gap-1.5">{icon}{title}</span><span className="block text-xs text-slate-500">{hint}</span></span>
    </label>
  );
  return (
    <div className="fixed inset-0 z-[170] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Chia sẻ key hệ thống">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[90dvh]">
        <div className="p-5 pb-3 flex items-start justify-between gap-3 border-b border-slate-100">
          <div className="min-w-0"><h3 className="text-base font-semibold text-slate-900">Chia sẻ "{k.name}"</h3><p className="text-xs text-slate-500 font-mono">{k.masked}</p></div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Đóng"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">
          {opt('none', <Archive className="w-4 h-4 text-amber-600" />, 'Chưa chia sẻ', 'Cất trong kho, không ai dùng.')}
          {opt('all', <Globe2 className="w-4 h-4 text-sky-600" />, 'Toàn hệ thống', 'Mọi tài khoản từ Level đã chọn dùng chung, xoay vòng với các key toàn hệ thống khác.')}
          {scope === 'all' && (
            <select value={minLevel} onChange={e => setMinLevel(Number(e.target.value))} className={inputCls} aria-label="Từ Level">{LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          )}
          {opt('users', <Users className="w-4 h-4 text-emerald-600" />, 'Từng người cụ thể', 'Chỉ những người được chọn (mọi Level). Họ dùng key này trước, chỉ báo "được chia sẻ key hệ thống".')}
          {scope === 'users' && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 items-center">
                <label className="relative flex-1 min-w-[180px]"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm email hoặc tên" className={inputCls + ' pl-9'} /></label>
                <label className="text-xs text-slate-600 inline-flex items-center gap-1.5 select-none"><input type="checkbox" checked={onlyFree} onChange={e => setOnlyFree(e.target.checked)} />Chỉ người chưa có key riêng</label>
              </div>
              <p className="text-xs text-slate-500 tabular-nums">Đã chọn {sel.size} người</p>
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[40dvh] overflow-y-auto">
                {list.length === 0 && <p className="p-4 text-center text-xs text-slate-400">Không có tài khoản phù hợp.</p>}
                {list.slice(0, 300).map(u => {
                  const n = others(u.uid), on = sel.has(u.uid);
                  return (
                    <label key={u.uid} className={`flex items-center gap-3 px-3 py-2 cursor-pointer ${on ? 'bg-indigo-50/40' : 'hover:bg-slate-50'}`}>
                      <input type="checkbox" checked={on} onChange={e => setSel(s => { const x = new Set(s); e.target.checked ? x.add(u.uid) : x.delete(u.uid); return x; })} />
                      <span className="min-w-0 flex-1"><span className="text-sm text-slate-800 truncate block">{u.email}</span>{u.name && <span className="text-xs text-slate-500 truncate block">{u.name}</span>}</span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">Level {u.level}</span>
                      {n > 0 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200 shrink-0" title="Đã có key riêng khác — chọn nữa sẽ thành nhiều key">đã có {n} key</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
          <button onClick={onClose} className="h-9 px-4 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
          <button onClick={save} disabled={busy || (scope === 'users' && !sel.size)} className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Lưu chia sẻ
          </button>
        </div>
      </div>
    </div>
  );
}
