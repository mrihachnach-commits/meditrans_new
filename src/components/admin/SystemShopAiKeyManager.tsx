import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  Trash2,
  Edit2,
  Loader2,
  Play,
  RefreshCcw,
  EyeOff,
  Zap,
  Power,
  Lock,
  Eye,
  Copy
} from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';

/** Key hệ thống như máy chủ trả về: KHÔNG có giá trị key, chỉ bản che 4 ký tự cuối. */
interface SystemKeyView {
  id: string;
  name: string;
  engine: string;
  provider: string;
  baseUrl: string;
  isActive: boolean;
  status: 'active' | 'error';
  latencyMs: number | null;
  masked: string;
  createdAt: string | null;
}

interface SystemShopAiKeyManagerProps {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  getIdToken: () => Promise<string>;
}

const PRESET_BASE: Record<string, string> = {
  shopaikey: 'https://api.shopaikey.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  coarena: 'https://coarena.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
};

/**
 * Kho key hệ thống (chỉ Quản trị viên Level 5). Mọi thao tác qua /api/admin/system-keys:
 * trình duyệt không bao giờ nhận lại giá trị key (kể cả quản trị viên) — chỉ thấy 4 ký tự cuối.
 */
export const SystemShopAiKeyManager: React.FC<SystemShopAiKeyManagerProps> = ({ showToast, getIdToken }) => {
  const [keys, setKeys] = useState<SystemKeyView[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [newKey, setNewKey] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true });
  const [editData, setEditData] = useState({ name: '', value: '', provider: 'shopaikey', baseUrl: '', isActive: true });

  const [testingId, setTestingId] = useState<string | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { success: boolean; latencyMs?: number; message?: string }>>({});

  const api = useCallback(async (method: 'GET' | 'POST', body?: any) => {
    const token = await getIdToken();
    const r = await fetch('/api/admin/system-keys', {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.error || `Lỗi ${r.status}`);
    return data;
  }, [getIdToken]);

  const reload = useCallback(async () => {
    try {
      const data = await api('GET');
      setKeys(Array.isArray(data?.keys) ? data.keys : []);
    } catch (e: any) {
      showToast('Không tải được kho key hệ thống: ' + (e?.message || ''), 'error');
    } finally {
      setLoading(false);
    }
  }, [api, showToast]);

  useEffect(() => { reload(); }, [reload]);

  const changed = () => window.dispatchEvent(new Event('meditrans:system-pool-changed'));

  // Quản trị viên xem / sao chép key: lấy từ máy chủ khi bấm, tự ẩn lại sau 30 giây
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const fetchValue = async (id: string): Promise<string> => {
    const data = await api('POST', { action: 'reveal', id });
    return String(data?.value || '');
  };
  const handleReveal = async (id: string) => {
    if (revealed[id]) { setRevealed(prev => { const n = { ...prev }; delete n[id]; return n; }); return; }
    try {
      const v = await fetchValue(id);
      setRevealed(prev => ({ ...prev, [id]: v }));
      setTimeout(() => setRevealed(prev => { const n = { ...prev }; delete n[id]; return n; }), 30_000);
    } catch (e: any) {
      showToast('Không xem được key: ' + (e?.message || ''), 'error');
    }
  };
  const handleCopy = async (id: string) => {
    try {
      const v = revealed[id] || await fetchValue(id);
      await navigator.clipboard.writeText(v);
      showToast('Đã sao chép key vào bộ nhớ tạm.', 'success');
    } catch (e: any) {
      showToast('Không sao chép được key: ' + (e?.message || ''), 'error');
    }
  };

  const handleAddKey = async () => {
    if (!newKey.value.trim()) {
      showToast("Vui lòng nhập giá trị API Key hệ thống", "error");
      return;
    }
    try {
      await api('POST', { action: 'add', name: newKey.name.trim() || `Key hệ thống #${keys.length + 1}`, value: newKey.value.trim(), provider: newKey.provider, baseUrl: newKey.baseUrl.trim(), isActive: newKey.isActive });
      showToast("Đã thêm key hệ thống", "success");
      setNewKey({ name: '', value: '', provider: 'shopaikey', baseUrl: PRESET_BASE.shopaikey, isActive: true });
      setIsAdding(false);
      changed();
      reload();
    } catch (e: any) {
      showToast("Lỗi thêm key hệ thống: " + e.message, "error");
    }
  };

  const handleToggleActive = async (key: SystemKeyView) => {
    try {
      await api('POST', { action: 'toggle', id: key.id });
      showToast(`Đã ${!key.isActive ? 'bật' : 'tắt'} key [${key.name}]`, "info");
      changed();
      reload();
    } catch (e: any) {
      showToast("Lỗi khi đổi trạng thái key: " + e.message, "error");
    }
  };

  const handleSaveEdit = async (id: string) => {
    try {
      await api('POST', { action: 'update', id, name: editData.name, value: editData.value.trim() || undefined, provider: editData.provider, baseUrl: editData.baseUrl, isActive: editData.isActive });
      showToast("Đã cập nhật thông tin key hệ thống", "success");
      setEditingId(null);
      changed();
      reload();
    } catch (e: any) {
      showToast("Lỗi cập nhật: " + e.message, "error");
    }
  };

  const handleDelete = async (id: string) => {
    if (!await askConfirm("Bạn có chắc chắn muốn xóa key hệ thống này?")) return;
    try {
      await api('POST', { action: 'delete', id });
      showToast("Đã xóa key hệ thống", "success");
      changed();
      reload();
    } catch (e: any) {
      showToast("Lỗi khi xóa key: " + e.message, "error");
    }
  };

  const handleTestSingleKey = async (key: SystemKeyView) => {
    setTestingId(key.id);
    try {
      const res = await api('POST', { action: 'test', id: key.id });
      setTestResults(prev => ({ ...prev, [key.id]: res }));
    } catch (e: any) {
      setTestResults(prev => ({ ...prev, [key.id]: { success: false, message: e.message || 'Lỗi thử nghiệm' } }));
    } finally {
      setTestingId(null);
    }
  };

  const handleTestAllKeys = async () => {
    if (keys.length === 0) return;
    setIsTestingAll(true);
    showToast("Đang kiểm tra toàn bộ key hệ thống...", "info");
    for (const k of keys) {
      await handleTestSingleKey(k);
    }
    await reload();
    setIsTestingAll(false);
    showToast("Đã kiểm tra xong kho key hệ thống", "success");
  };

  const activeCount = keys.filter(k => k.isActive).length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 p-6 rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="w-8 h-8 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center"><Zap className="w-4 h-4" /></span>
            <h3 className="text-lg font-semibold text-slate-900">Kho key hệ thống</h3>
          </div>
          <p className="text-xs text-slate-500">
            Quản lý tập trung các key hệ thống (ShopAIKey, OpenRouter, Coarena, OpenAI, tuỳ chỉnh…) dùng chung cho tài khoản Level 2 trở lên.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="px-4 py-2 bg-slate-50 rounded-xl border border-slate-200 text-center">
            <span className="text-[11px] text-slate-500 block">Đang hoạt động</span>
            <span className="text-xl font-medium text-violet-700 tabular-nums">{activeCount} / {keys.length}</span>
          </div>
          <button
            onClick={handleTestAllKeys}
            disabled={isTestingAll || keys.length === 0}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors flex items-center gap-2 disabled:opacity-50"
          >
            {isTestingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}
            Kiểm tra toàn bộ
          </button>
        </div>
      </div>

      {/* Add New Key Section */}
      {!isAdding ? (
        <button
          onClick={() => setIsAdding(true)}
          className="w-full py-3.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-semibold rounded-2xl text-xs transition flex items-center justify-center gap-2 shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Thêm Key Hệ Thống Mới
        </button>
      ) : (
        <div className="p-5 bg-white border border-indigo-100 rounded-2xl shadow-sm space-y-4 animate-in fade-in duration-200">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-sm font-semibold text-slate-800">Thêm Key Hệ Thống</span>
            <button onClick={() => setIsAdding(false)} className="text-slate-400 hover:text-slate-600">
              <EyeOff className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-semibold text-slate-400">Tên gợi nhớ</label>
              <input
                type="text"
                placeholder="VD: Key Hệ Thống #1 (OpenRouter / ShopAIKey)"
                value={newKey.name}
                onChange={(e) => setNewKey({ ...newKey, name: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
              />
            </div>
            <div>
              <label className="text-[10px] font-semibold text-slate-400">Nhà cung cấp (provider)</label>
              <select
                value={newKey.provider}
                onChange={(e) => {
                  const pid = e.target.value;
                  setNewKey({ ...newKey, provider: pid, baseUrl: PRESET_BASE[pid] ?? '' });
                }}
                className="w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
              >
                <option value="shopaikey">ShopAIKey</option>
                <option value="openrouter">OpenRouter</option>
                <option value="coarena">Coarena</option>
                <option value="openai">OpenAI</option>
                <option value="deepseek">DeepSeek</option>
                <option value="groq">Groq</option>
                <option value="together">Together</option>
                <option value="custom">Tuỳ chỉnh (nhập Base URL)</option>
              </select>
              <label className="text-[10px] font-semibold text-slate-400 block mt-2">Base URL (để trống = theo nhà cung cấp)</label>
              <input
                type="text"
                placeholder="https://openrouter.ai/api/v1"
                value={newKey.baseUrl}
                onChange={(e) => setNewKey({ ...newKey, baseUrl: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs font-mono outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
              />
            </div>
          </div>

          <div>
            <label className="text-[10px] font-semibold text-slate-400">Giá trị Key (API Key String)</label>
            <input
              type="password"
              autoComplete="off"
              placeholder="sk-... (sau khi lưu sẽ không hiển thị lại)"
              value={newKey.value}
              onChange={(e) => setNewKey({ ...newKey, value: e.target.value })}
              className="w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs font-mono outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={newKey.isActive}
                onChange={(e) => setNewKey({ ...newKey, isActive: e.target.checked })}
                className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
              />
              Kích hoạt ngay
            </label>

            <div className="flex gap-2">
              <button onClick={() => setIsAdding(false)} className="px-4 py-2 bg-slate-100 rounded-xl text-xs font-semibold text-slate-600">
                Hủy
              </button>
              <button onClick={handleAddKey} className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-700">
                Lưu vào hệ thống
              </button>
            </div>
          </div>
        </div>
      )}

      {/* System Keys List */}
      {loading ? (
        <div className="py-12 flex justify-center text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : keys.length === 0 ? (
        <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs italic">
          Chưa có key hệ thống nào. Hãy thêm key để hỗ trợ tài khoản Level 2 trở lên.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-400 font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-5 py-3.5">Tên Key</th>
                  <th className="px-5 py-3.5">Giá trị Key</th>
                  <th className="px-5 py-3.5">Trạng thái</th>
                  <th className="px-5 py-3.5 text-right">Hành động</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {keys.map((k) => {
                  const isEditing = editingId === k.id;
                  const res = testResults[k.id];

                  return (
                    <tr key={k.id} className={`hover:bg-slate-50/50 transition-colors ${!k.isActive ? 'bg-slate-50/40 opacity-60' : ''}`}>
                      <td className="px-5 py-4">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editData.name}
                            onChange={(e) => setEditData({ ...editData, name: e.target.value })}
                            className="px-2.5 py-1 bg-white border rounded-lg text-xs"
                          />
                        ) : (
                          <div>
                            <span className="font-semibold text-slate-800 block text-xs">{k.name}</span>
                            <span className="text-[9px] text-slate-400 font-mono">{k.provider || k.engine}{k.baseUrl ? ` · ${k.baseUrl}` : ''}</span>
                          </div>
                        )}
                      </td>

                      <td className="px-5 py-4 font-mono">
                        {isEditing ? (
                          <div className="space-y-1">
                            <input
                              type="password"
                              autoComplete="off"
                              placeholder="Để trống = giữ key cũ"
                              value={editData.value}
                              onChange={(e) => setEditData({ ...editData, value: e.target.value })}
                              className="w-full px-2.5 py-1 bg-white border rounded-lg text-xs font-mono"
                            />
                            <input
                              type="text"
                              placeholder="Base URL (để trống = theo nhà cung cấp)"
                              value={editData.baseUrl}
                              onChange={(e) => setEditData({ ...editData, baseUrl: e.target.value })}
                              className="w-full px-2.5 py-1 bg-white border rounded-lg text-[10px] font-mono"
                            />
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="text-slate-700 font-medium break-all">{revealed[k.id] || k.masked}</span>
                            <button onClick={() => handleReveal(k.id)} className="text-slate-400 hover:text-slate-600 p-1" title={revealed[k.id] ? 'Ẩn key' : 'Xem key (tự ẩn sau 30 giây)'} aria-label={revealed[k.id] ? 'Ẩn key' : 'Xem key'}>
                              {revealed[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                            <button onClick={() => handleCopy(k.id)} className="text-slate-400 hover:text-indigo-600 p-1" title="Sao chép key" aria-label="Sao chép key">
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>

                      <td className="px-5 py-4">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleToggleActive(k)}
                            className={`p-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 ${
                              k.isActive 
                                ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' 
                                : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            {k.isActive ? 'Đang bật' : 'Đã tắt'}
                          </button>

                          {res && (
                            <span title={res.message || ''} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              res.success ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'
                            }`}>
                              {res.success ? `${res.latencyMs || 0}ms` : 'Lỗi'}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-5 py-4 text-right">
                        {isEditing ? (
                          <div className="flex justify-end gap-1">
                            <button onClick={() => setEditingId(null)} className="px-2.5 py-1 bg-slate-200 rounded-lg text-xs font-semibold">
                              Hủy
                            </button>
                            <button onClick={() => handleSaveEdit(k.id)} className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-xs font-semibold">
                              Lưu
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => handleTestSingleKey(k)}
                              disabled={testingId === k.id}
                              className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-lg transition-colors"
                              title="Chạy thử"
                            >
                              {testingId === k.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Play className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => {
                                setEditingId(k.id);
                                setEditData({ name: k.name, value: '', provider: k.provider || 'shopaikey', baseUrl: k.baseUrl || '', isActive: k.isActive });
                              }}
                              className="p-1.5 hover:bg-indigo-50 text-indigo-600 rounded-lg transition-colors"
                              title="Chỉnh sửa"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(k.id)}
                              className="p-1.5 hover:bg-rose-50 text-rose-600 rounded-lg transition-colors"
                              title="Xóa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
