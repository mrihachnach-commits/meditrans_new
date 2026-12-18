import { readApiJson } from '../../lib/apiError';
import React, { useState, useEffect, useCallback } from 'react';
import { UserProfile } from '../../types';
import { X, Plus, Key, KeyRound, Trash2, CheckCircle2, AlertCircle, Loader2, Shield, Lock, Eye, EyeOff, Copy, LifeBuoy } from 'lucide-react';
import { askConfirm } from '../ConfirmDialog';
import { RevokeSupportKeyButton } from './SupportKeysManager';
import { staffCan } from '../../services/staffAccess';

interface UserKeysManagerModalProps {
  user: UserProfile;
  onClose: () => void;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  /** 4 = Quản trị phụ (chỉ xem), 5 = Quản trị viên (thêm/xóa) */
  staffLevel: number;
  getIdToken: () => Promise<string>;
  /** v13: có quyền Xoá → thu hồi được key hỗ trợ đã cấp */
  canDelete?: boolean;
}

/** Key như máy chủ trả về: không có giá trị key, chỉ bản che 4 ký tự cuối. */
interface MaskedKey {
  id: string;
  name: string;
  engine: 'gemini' | 'shopaikey';
  provider: string;
  status: 'active' | 'error';
  masked: string;
  createdAt: string | null;
}

/**
 * Key cá nhân của một thành viên — nhìn từ phía quản trị.
 * Bảo mật: quản trị viên/quản trị phụ KHÔNG đọc được giá trị key của thành viên (rules chặn, máy chủ chỉ trả bản che).
 * Quản trị viên (Level 5) thêm key hộ thành viên hoặc xóa key; chạy thử key do chính chủ sở hữu thực hiện.
 */
