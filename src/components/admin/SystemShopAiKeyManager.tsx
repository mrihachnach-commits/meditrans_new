import { readApiJson } from '../../lib/apiError';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Plus, Trash2, Edit2, Loader2, Play, RefreshCcw, EyeOff, Zap, Power, Lock, Eye, Copy, Share2, Search, X, Users, Globe2, Archive, AlertTriangle, Check,
  ChevronLeft, ChevronRight, ListPlus, FlaskConical,
} from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';
import { staffCan } from '../../services/staffAccess';

/** Key hệ thống như máy chủ trả về: KHÔNG có giá trị key, chỉ bản che 4 ký tự cuối. */
type Scope = 'none' | 'all' | 'users';
interface Assignee { uid: string; email: string; name: string }
interface SystemKeyView {
  id: string; name: string; engine: string; provider: string; baseUrl: string; isActive: boolean;
  status: 'active' | 'error'; latencyMs: number | null; masked: string; createdAt: string | null;
  scope: Scope; minLevel: number; assignees: Assignee[]; sharedAt: string | null; lastTestMessage?: string;
  /** v12.22.1: nằm trong nhóm dịch thử (độc lập với chia sẻ) */
  trial?: boolean;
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
const provName = (id: string) => (PROVIDERS.find(p => p[0] === id)?.[1] || id || '—').replace(' (AIza…)', '').replace(' (nhập Base URL)', '');
const LEVELS: Array<[number, string]> = [[1, 'Level 1 trở lên (mọi tài khoản)'], [2, 'Level 2 trở lên'], [3, 'Level 3 trở lên'], [4, 'Level 4 trở lên (Chuyên gia)'], [5, 'Chỉ Quản trị']];
const PAGE_SIZES = [10, 20, 50, 100, 200];

type Filter = 'all' | 'none' | 'global' | 'users' | 'dup' | 'off';
/** v12.22.1: hai nhóm key — chia sẻ cho người dùng / dịch thử cho tài khoản chưa có key (một key có thể ở cả hai) */
type Group = 'all' | 'share' | 'trial';
const isGeminiKey = (k: { provider?: string }) => k.provider === 'gemini';
type Sort = 'unshared' | 'newest' | 'name' | 'people';
const FILTERS: Array<[Filter, string]> = [['all', 'Tất cả'], ['none', 'Chưa chia sẻ'], ['global', 'Toàn hệ thống'], ['users', 'Từng người'], ['dup', 'Dùng chung nhiều người'], ['off', 'Đã tắt / lỗi']];

function TrialChip({ k, busy, onToggle }: { k: SystemKeyView; busy: boolean; onToggle: () => void }) {
  if (!isGeminiKey(k)) return null;
  return k.trial
    ? <button type="button" disabled={busy} onClick={onToggle} title="Đang trong nhóm dịch thử — bấm để bỏ ra" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-violet-50 text-violet-700 border border-violet-200 whitespace-nowrap hover:bg-violet-100 disabled:opacity-50"><FlaskConical className="w-3 h-3" />Dịch thử<X className="w-3 h-3 opacity-60" /></button>
    : <button type="button" disabled={busy} onClick={onToggle} title="Thêm key này vào nhóm dịch thử" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-dashed border-slate-300 text-slate-500 whitespace-nowrap hover:border-violet-300 hover:text-violet-700 disabled:opacity-50"><Plus className="w-3 h-3" />Dịch thử</button>;
}

const inputCls = 'w-full h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-200';

function ScopeBadge({ k }: { k: SystemKeyView }) {
  if (k.scope === 'none') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap"><Archive className="w-3 h-3" />Chưa chia sẻ</span>;
  if (k.scope === 'all') return <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200 whitespace-nowrap"><Globe2 className="w-3 h-3" />Toàn hệ thống · L{k.minLevel}+</span>;
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${'bg-emerald-50 text-emerald-700 border-emerald-200'}`}><Users className="w-3 h-3" />{k.assignees.length} người</span>;
}

/**
 * Kho key share (v14: trước là Kho key hệ thống). Mọi thao tác qua /api/admin/system-keys: trình duyệt chỉ thấy 4 ký tự cuối,
 * trừ khi quản trị có quyền "Xem giá trị key hệ thống" bấm xem / sao chép (máy chủ ghi dấu).
 * v12.20: chia sẻ từng key cho toàn hệ thống (từ Level chọn) hoặc từng người.
 * v12.21.3: dạng bảng có phân trang, chọn nhiều key để thao tác hàng loạt, thêm hàng loạt tự nhận diện nhà cung cấp.
 */
export const SystemShopAiKeyManager: React.FC<SystemShopAiKeyManagerProps> = ({ showToast, getIdToken }) => {
  const [keys, setKeys] = useState<SystemKeyView[]>([]);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [canReveal, setCanReveal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState<'' | 'one' | 'bulk'>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newKey, setNewKey] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true, scope: 'none' as 'none' | 'all', trial: false });
  const [bulk, setBulk] = useState({ text: '', fallback: 'shopaikey', scope: 'none' as 'none' | 'all', isActive: true, trial: false });
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<Array<{ line: number; ok: boolean; name?: string; provider?: string; how?: string; masked?: string; reason?: string; trial?: boolean }> | null>(null);
  const [editData, setEditData] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: '', isActive: true });
  const [testingId, setTestingId] = useState<string | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { success: boolean; latencyMs?: number; message?: string; suggestProvider?: string }>>({});
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [group, setGroup] = useState<Group>('all');
  const [trialBusy, setTrialBusy] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('unshared');
  const [sharing, setSharing] = useState<SystemKeyView | null>(null);
  const [pageSize, setPageSize] = useState<number>(() => { try { const n = Number(localStorage.getItem('mt_syskeys_page')); return PAGE_SIZES.includes(n) ? n : 20; } catch { return 20; } });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpBusy, setBulkOpBusy] = useState(false);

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
      const list: SystemKeyView[] = Array.isArray(data?.keys) ? data.keys : [];
      setKeys(list);
      setUsers(Array.isArray(data?.users) ? data.users : []);
      setCanReveal(data?.canReveal !== false);
      setSelected(prev => new Set([...prev].filter(id => list.some(k => k.id === id))));
    } catch (e: any) {
      showToast('Không tải được kho key hệ thống: ' + (e?.message || ''), 'error');
    } finally {
      setLoading(false);
    }
  }, [api, showToast]);
  useEffect(() => { reload(); }, [reload]);

  const changed = () => window.dispatchEvent(new Event('meditrans:system-pool-changed'));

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
      await api('POST', { action: 'add', name: newKey.name.trim(), value: newKey.value.trim(), provider: newKey.provider, baseUrl: newKey.baseUrl.trim(), isActive: newKey.isActive, scope: newKey.scope, trial: newKey.trial && newKey.provider === 'gemini' });
      showToast(newKey.scope === 'none' ? 'Đã thêm key vào kho (chưa chia sẻ). Bấm "Chia sẻ" để giao cho người dùng.' : 'Đã thêm key hệ thống', 'success');
      setNewKey({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true, scope: 'none', trial: false });
      setPanel('');
      changed(); reload();
    } catch (e: any) { showToast('Lỗi thêm key hệ thống: ' + e.message, 'error'); }
  };
  const bulkLines = bulk.text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const handleBulkAdd = async () => {
    if (!bulkLines.length) { showToast('Dán ít nhất một key, mỗi dòng một key.', 'error'); return; }
    if (bulkLines.length > 60) { showToast('Mỗi lần tối đa 60 key.', 'error'); return; }
    setBulkBusy(true); setBulkResult(null);
    try {
      const j = await api('POST', { action: 'bulkAdd', lines: bulk.text.split(/\r?\n/), fallbackProvider: bulk.fallback, scope: bulk.scope, isActive: bulk.isActive, trial: bulk.trial });
      setBulkResult(j.results || []);
      showToast(`Đã thêm ${j.added || 0} key${(j.results || []).length - (j.added || 0) ? `, bỏ qua ${(j.results || []).length - (j.added || 0)} dòng` : ''}.`, j.added ? 'success' : 'info');
      if (j.added) { setBulk(b => ({ ...b, text: '' })); changed(); reload(); }
    } catch (e: any) { showToast('Không thêm được: ' + (e?.message || ''), 'error'); }
    finally { setBulkBusy(false); }
  };
  const handleToggleActive = async (key: SystemKeyView) => {
    try { await api('POST', { action: 'toggle', id: key.id }); showToast(`Đã ${!key.isActive ? 'bật' : 'tắt'} key [${key.name}]`, 'info'); changed(); reload(); }
    catch (e: any) { showToast('Lỗi khi đổi trạng thái key: ' + e.message, 'error'); }
  };
  const handleToggleTrial = async (key: SystemKeyView) => {
    setTrialBusy(key.id);
    try { await api('POST', { action: 'trial', id: key.id, trial: !key.trial }); showToast(key.trial ? `Đã bỏ [${key.name}] khỏi nhóm dịch thử` : `Đã thêm [${key.name}] vào nhóm dịch thử`, 'success'); changed(); await reload(); }
    catch (e: any) { showToast('Không đổi được nhóm dịch thử: ' + (e?.message || ''), 'error'); }
    finally { setTrialBusy(null); }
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
  const testMany = async (list: SystemKeyView[]) => {
    if (!list.length) return;
    setIsTestingAll(true);
    showToast(`Đang chạy thử ${list.length} key...`, 'info');
    // 4 key song song cho nhanh mà không dồn nhà cung cấp
    for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(k => handleTestSingleKey(k)));
    await reload();
    setIsTestingAll(false);
    showToast('Đã chạy thử xong', 'success');
  };
  const runBulk = async (op: 'enable' | 'disable' | 'delete' | 'scope' | 'trial', extra: any = {}) => {
    const ids = [...selected];
    if (!ids.length) return;
    if (op === 'delete' && !await askConfirm(`Xoá ${ids.length} key đã chọn? Người dùng mất key riêng cuối cùng sẽ được báo.`)) return;
    setBulkOpBusy(true);
    try { const j = await api('POST', { action: 'bulk', op, ids, ...extra }); showToast(`Đã cập nhật ${j.count} key.` + (j.skipped ? ` Bỏ qua ${j.skipped} key không phải Gemini (nhóm dịch thử chỉ nhận key Gemini).` : ''), 'success'); if (op === 'delete') setSelected(new Set()); changed(); await reload(); }
    catch (e: any) { showToast('Không thực hiện được: ' + (e?.message || ''), 'error'); }
    finally { setBulkOpBusy(false); }
  };

  const counts = {
    total: keys.length, active: keys.filter(k => k.isActive).length,
    none: keys.filter(k => k.scope === 'none').length, global: keys.filter(k => k.scope === 'all').length, users: keys.filter(k => k.scope === 'users').length,
    dup: keys.filter(k => k.scope === 'users' && k.assignees.length > 1).length, off: keys.filter(k => !k.isActive || k.status === 'error').length,
    share: keys.filter(k => k.scope !== 'none').length,
    trial: keys.filter(k => k.trial).length, trialOn: keys.filter(k => k.trial && k.isActive && k.status !== 'error').length,
    gemini: keys.filter(isGeminiKey).length,
  };
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => keys
    .filter(k => group === 'all' || (group === 'share' && k.scope !== 'none') || (group === 'trial' && (k.trial || isGeminiKey(k))))
    .filter(k => filter === 'all' || (filter === 'none' && k.scope === 'none') || (filter === 'global' && k.scope === 'all') || (filter === 'users' && k.scope === 'users')
      || (filter === 'dup' && k.scope === 'users' && k.assignees.length > 1) || (filter === 'off' && (!k.isActive || k.status === 'error')))
    .filter(k => !needle || [k.name, k.provider, provName(k.provider), k.masked, ...k.assignees.flatMap(a => [a.email, a.name])].some(v => String(v || '').toLowerCase().includes(needle)))
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'vi', { numeric: true });
      if (sort === 'newest') return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      if (sort === 'people') return (b.scope === 'users' ? b.assignees.length : -1) - (a.scope === 'users' ? a.assignees.length : -1);
      const rank = (k: SystemKeyView) => (k.scope === 'none' ? 0 : k.scope === 'users' ? 1 : 2);
      if (group === 'trial' && !!a.trial !== !!b.trial) return a.trial ? -1 : 1;
      return rank(a) - rank(b) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    }), [keys, filter, needle, sort, group]);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const curPage = Math.min(page, pages - 1);
  const pageRows = shown.slice(curPage * pageSize, curPage * pageSize + pageSize);
  useEffect(() => { setPage(0); }, [filter, needle, sort, pageSize, group]);
  const filterCount: Record<Filter, number> = { all: counts.total, none: counts.none, global: counts.global, users: counts.users, dup: counts.dup, off: counts.off };
  const allOnPage = pageRows.length > 0 && pageRows.every(k => selected.has(k.id));
  const toggleSel = (id: string, on: boolean) => setSelected(s => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });
  const selectedKeys = keys.filter(k => selected.has(k.id));

  const COLS = '@3xl:grid-cols-[28px_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.3fr)_112px_176px]';

  return (
    <div className="space-y-4 @container">
      <div className="bg-white border border-slate-200 p-5 rounded-2xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="w-8 h-8 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center"><Zap className="w-4 h-4" /></span>
              <h3 className="text-lg font-semibold text-slate-900">Kho key share</h3>
            </div>
            <p className="text-xs text-slate-500 max-w-2xl">Hai nhóm độc lập, một key có thể ở cả hai: <b>nhóm chia sẻ</b> và <b>nhóm dịch thử</b> (key Gemini cho tài khoản mới chưa có key). Chia sẻ từng key cho <b>toàn hệ thống</b> (từ Level bạn chọn) hoặc cho <b>từng người</b> ở bất kỳ Level nào. Người được chia sẻ dùng như key bình thường nhưng không bao giờ thấy giá trị key, và chỉ được báo "được chia sẻ key hệ thống" (không biết số key).</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => testMany(keys)} disabled={isTestingAll || !keys.length} className="h-9 px-3 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-sm inline-flex items-center gap-1.5 disabled:opacity-50">
              {isTestingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}Kiểm tra toàn bộ
            </button>
            <button onClick={() => setPanel(p => (p === 'bulk' ? '' : 'bulk'))} className="h-9 px-3 bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg text-sm inline-flex items-center gap-1.5"><ListPlus className="w-4 h-4" />Thêm hàng loạt</button>
            <button onClick={() => setPanel(p => (p === 'one' ? '' : 'one'))} className="h-9 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm inline-flex items-center gap-1.5"><Plus className="w-4 h-4" />Thêm key</button>
          </div>
        </div>
        <div className="grid grid-cols-2 @lg:grid-cols-3 @3xl:grid-cols-6 gap-2">
          {([['Tổng / đang bật', `${counts.total} / ${counts.active}`, ''], ['Chưa chia sẻ', counts.none, 'text-amber-700'], ['Toàn hệ thống', counts.global, 'text-sky-700'], ['Từng người', counts.users, 'text-emerald-700'], ['Người có từ 2 key riêng', multiHolders.length, ''], ['Nhóm dịch thử / chạy được', `${counts.trial} / ${counts.trialOn}`, 'text-violet-700']] as Array<[string, any, string]>).map(([l, v, c]) => (
            <div key={l} className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-100"><span className="text-[11px] text-slate-500 block">{l}</span><span className={`text-lg font-medium tabular-nums ${c || 'text-slate-900'}`}>{v}</span></div>
          ))}
        </div>
      </div>

      {panel === 'bulk' && (
        <div className="p-5 bg-white border border-indigo-100 rounded-2xl space-y-3">
          <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-800">Thêm nhiều key một lúc</span><button onClick={() => { setPanel(''); setBulkResult(null); }} className="text-slate-400 hover:text-slate-600" aria-label="Đóng"><X className="w-4 h-4" /></button></div>
          <p className="text-xs text-slate-500">Mỗi dòng một key (tối đa 60). Nhà cung cấp tự nhận diện: <span className="font-mono">AIza…</span> → Google Gemini, <span className="font-mono">sk-or-…</span> → OpenRouter, <span className="font-mono">sk-proj-…</span> → OpenAI, <span className="font-mono">gsk_…</span> → Groq; key <span className="font-mono">sk-…</span> khác được máy chủ thử lần lượt các nhà cung cấp. Muốn chỉ định thì ghi <span className="font-mono">coarena | sk-…</span>; muốn đặt tên thì ghi <span className="font-mono">Tên key | sk-…</span>. Tên trống → <span className="font-mono">Key DDMMYY-01, -02…</span> (không trùng).</p>
          <textarea value={bulk.text} onChange={e => setBulk(b => ({ ...b, text: e.target.value }))} rows={6} spellCheck={false} autoComplete="off"
            placeholder={'AIzaSy…\nsk-or-v1-…\ncoarena | sk-…\nKey BS Lan | sk-…'}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono outline-none focus:ring-2 focus:ring-indigo-200 [-webkit-text-security:disc] focus:[-webkit-text-security:none]" />
          <div className="flex flex-wrap items-end gap-3 justify-between">
            <div className="flex flex-wrap items-end gap-4 text-sm text-slate-700">
              <label className="block"><span className="text-xs text-slate-500">Không nhận diện được → dùng</span>
                <select value={bulk.fallback} onChange={e => setBulk(b => ({ ...b, fallback: e.target.value }))} className="mt-1 block h-9 px-3 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-200">{PROVIDERS.filter(p => p[0] !== 'custom').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label className="inline-flex items-center gap-2 h-9"><input type="radio" checked={bulk.scope === 'none'} onChange={() => setBulk(b => ({ ...b, scope: 'none' }))} />Cất kho</label>
              <label className="inline-flex items-center gap-2 h-9"><input type="radio" checked={bulk.scope === 'all'} onChange={() => setBulk(b => ({ ...b, scope: 'all' }))} />Toàn hệ thống (Level 4+)</label>
              <label className="inline-flex items-center gap-2 h-9"><input type="checkbox" checked={bulk.isActive} onChange={e => setBulk(b => ({ ...b, isActive: e.target.checked }))} />Bật ngay</label>
              <label className="inline-flex items-center gap-2 h-9" title="Chỉ key Google Gemini được đưa vào nhóm dịch thử"><input type="checkbox" checked={bulk.trial} onChange={e => setBulk(b => ({ ...b, trial: e.target.checked }))} />Key Gemini vào nhóm dịch thử</label>
            </div>
            <button onClick={handleBulkAdd} disabled={bulkBusy || !bulkLines.length} className="h-9 px-4 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 inline-flex items-center gap-1.5 disabled:opacity-50">
              {bulkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListPlus className="w-4 h-4" />}{bulkBusy ? 'Đang nhận diện…' : `Thêm ${bulkLines.length || ''} key`}
            </button>
          </div>
          {bulkResult && (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
              {bulkResult.map(r => (
                <div key={r.line} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
                  <span className="text-slate-400 tabular-nums w-12">Dòng {r.line}</span>
                  {r.ok ? <>
                    <span className="font-medium text-slate-800">{r.name}</span>
                    <span className="font-mono text-slate-500">{r.masked}</span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">{provName(r.provider || '')}</span>
                    <span className="text-slate-500">{r.how}</span>
                    {r.trial && <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700">Dịch thử</span>}
                  </> : <span className="text-rose-600">{r.reason}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {panel === 'one' && (
        <div className="p-5 bg-white border border-indigo-100 rounded-2xl space-y-3">
          <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-800">Thêm key hệ thống</span><button onClick={() => setPanel('')} className="text-slate-400 hover:text-slate-600" aria-label="Đóng"><X className="w-4 h-4" /></button></div>
          <div className="grid grid-cols-1 @2xl:grid-cols-2 gap-3">
            <label className="block"><span className="text-xs text-slate-500">Tên gợi nhớ (trống = Key DDMMYY-NN)</span><input value={newKey.name} onChange={e => setNewKey({ ...newKey, name: e.target.value })} placeholder="VD: OpenRouter — BS Lan" className={inputCls + ' mt-1'} /></label>
            <label className="block"><span className="text-xs text-slate-500">Nhà cung cấp</span>
              <select value={newKey.provider} onChange={e => setNewKey({ ...newKey, provider: e.target.value, baseUrl: PRESET_BASE[e.target.value] ?? '' })} className={inputCls + ' mt-1'}>{PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="block"><span className="text-xs text-slate-500">Giá trị key</span><input type="password" autoComplete="off" value={newKey.value} onChange={e => { const v = e.target.value; const g = /^(AIza|AQ\.)/.test(v.trim()); setNewKey(prev => ({ ...prev, value: v, ...(g ? { provider: 'gemini', baseUrl: PRESET_BASE.gemini } : {}) })); }} placeholder="sk-… / AIza… (lưu xong không hiển thị lại)" className={inputCls + ' mt-1 font-mono'} /></label>
            <label className="block"><span className="text-xs text-slate-500">Base URL (để trống = theo nhà cung cấp)</span><input value={newKey.baseUrl} onChange={e => setNewKey({ ...newKey, baseUrl: e.target.value })} className={inputCls + ' mt-1 font-mono'} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-4 justify-between">
            <div className="flex flex-wrap gap-4 text-sm text-slate-700">
              <label className="inline-flex items-center gap-2"><input type="radio" checked={newKey.scope === 'none'} onChange={() => setNewKey({ ...newKey, scope: 'none' })} />Cất kho, chia sẻ sau</label>
              <label className="inline-flex items-center gap-2"><input type="radio" checked={newKey.scope === 'all'} onChange={() => setNewKey({ ...newKey, scope: 'all' })} />Toàn hệ thống (Level 4+)</label>
              <label className="inline-flex items-center gap-2"><input type="checkbox" checked={newKey.isActive} onChange={e => setNewKey({ ...newKey, isActive: e.target.checked })} />Bật ngay</label>
              <label className={`inline-flex items-center gap-2 ${newKey.provider === 'gemini' ? '' : 'opacity-50'}`} title={newKey.provider === 'gemini' ? '' : 'Chỉ key Google Gemini vào được nhóm dịch thử'}><input type="checkbox" disabled={newKey.provider !== 'gemini'} checked={newKey.trial && newKey.provider === 'gemini'} onChange={e => setNewKey({ ...newKey, trial: e.target.checked })} />Nhóm dịch thử</label>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setPanel('')} className="h-9 px-4 bg-slate-100 rounded-lg text-sm text-slate-600">Huỷ</button>
              <button onClick={handleAddKey} className="h-9 px-4 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">Lưu vào kho</button>
            </div>
          </div>
        </div>
      )}

      <div className="inline-flex p-1 rounded-xl bg-slate-100 gap-1" role="tablist" aria-label="Nhóm key">
        {([['all', 'Tất cả key', counts.total], ['share', 'Nhóm chia sẻ', counts.share], ['trial', 'Nhóm dịch thử', counts.trial]] as Array<[Group, string, number]>).map(([id, label, n]) => (
          <button key={id} role="tab" aria-selected={group === id} onClick={() => setGroup(id)}
            className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${group === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
            {id === 'trial' ? <FlaskConical className="w-3.5 h-3.5" /> : id === 'share' ? <Share2 className="w-3.5 h-3.5" /> : null}{label}<span className="tabular-nums text-slate-400">{n}</span>
          </button>
        ))}
      </div>
      {group === 'share' && (
        <p className="text-xs text-slate-500 -mt-1">Key đang chia sẻ cho người dùng (toàn hệ thống hoặc từng người). Key "Chưa chia sẻ" xem ở mục Tất cả key.</p>
      )}
      {group === 'trial' && (
        <div className={`-mt-1 rounded-xl border p-3 text-xs leading-relaxed ${counts.trialOn ? 'border-violet-200 bg-violet-50/60 text-violet-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {counts.trialOn
            ? <>Tài khoản chưa có key riêng và chưa được chia sẻ key được dịch thử bằng <b className="tabular-nums">{counts.trialOn}</b> key đang chạy được của nhóm này (Gemini 3.1 Flash-Lite). Số trang dịch thử chỉnh ở Quản trị → Gói & bảng giá.</>
            : <><AlertTriangle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />Nhóm dịch thử chưa có key Gemini nào đang bật → tài khoản mới <b>không dịch thử được</b>. Bấm "+ Dịch thử" ở key Gemini bên dưới, hoặc chọn nhiều key rồi bấm "Vào nhóm dịch thử".</>}
          <span className="block mt-1 opacity-80">Danh sách dưới đây gồm mọi key Gemini (key trong nhóm xếp trước). Nhóm này độc lập với chia sẻ: thêm vào đây không chia sẻ key cho ai. Hạn mức Gemini tính theo project, nên dùng key có bật thanh toán để Google không dùng nội dung của người dùng.</span>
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

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs">
          <span className="font-medium tabular-nums mr-1">Đã chọn {selected.size} key</span>
          <button disabled={bulkOpBusy} onClick={() => runBulk('enable')} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Bật</button>
          <button disabled={bulkOpBusy} onClick={() => runBulk('disable')} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Tắt</button>
          <button disabled={bulkOpBusy || isTestingAll} onClick={() => testMany(selectedKeys)} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Chạy thử</button>
          <button disabled={bulkOpBusy} onClick={() => runBulk('scope', { scope: 'none' })} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Cất kho</button>
          <button disabled={bulkOpBusy} onClick={() => runBulk('scope', { scope: 'all', minLevel: 4 })} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Toàn hệ thống (L4+)</button>
          <button disabled={bulkOpBusy} onClick={() => runBulk('trial', { trial: true })} className="h-7 px-2.5 rounded-md bg-violet-500/70 hover:bg-violet-500 disabled:opacity-50">Vào nhóm dịch thử</button>
          <button disabled={bulkOpBusy} onClick={() => runBulk('trial', { trial: false })} className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50">Bỏ khỏi dịch thử</button>
          {staffCan('delete') && <button disabled={bulkOpBusy} onClick={() => runBulk('delete')} className="h-7 px-2.5 rounded-md bg-rose-500/80 hover:bg-rose-500 disabled:opacity-50">Xoá</button>}
          {bulkOpBusy && <Loader2 className="w-4 h-4 animate-spin" />}
          <button onClick={() => setSelected(new Set())} className="ml-auto h-7 px-2.5 rounded-md hover:bg-white/10">Bỏ chọn</button>
        </div>
      )}

      {loading ? (
        <div className="py-12 flex justify-center text-slate-400"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 text-sm">{keys.length ? 'Không có key nào khớp bộ lọc.' : 'Chưa có key hệ thống nào. Bấm "Thêm key" hoặc "Thêm hàng loạt".'}</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className={`hidden @3xl:grid ${COLS} gap-3 items-center px-4 py-2 bg-slate-50 text-xs font-medium text-slate-500 border-b border-slate-200`}>
            <input type="checkbox" aria-label="Chọn cả trang" checked={allOnPage} onChange={e => setSelected(s => { const n = new Set(s); pageRows.forEach(k => (e.target.checked ? n.add(k.id) : n.delete(k.id))); return n; })} />
            <span>Tên · nhà cung cấp</span><span>Key</span><span>Chia sẻ · dịch thử</span><span>Trạng thái</span><span className="text-right">Thao tác</span>
          </div>
          {pageRows.map(k => {
            const isEditing = editingId === k.id;
            const res = testResults[k.id];
            const msg = res?.message || (k.status === 'error' ? k.lastTestMessage : '');
            const bad = res ? !res.success : k.status === 'error';
            return (
              <div key={k.id} className={`border-b border-slate-100 last:border-b-0 ${selected.has(k.id) ? 'bg-indigo-50/40' : k.isActive ? '' : 'bg-slate-50/70'}`}>
                <div className={`grid grid-cols-[28px_minmax(0,1fr)] ${COLS} gap-x-3 gap-y-1.5 items-center px-4 py-2.5`}>
                  <input type="checkbox" aria-label={`Chọn ${k.name}`} checked={selected.has(k.id)} onChange={e => toggleSel(k.id, e.target.checked)} className="self-start mt-1 @3xl:self-center @3xl:mt-0" />
                  {/* màn hẹp: tên + thao tác một dòng, key · chia sẻ · trạng thái dòng sau; màn rộng: các ô vào cột của bảng */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0 @3xl:contents">
                  <div className="min-w-0 flex-1 basis-[150px] order-1 @3xl:order-none">
                    <p className={`text-sm font-medium truncate ${k.isActive ? 'text-slate-900' : 'text-slate-500'}`} title={k.name}>{k.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{provName(k.provider || k.engine)}{k.baseUrl && k.provider === 'custom' ? ` · ${k.baseUrl}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-1 text-xs font-mono text-slate-600 min-w-0 order-3 @3xl:order-none">
                    <Lock className="w-3 h-3 text-slate-400 shrink-0" /><span className={revealed[k.id] ? 'truncate' : 'whitespace-nowrap'} title={revealed[k.id] ? 'Tự ẩn sau 30 giây' : undefined}>{revealed[k.id] || k.masked.replace(/^•+/, '••••')}</span>
                    {canReveal && <>
                      <button onClick={() => handleReveal(k.id)} className="p-1 text-slate-400 hover:text-slate-700 shrink-0" title={revealed[k.id] ? 'Ẩn key' : 'Xem key (tự ẩn sau 30 giây)'} aria-label={revealed[k.id] ? 'Ẩn key' : 'Xem key'}>{revealed[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button>
                      <button onClick={() => handleCopy(k.id)} className="p-1 text-slate-400 hover:text-indigo-600 shrink-0" title="Sao chép key" aria-label="Sao chép key"><Copy className="w-3.5 h-3.5" /></button>
                    </>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 min-w-0 order-4 @3xl:order-none">
                    <ScopeBadge k={k} />
                    <TrialChip k={k} busy={trialBusy === k.id} onToggle={() => handleToggleTrial(k)} />
                    {k.scope === 'users' && k.assignees.slice(0, 2).map(a => {
                      const n = (perUser.get(a.uid) || []).length;
                      return <span key={a.uid} title={n > 1 ? `${a.name || a.email}: ${n} key riêng` : a.name} className="text-[11px] px-1.5 py-0.5 rounded-md border truncate max-w-[180px] bg-slate-50 border-slate-200 text-slate-700">{a.email || a.uid}</span>;
                    })}
                    {k.scope === 'users' && k.assignees.length > 2 && <span className="text-[11px] text-slate-500">+{k.assignees.length - 2}</span>}
                  </div>
                  <div className="flex items-center gap-1.5 order-5 @3xl:order-none">
                    <button onClick={() => handleToggleActive(k)} title={k.isActive ? 'Đang bật — bấm để tắt' : 'Đang tắt — bấm để bật'} className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 ${k.isActive ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : 'bg-slate-200 text-slate-600 hover:bg-slate-300'}`}><Power className="w-3 h-3" />{k.isActive ? 'Bật' : 'Tắt'}</button>
                    {res ? <span title={res.message || ''} className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${res.success ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>{res.success ? `${res.latencyMs || 0}ms` : 'Lỗi'}</span>
                      : k.status === 'error' ? <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600">Lỗi</span> : null}
                  </div>
                  <div className="flex items-center gap-0.5 order-2 ml-auto @3xl:ml-0 @3xl:order-none @3xl:justify-end">
                    {isEditing ? (
                      <>
                        <button onClick={() => setEditingId(null)} className="h-7 px-2.5 bg-slate-100 rounded-md text-xs">Huỷ</button>
                        <button onClick={() => handleSaveEdit(k.id)} className="h-7 px-2.5 bg-indigo-600 text-white rounded-md text-xs font-medium">Lưu</button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => setSharing(k)} className="h-7 px-2.5 rounded-md text-xs font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 inline-flex items-center gap-1"><Share2 className="w-3.5 h-3.5" />Chia sẻ</button>
                        <button onClick={() => handleTestSingleKey(k)} disabled={testingId === k.id} className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-md" title="Chạy thử" aria-label={`Chạy thử ${k.name}`}>{testingId === k.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Play className="w-3.5 h-3.5" />}</button>
                        <button onClick={() => { setEditingId(k.id); setEditData({ name: k.name, value: '', provider: k.provider || 'shopaikey', baseUrl: k.baseUrl || '', isActive: k.isActive }); }} className="p-1.5 hover:bg-indigo-50 text-indigo-600 rounded-md" title="Chỉnh sửa" aria-label={`Sửa ${k.name}`}><Edit2 className="w-3.5 h-3.5" /></button>
                        {staffCan('delete') && <button onClick={() => handleDelete(k)} className="p-1.5 hover:bg-rose-50 text-rose-600 rounded-md" title="Xoá" aria-label={`Xoá ${k.name}`}><Trash2 className="w-3.5 h-3.5" /></button>}
                      </>
                    )}
                  </div>
                  </div>
                </div>
                {isEditing && (
                  <div className="px-4 pb-3 @3xl:pl-[52px] grid grid-cols-1 @2xl:grid-cols-4 gap-2">
                    <input value={editData.name} onChange={e => setEditData({ ...editData, name: e.target.value })} className={inputCls} aria-label="Tên key" placeholder="Tên key" />
                    <select value={editData.provider} onChange={e => setEditData({ ...editData, provider: e.target.value })} className={inputCls} aria-label="Nhà cung cấp">{PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                    <input type="password" autoComplete="off" placeholder="Giá trị mới (trống = giữ key cũ)" value={editData.value} onChange={e => setEditData({ ...editData, value: e.target.value })} className={inputCls + ' font-mono'} />
                    <input placeholder="Base URL (trống = theo nhà cung cấp)" value={editData.baseUrl} onChange={e => setEditData({ ...editData, baseUrl: e.target.value })} className={inputCls + ' font-mono text-xs'} />
                  </div>
                )}
                {msg && !isEditing && (
                  <div className={`mx-4 mb-2.5 @3xl:ml-[52px] text-xs rounded-lg px-3 py-1.5 flex flex-wrap items-center gap-2 ${bad ? 'bg-rose-50 text-rose-800 border border-rose-100' : 'bg-slate-50 text-slate-600 border border-slate-100'}`}>
                    <span className="flex-1 min-w-[200px] break-words">{msg}</span>
                    {res?.suggestProvider && (
                      <button onClick={async () => {
                        const sug = res.suggestProvider!;
                        try { await api('POST', { action: 'update', id: k.id, provider: sug, baseUrl: '' }); showToast(`Đã đổi nhà cung cấp sang ${provName(sug)}. Đang chạy thử lại…`, 'info'); await reload(); await handleTestSingleKey({ ...k, provider: sug }); }
                        catch (e: any) { showToast('Không đổi được nhà cung cấp: ' + e.message, 'error'); }
                      }} className="h-6 px-2 rounded-md bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100">Đổi sang {provName(res.suggestProvider)}</button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-3 justify-between px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600">
            <label className="inline-flex items-center gap-2">Hiển thị
              <select value={pageSize} onChange={e => { const n = Number(e.target.value); setPageSize(n); try { localStorage.setItem('mt_syskeys_page', String(n)); } catch { /* */ } }} className="h-8 px-2 rounded-md border border-slate-200 bg-white" aria-label="Số key mỗi trang">
                {PAGE_SIZES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              key / trang
            </label>
            <span className="tabular-nums">{curPage * pageSize + 1}–{Math.min(shown.length, (curPage + 1) * pageSize)} / {shown.length}</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setPage(Math.max(0, curPage - 1))} disabled={curPage === 0} className="h-8 w-8 rounded-md border border-slate-200 bg-white inline-flex items-center justify-center disabled:opacity-40" aria-label="Trang trước"><ChevronLeft className="w-4 h-4" /></button>
              <span className="tabular-nums px-2">Trang {curPage + 1} / {pages}</span>
              <button onClick={() => setPage(Math.min(pages - 1, curPage + 1))} disabled={curPage >= pages - 1} className="h-8 w-8 rounded-md border border-slate-200 bg-white inline-flex items-center justify-center disabled:opacity-40" aria-label="Trang sau"><ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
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
                      {n > 0 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">đã có {n} key</span>}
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