export const UserKeysManagerModal: React.FC<UserKeysManagerModalProps> = ({ user, onClose, showToast, staffLevel, getIdToken, canDelete = false }) => {
  const isFull = staffLevel >= 5;
  const [keys, setKeys] = useState<MaskedKey[]>([]);
  const [system, setSystem] = useState<{ privateKeys: Array<{ id: string; name: string; masked: string; active: boolean; status: string; shared: number }>; poolCount: number } | null>(null);
  // v13: key từ gói Hỗ trợ lấy key (kho riêng), máy chủ chỉ trả bản che
  const [support, setSupport] = useState<Array<{ id: string; name: string; masked: string; provider: string; active: boolean; assignedAt: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newKey, setNewKey] = useState({ name: '', value: '', engine: 'gemini' as 'gemini' | 'shopaikey' });

  const call = useCallback(async (method: 'GET' | 'POST', query = '', body?: any) => {
    const token = await getIdToken();
    const r = await fetch(`/api/admin/user-keys${query}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await readApiJson(r);
    return data;
  }, [getIdToken]);

  const reload = useCallback(async () => {
    try {
      const data = await call('GET', `?uid=${encodeURIComponent(user.uid)}`);
      setKeys(Array.isArray(data?.keys) ? data.keys : []);
      setSystem(data?.system || null);
      setSupport(Array.isArray(data?.support) ? data.support : []);
    } catch (e: any) {
      showToast('Không tải được danh sách key: ' + (e?.message || ''), 'error');
    } finally {
      setLoading(false);
    }
  }, [call, user.uid, showToast]);

  useEffect(() => { reload(); }, [reload]);

  const handleAddKey = async () => {
    const trimmed = newKey.value.trim();
    if (!trimmed || /\s/.test(trimmed) || trimmed.length < 16) {
      showToast("API Key không hợp lệ (quá ngắn hoặc có khoảng trắng).", "error");
      return;
    }
    try {
      await call('POST', '', { action: 'add', uid: user.uid, name: newKey.name.trim(), value: trimmed, engine: newKey.engine });
      showToast(`Đã thêm key mới cho tài khoản ${user.email}`, "success");
      setNewKey({ name: '', value: '', engine: 'gemini' });
      setIsAdding(false);
      reload();
    } catch (e: any) {
      showToast("Không thể thêm key: " + e.message, "error");
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    if (!await askConfirm('Xóa key này khỏi tài khoản thành viên?')) return;
    setBusyId(keyId);
    try {
      await call('POST', '', { action: 'delete', id: keyId });
      showToast("Đã xóa key thành công", "success");
      reload();
    } catch (e: any) {
      showToast("Lỗi khi xóa key: " + e.message, "error");
    } finally {
      setBusyId(null);
    }
  };

  // Quản trị viên (Level 5) xem / sao chép key: lấy từ máy chủ khi bấm, tự ẩn lại sau 30 giây
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const fetchValue = async (id: string) => String((await call('POST', '', { action: 'reveal', id }))?.value || '');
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
      await navigator.clipboard.writeText(revealed[id] || await fetchValue(id));
      showToast('Đã sao chép key vào bộ nhớ tạm.', 'success');
    } catch (e: any) {
      showToast('Không sao chép được key: ' + (e?.message || ''), 'error');
    }
  };

  const freeKeysCount = keys.filter(k => k.engine === 'gemini').length;
  const proxyKeysCount = keys.length - freeKeysCount;

  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] border border-slate-100">

        <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="bg-indigo-100 p-2.5 rounded-2xl text-indigo-600">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-800 text-base">Key của: {user.displayName || user.email}</h3>
              <p className="text-xs text-slate-400 flex items-center gap-1"><Lock className="w-3 h-3" /> {isFull ? 'Key được che; Quản trị viên bấm biểu tượng mắt để xem hoặc sao chép' : 'Key được che; Quản trị phụ không xem được giá trị đầy đủ'}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="p-2 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-600 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-4 bg-emerald-50/80 rounded-2xl border border-emerald-100/80 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold text-emerald-600">Gemini miễn phí</p>
                <p className="text-xl font-semibold text-emerald-900">{freeKeysCount} key</p>
              </div>
              <Key className="w-6 h-6 text-emerald-500 opacity-60" />
            </div>
            <div className="p-4 bg-purple-50/80 rounded-2xl border border-purple-100/80 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold text-purple-600">Key proxy riêng (Level 4+)</p>
                <p className="text-xl font-semibold text-purple-900">{proxyKeysCount} key</p>
              </div>
              <Shield className="w-6 h-6 text-purple-500 opacity-60" />
            </div>
            <div className="p-4 bg-sky-50/80 rounded-2xl border border-sky-100/80 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold text-sky-700">Key hệ thống được chia sẻ</p>
                <p className="text-xl font-semibold text-sky-900">{system ? system.privateKeys.length : '—'} key riêng</p>
                {system && <p className="text-[11px] text-sky-700">+ {system.poolCount} key toàn hệ thống dùng được</p>}
              </div>
              <KeyRound className="w-6 h-6 text-sky-500 opacity-60" />
            </div>
            <div className="p-4 bg-amber-50/80 rounded-2xl border border-amber-100/80 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-semibold text-amber-700">Key từ Hỗ trợ lấy key</p>
                <p className="text-xl font-semibold text-amber-900">{support.length} key</p>
              </div>
              <LifeBuoy className="w-6 h-6 text-amber-500 opacity-60" />
            </div>
          </div>
          {support.length > 0 && (
            <div className="border border-amber-100 rounded-2xl divide-y divide-amber-50 bg-white">
              {support.map(k => (
                <div key={k.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <span className="text-slate-800 font-medium truncate flex-1 min-w-[140px]">{k.name}</span>
                  <span className="text-xs font-mono text-slate-500">{k.masked}</span>
                  {k.assignedAt && <span className="text-[11px] text-slate-500">cấp ngày {new Date(k.assignedAt).toLocaleDateString('vi-VN')}</span>}
                  <span className={`text-[11px] px-1.5 py-0.5 rounded ${k.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{k.active ? 'Hoạt động' : 'Đang tắt'}</span>
                  {canDelete && <RevokeSupportKeyButton id={k.id} masked={k.masked} email={user.email || ''} getIdToken={getIdToken} showToast={showToast} onDone={reload} />}
                </div>
              ))}
              <p className="px-4 py-2 text-[11px] text-slate-500">Bật, tắt ở Quản trị → Key hệ thống → Kho key cấp. Người dùng thấy "Key hỗ trợ (đã mua)", không thấy giá trị key.{canDelete ? ' Thu hồi thì key gỡ khỏi tài khoản ngay và về lại kho để cấp cho người mua khác.' : ''}</p>
            </div>
          )}
          {system && system.privateKeys.length > 0 && (
            <div className="border border-sky-100 rounded-2xl divide-y divide-sky-50 bg-white">
              {system.privateKeys.map(k => (
                <div key={k.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <span className="text-slate-800 font-medium truncate flex-1 min-w-[140px]">{k.name}</span>
                  <span className="text-xs font-mono text-slate-500">{k.masked}</span>
                  {k.shared > 1 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">dùng chung {k.shared} người</span>}
                  <span className={`text-[11px] px-1.5 py-0.5 rounded ${!k.active ? 'bg-slate-100 text-slate-500' : k.status === 'error' ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-700'}`}>{!k.active ? 'Đang tắt' : k.status === 'error' ? 'Lỗi lần thử trước' : 'Hoạt động'}</span>
                </div>
              ))}
              <p className="px-4 py-2 text-[11px] text-slate-500">Chia sẻ / thu hồi ở Key hệ thống → Kho key share. Người dùng chỉ thấy "[Hệ thống] Key Hệ Thống", không biết số key.</p>
            </div>
          )}

          {isFull && (!isAdding ? (
            <button
              onClick={() => setIsAdding(true)}
              className="w-full py-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold rounded-2xl text-xs transition flex items-center justify-center gap-2 border border-indigo-100"
            >
              <Plus className="w-4 h-4" />
              Thêm key cho tài khoản này
            </button>
          ) : (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Thêm API Key</span>
                <button onClick={() => setIsAdding(false)} aria-label="Đóng" className="text-slate-400 hover:text-slate-600">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-semibold text-slate-400">Tên gợi nhớ (tùy chọn)</label>
                  <input
                    type="text"
                    placeholder="VD: Gemini Free 1"
                    value={newKey.name}
                    onChange={(e) => setNewKey({ ...newKey, name: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-slate-400">Loại key</label>
                  <select
                    value={newKey.engine}
                    onChange={(e) => setNewKey({ ...newKey, engine: e.target.value as 'gemini' | 'shopaikey' })}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
                  >
                    <option value="gemini">Gemini miễn phí</option>
                    <option value="shopaikey">Key hệ thống khác (Level 4+)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-400">Giá trị key</label>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="Dán API Key (sau khi lưu sẽ không hiển thị lại)"
                  value={newKey.value}
                  onChange={(e) => {
                    const val = e.target.value;
                    const t = val.trim();
                    setNewKey(prev => ({ ...prev, value: val, engine: t.startsWith('AIza') || t.startsWith('AQ.') ? 'gemini' : prev.engine }));
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1 font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setIsAdding(false)} className="px-4 py-2 bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold hover:bg-slate-300 transition-colors">
                  Hủy
                </button>
                <button onClick={handleAddKey} className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-700 transition-colors shadow-sm">
                  Lưu key
                </button>
              </div>
            </div>
          ))}

          {loading ? (
            <div className="py-12 flex justify-center text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : keys.length === 0 ? (
            <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs italic">
              {support.length ? 'Tài khoản này chưa tự thêm API Key nào.' : 'Tài khoản này chưa có API Key nào.'}
            </div>
          ) : (
            <div className="space-y-3">
              {keys.map((k) => (
                <div key={k.id} className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold   ${
                        k.engine === 'gemini' ? 'bg-emerald-100 text-emerald-700' : 'bg-purple-100 text-purple-700'
                      }`}>
                        {k.engine === 'gemini' ? 'Gemini miễn phí' : (k.provider || 'Key hệ thống khác')}
                      </span>
                      <span className="font-semibold text-slate-800 text-xs">{String(k.name || '').replace(/\s*\((?:Gemini\s*)?\d+(?:\.\d+)?\s*Flash[- ]?Lite\)\s*$/i, '')}</span>
                    </div>
                    {isFull && staffCan('delete') && (
                      <button
                        onClick={() => handleDeleteKey(k.id)}
                        disabled={busyId === k.id}
                        className="p-1.5 hover:bg-rose-50 text-rose-600 rounded-lg transition-colors"
                        title="Xóa key"
                      >
                        {busyId === k.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>
                  <div className="bg-white p-2.5 rounded-xl border border-slate-100 flex items-center justify-between">
                    <span className="font-mono text-xs text-slate-600 flex items-center gap-1 break-all">
                      {revealed[k.id] || k.masked}
                      {isFull && (
                        <>
                          <button onClick={() => handleReveal(k.id)} className="p-1 text-slate-400 hover:text-slate-600" title={revealed[k.id] ? 'Ẩn key' : 'Xem key (tự ẩn sau 30 giây)'} aria-label={revealed[k.id] ? 'Ẩn key' : 'Xem key'}>
                            {revealed[k.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                          <button onClick={() => handleCopy(k.id)} className="p-1 text-slate-400 hover:text-indigo-600" title="Sao chép key" aria-label="Sao chép key">
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </span>
                    <span className="text-[10px]">
                      {k.status === 'active' ? (
                        <span className="text-emerald-600 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Hoạt động</span>
                      ) : (
                        <span className="text-rose-500 font-semibold flex items-center gap-1"><AlertCircle className="w-3 h-3" /> Lỗi / hết hạn</span>
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
