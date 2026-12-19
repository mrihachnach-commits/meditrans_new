import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  UserProfile,
  getEffectiveUserLevel,
  formatLevelExpiration,
  hasCloudStorageAccess,
} from '../../types';
import { levelName } from '../../services/levels';
import { staffCan } from '../../services/staffAccess';
import { UserKeysManagerModal } from './UserKeysManagerModal';
import { UserHistoryModal } from './UserHistoryModal';
import {
  Users,
  Search,
  ShieldCheck,
  ShieldAlert,
  User as UserIcon,
  Mail,
  KeyRound,
  CheckCircle2,
  ChevronLeft,
  Trash2,
  Clock,
  Plus,
  Minus,
  Sparkles,
  ChevronDown,
  RefreshCcw,
  UserPlus,
  History,
  Eye,
  EyeOff,
  Loader2,
  HardDrive,
  MoreHorizontal,
  X,
} from 'lucide-react';

interface UserAccountsManagerProps {
  allUsers: UserProfile[];
  userKeysMap: Record<string, { freeCount: number; shopAiCount: number; supportCount?: number }>;
  onUpdateLevel: (uid: string, level: number, durationDays?: number | null) => Promise<void>;
  onUpdateCloudStorage: (uid: string, enabled: boolean, durationDays?: number | null) => Promise<void>;
  onToggleBlock: (uid: string, email: string, isBlocked: boolean) => Promise<void>;
  onUpdateRole: (uid: string, email: string, role: 'admin' | 'deputy' | 'user') => Promise<void>;
  onDeleteUser: (uid: string, email: string, reason?: string) => Promise<void>;
  onChangePasswordDirect: (uid: string, email: string, newPass: string) => Promise<void>;
  onSendResetEmail: (email: string) => Promise<void>;
  onCreateNewUser: (data: any) => Promise<{ reopened?: boolean } | void>;
  onRefresh: () => void;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  /** 5 = Quản trị, 6 = Quản trị viên chính */
  staffLevel: number;
  isPrimaryAdmin: boolean;
  getIdToken: () => Promise<string>;
  /** v13: quyền Xoá (thu hồi key hỗ trợ đã cấp) */
  canDelete?: boolean;
}

// v11.20: Quản trị viên chính (Level 6) — khớp máy chủ (UID cố định hoặc email chính)
const PRIMARY_UID = '4cFbfQhPMpgStJXZ9EpAVcd90i33';
const PRIMARY_EMAILS = ['hoanghiep1296@gmail.com', 'mrihachnach@gmail.com'];
const isPrimaryAccount = (u: { uid?: string; email?: string }) =>
  u.uid === PRIMARY_UID || PRIMARY_EMAILS.includes(String(u.email || '').toLowerCase());
const effOf = (u: UserProfile) => isPrimaryAccount(u) ? 6 : getEffectiveUserLevel(u);

/** v11.20: chọn thời hạn — cộng dồn / bớt ngày vào hạn hiện có, hoặc nhập số ngày tuỳ ý */
const DurationPicker: React.FC<{
  title: string;
  currentText: string;
  tone: 'indigo' | 'emerald';
  onAdjust: (days: number) => void;
  onPermanent: () => void;
  onClose: () => void;
  extra?: React.ReactNode;
  /** v19.4: vị trí khung (thẻ điện thoại đặt theo cả hàng để không tràn mép phải) */
  pos?: string;
}> = ({ title, currentText, tone, onAdjust, onPermanent, onClose, extra, pos = 'absolute left-0 mt-1' }) => {
  const [custom, setCustom] = React.useState('');
  const n = Math.floor(Number(custom));
  const valid = Number.isFinite(n) && n >= 1 && n <= 3650;
  const chip = tone === 'indigo'
    ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
    : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100';
  const run = (d: number) => { onAdjust(d); onClose(); };
  return (
    <div className={`${pos} w-64 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-xl p-3 z-30 space-y-3`}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <div>
        <p className="text-xs font-semibold text-slate-800">{title}</p>
        <p className="text-[11px] text-slate-500">Hiện tại: {currentText}</p>
      </div>
      <div className="space-y-1.5">
        <p className="text-[11px] text-slate-500">Cộng thêm</p>
        <div className="grid grid-cols-4 gap-1.5">
          {[7, 30, 90, 365].map(d => (
            <button key={d} type="button" onClick={() => run(d)} className={`h-8 rounded-lg text-[11px] font-semibold tabular-nums transition-colors ${chip}`}>+{d}</button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 pt-1">Bớt đi</p>
        <div className="grid grid-cols-4 gap-1.5">
          {[1, 7, 30, 90].map(d => (
            <button key={d} type="button" onClick={() => run(-d)} className="h-8 rounded-lg text-[11px] font-semibold tabular-nums bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors">−{d}</button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5 pt-2 border-t border-slate-100">
        <label className="text-[11px] text-slate-500" htmlFor={`dur-${title}`}>Số ngày tuỳ chọn</label>
        <div className="flex items-center gap-1.5">
          <input id={`dur-${title}`} type="number" inputMode="numeric" min={1} max={3650} value={custom}
            onChange={e => setCustom(e.target.value)} placeholder="VD: 45"
            className="w-full min-w-0 h-8 px-2 rounded-lg border border-slate-200 text-xs tabular-nums outline-none focus:ring-2 focus:ring-indigo-200" />
          <button type="button" disabled={!valid} onClick={() => run(n)} className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold disabled:opacity-40 transition-colors ${chip}`}>Cộng</button>
          <button type="button" disabled={!valid} onClick={() => run(-n)} className="h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-40 transition-colors">Bớt</button>
        </div>
        <p className="text-[10px] text-slate-400 leading-snug">Cộng tính từ hạn hiện tại (đã hết hạn thì từ hôm nay); bớt trừ vào hạn hiện tại.</p>
      </div>
      <div className="flex flex-col gap-1 pt-2 border-t border-slate-100">
        <button type="button" onClick={() => { onPermanent(); onClose(); }} className="w-full text-left px-2 h-8 text-xs rounded-lg font-semibold text-slate-700 hover:bg-slate-50">Đặt vĩnh viễn (không thời hạn)</button>
        {extra}
      </div>
    </div>
  );
};

const formatCreated = (v: any): string => {
  const d = typeof v?.toDate === 'function' ? v.toDate() : v?.seconds ? new Date(v.seconds * 1000) : typeof v === 'string' ? new Date(v) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString('vi-VN') : '';
};

export const UserAccountsManager: React.FC<UserAccountsManagerProps> = ({
  allUsers,
  userKeysMap,
  onUpdateLevel,
  onUpdateCloudStorage,
  onToggleBlock,
  onUpdateRole,
  onDeleteUser,
  onChangePasswordDirect,
  onSendResetEmail,
  onCreateNewUser,
  onRefresh,
  showToast,
  staffLevel,
  isPrimaryAdmin,
  getIdToken,
  canDelete = false,
}) => {
  const isFull = staffLevel >= 5;
  const SHORT_LEVEL: Record<number, string> = { 1: 'Miễn phí', 2: 'Cơ bản', 3: 'Nâng cao', 4: 'Chuyên gia', 5: 'Quản trị', 6: 'Quản trị chính' };
  const levelBadge = (lv: number) =>
    lv >= 5
      ? 'bg-amber-100 text-amber-700 border border-amber-200'
      : lv === 4
        ? 'bg-orange-100 text-orange-700 border border-orange-200'
        : lv === 3
          ? 'bg-sky-100 text-sky-700 border border-sky-200'
          : lv === 2
            ? 'bg-purple-100 text-purple-700 border border-purple-200'
            : 'bg-slate-100 text-slate-700 border border-slate-200';
  const avatarColor = (lv: number) =>
    lv >= 5
      ? 'bg-amber-500'
      : lv === 4
        ? 'bg-orange-500'
        : lv === 3
          ? 'bg-sky-600'
          : lv === 2
            ? 'bg-purple-600'
            : 'bg-slate-500';

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'admin' | 'blocked'>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | '1' | '2' | '3' | '4' | '5'>('all');
  const [storageFilter, setStorageFilter] = useState<'all' | 'enabled' | 'disabled'>('all');

  const [managedKeyUser, setManagedKeyUser] = useState<UserProfile | null>(null);
  const [durationPickerUid, setDurationPickerUid] = useState<string | null>(null);
  const [storagePickerUid, setStoragePickerUid] = useState<string | null>(null);
  const [rowMenuUid, setRowMenuUid] = useState<string | null>(null);

  const [pendingPasswordUid, setPendingPasswordUid] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [pendingDeleteUid, setPendingDeleteUid] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  // New user creation
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserDisplayName, setNewUserDisplayName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'admin'>('user');
  const [showCreate, setShowCreate] = useState(false);
  const [historyUser, setHistoryUser] = useState<UserProfile | null>(null);
  // v12.15: số trang dịch trong tháng này của từng người (Quản trị Level 5+)
  const [monthPages, setMonthPages] = useState<Record<string, number> | null>(null);
  React.useEffect(() => {
    if (staffLevel < 5) return;
    let alive = true;
    (async () => {
      try {
        const d = new Date();
        const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const token = await getIdToken();
        const r = await fetch(`/api/admin/stats?from=${today.slice(0, 7)}-01&to=${today}&users=0`, { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) return;
        const j = await r.json();
        const m: Record<string, number> = {};
        for (const st of j.stats || []) {
          let t = 0;
          for (const k of ['normal', 'advanced', 'layout', 'summary']) t += Number(st?.d && Object.values(st.d).reduce((a: number, day: any) => a + (Number(day?.[k]?.ok) || 0), 0)) || 0;
          m[st.uid] = (m[st.uid] || 0) + t;
        }
        if (alive) setMonthPages(m);
      } catch { /* thống kê phụ, bỏ qua lỗi */ }
    })();
    return () => { alive = false; };
  }, [staffLevel, getIdToken]);
  const [newUserLevel, setNewUserLevel] = useState<number>(1);
  const [newUserStorage, setNewUserStorage] = useState(false);
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [isCreatingUser, setIsCreatingUser] = useState(false);

  const filteredUsers = allUsers.filter((u) => {
    const searchMatch =
      (u.email || '').toLowerCase().includes(search.toLowerCase()) ||
      (u.displayName || '').toLowerCase().includes(search.toLowerCase());

    let roleMatch = true;
    const isAdminAccount = u.role === 'admin' || u.role === 'deputy';
    if (roleFilter === 'admin') roleMatch = isAdminAccount;
    else if (roleFilter === 'user') roleMatch = !isAdminAccount;
    else if (roleFilter === 'blocked') roleMatch = u.isBlocked === true;

    const effLevel = effOf(u);
    let levelMatch = true;
    if (levelFilter !== 'all') {
      levelMatch = levelFilter === '5' ? effLevel >= 5 : effLevel === Number(levelFilter);
    }

    const storageOn = hasCloudStorageAccess(u, effLevel);
    let storageMatch = true;
    if (storageFilter === 'enabled') storageMatch = storageOn;
    else if (storageFilter === 'disabled') storageMatch = !storageOn;

    return searchMatch && roleMatch && levelMatch && storageMatch;
  });

  const handleCreateUserSubmit = async () => {
    if (!newUserEmail || !newUserPassword) {
      showToast('Vui lòng nhập Email và Mật khẩu', 'error');
      return;
    }
    setIsCreatingUser(true);
    try {
      const out = await onCreateNewUser({
        email: newUserEmail,
        password: newUserPassword,
        displayName: newUserDisplayName,
        role: newUserRole,
        level: newUserRole === 'admin' ? 5 : newUserLevel,
        cloudStorageEnabled: newUserRole === 'admin' ? true : newUserStorage,
      });
      showToast(out && out.reopened
        ? `Email ${newUserEmail} từng bị xoá nên đã được bỏ chặn và mở lại với mật khẩu vừa nhập. Dữ liệu cũ không còn.`
        : 'Đã tạo người dùng mới thành công', 'success');
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserDisplayName('');
      setNewUserLevel(1);
      setNewUserRole('user');
      setNewUserStorage(false);
    } catch (e: any) {
      showToast(e.message || 'Không thể tạo tài khoản', 'error');
    } finally {
      setIsCreatingUser(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* v11.20: thống kê gọn một dòng; bấm để lọc. v19.4: điện thoại một hàng vuốt ngang, không xuống 3 dòng */}
      <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar -mx-3 px-3 sm:mx-0 sm:px-0 sm:flex-wrap">
        {([
          { key: 'all', label: 'Tất cả', n: allUsers.length },
          ...[1, 2, 3, 4].map(lv => ({ key: String(lv), label: `Level ${lv}`, short: `L${lv}`, n: allUsers.filter(u => effOf(u) === lv).length })),
          { key: '5', label: 'Quản trị', n: allUsers.filter(u => effOf(u) >= 5).length },
          { key: 'blocked', label: 'Đã chặn', n: allUsers.filter(u => u.isBlocked).length },
        ]).map(c => {
          const active = c.key === 'blocked' ? roleFilter === 'blocked' : (roleFilter !== 'blocked' && levelFilter === c.key);
          return (
            <button key={c.key} type="button" aria-pressed={active}
              onClick={() => { if (c.key === 'blocked') { setRoleFilter('blocked'); setLevelFilter('all'); } else { setRoleFilter('all'); setLevelFilter(c.key as any); } }}
              className={`shrink-0 whitespace-nowrap h-8 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${active ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
              {(c as any).short ? <><span className="sm:hidden">{(c as any).short}</span><span className="hidden sm:inline">{c.label}</span></> : c.label}<span className={`tabular-nums ${active ? 'text-indigo-100' : 'text-slate-400'}`}>{c.n}</span>
            </button>
          );
        })}
        <span className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-emerald-50 text-emerald-700 text-xs font-medium">
          <HardDrive className="w-3.5 h-3.5" />Lưu trữ đang bật <span className="tabular-nums">{allUsers.filter(u => hasCloudStorageAccess(u, effOf(u))).length}</span>
        </span>
      </div>

      {/* Create User Form Section — v11.20: chỉ hiện khi bấm "Thêm người dùng" */}
      {showCreate && <section className="bg-slate-50/80 p-5 rounded-2xl border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-600" />
            <h4 className="text-xs font-semibold text-slate-800">Thêm người dùng mới</h4>
          </div>
          {newUserRole === 'user' && (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={newUserStorage}
                onChange={(e) => setNewUserStorage(e.target.checked)}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
              Kích hoạt sẵn gói Lưu trữ bản dịch
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="text-[10px] font-semibold text-slate-400">Tên hiển thị</label>
            <input
              type="text"
              placeholder="Nguyễn Văn A"
              value={newUserDisplayName}
              onChange={(e) => setNewUserDisplayName(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
            />
          </div>

          <div>
            <label className="text-[10px] font-semibold text-slate-400">Email</label>
            <input
              type="email"
              placeholder="user@example.com"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1"
            />
          </div>

          <div>
            <label className="text-[10px] font-semibold text-slate-400">Mật khẩu</label>
            <div className="relative mt-1">
              <input
                type={showNewUserPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                className="w-full pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowNewUserPassword(!showNewUserPassword)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showNewUserPassword ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="text-[10px] font-semibold text-slate-400">Level mặc định</label>
            <select
              value={newUserLevel}
              disabled={newUserRole !== 'user'}
              onChange={(e) => setNewUserLevel(Number(e.target.value))}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1 cursor-pointer"
            >
              <option value={1}>Level 1 · Thành viên</option>
              <option value={2}>Level 2 · Gói Cơ bản (1 Key)</option>
              <option value={3}>Level 3 · Nhiều Key Gemini</option>
              <option value={4}>Level 4 · Gói Chuyên gia</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] font-semibold text-slate-400">Vai trò</label>
            <select
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as 'user' | 'admin')}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500 mt-1 cursor-pointer"
            >
              <option value="user">Thành viên (Level 1–4)</option>
              {isPrimaryAdmin && <option value="admin">Quản trị (Level 5)</option>}
            </select>
          </div>

          <div className="flex items-end">
            <button
              onClick={handleCreateUserSubmit}
              disabled={isCreatingUser}
              className="w-full py-2.5 bg-indigo-600 text-white font-semibold rounded-xl text-xs hover:bg-indigo-700 transition flex items-center justify-center gap-2 shadow-md disabled:opacity-50"
            >
              {isCreatingUser ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserPlus className="w-3.5 h-3.5" />
              )}
              Tạo tài khoản
            </button>
          </div>
        </div>
      </section>}

      {/* User Search & Filters */}
      {/* v19.4: điện thoại một hàng gọn: ô tìm, lọc Lưu trữ, làm mới, thêm người dùng (chỉ biểu tượng) */}
      <div className="flex items-center justify-between gap-2 sm:gap-3 bg-white p-2 sm:p-3 rounded-2xl border border-slate-200">
        <div className="relative flex-1 min-w-0 lg:flex-none lg:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="Tìm theo email, tên..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">

          <select
            value={storageFilter}
            onChange={(e) => setStorageFilter(e.target.value as any)}
            aria-label="Lọc theo gói Lưu trữ bản dịch"
            className="h-9 w-[92px] sm:w-auto px-2 sm:px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none font-medium cursor-pointer"
          >
            <option value="all">Lưu trữ: tất cả</option>
            <option value="enabled">Lưu trữ: đã bật</option>
            <option value="disabled">Lưu trữ: chưa bật</option>
          </select>


          <button
            onClick={onRefresh}
            aria-label="Làm mới danh sách"
            className="h-9 w-9 inline-flex items-center justify-center bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition-colors"
            title="Làm mới danh sách"
          >
            <RefreshCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(v => !v)}
            aria-expanded={showCreate}
            aria-label={showCreate ? 'Đóng biểu mẫu' : 'Thêm người dùng'} title={showCreate ? 'Đóng biểu mẫu' : 'Thêm người dùng'}
            className="h-9 w-9 sm:w-auto sm:px-3 justify-center rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            {showCreate ? <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <UserPlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
            <span className="hidden sm:inline">{showCreate ? 'Đóng biểu mẫu' : 'Thêm người dùng'}</span>
          </button>
        </div>
      </div>

      {/* v12.14: danh sách tài khoản dạng hàng gọn — nhãn ngắn, cột thẳng hàng, không xuống dòng lộn xộn */}
      <div className="@container bg-white border border-slate-200 rounded-2xl shadow-sm">
        <div className="hidden @3xl:grid grid-cols-[minmax(150px,1.6fr)_minmax(150px,1.3fr)_minmax(88px,0.9fr)_minmax(72px,0.8fr)_minmax(116px,0.9fr)_172px] gap-x-3 px-4 py-3 border-b border-slate-100 bg-slate-50/70 rounded-t-2xl text-[11px] font-medium text-slate-500">
          <span>Người dùng</span><span>Gói & thời hạn</span><span>Lưu trữ bản dịch</span><span>Key</span><span>Vai trò</span><span className="text-right pr-1">Thao tác</span>
        </div>
        {filteredUsers.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-slate-500">Không tìm thấy tài khoản người dùng phù hợp.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredUsers.map((u) => {
              const isPrimaryUser = isPrimaryAccount(u);
              const effLevel = effOf(u);
              const expInfo = formatLevelExpiration(u.levelExpiresAt);
              const storageEnabled = hasCloudStorageAccess(u, effLevel);
              const storageExpInfo = formatLevelExpiration(u.cloudStorageExpiresAt);
              const keyCounts = userKeysMap[u.uid] || { freeCount: 0, shopAiCount: 0 };
              const isAdminRole = isPrimaryUser || u.role === 'admin' || u.role === 'deputy';
              const isMember = !isAdminRole;
              const canManage = !isPrimaryUser && (isPrimaryAdmin || isMember);
              const levelText = effLevel <= 1 && !u.levelExpiresAt ? 'Miễn phí' : expInfo.text;
              const storageText = storageEnabled ? storageExpInfo.text : (u.cloudStorageEnabled && storageExpInfo.isExpired ? 'Hết hạn' : 'Chưa bật');
              const label = '@3xl:hidden block text-[11px] text-slate-400 mb-1';
              const menuOpen = rowMenuUid === u.uid;
              const chipBtn = 'inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium whitespace-nowrap';
              return (
                <li key={u.uid} className={`hover:bg-slate-50/60 transition-colors ${u.isBlocked ? 'bg-rose-50/40' : ''}`}>
                  {/* v19.4: điện thoại/máy tính bảng hẹp — thẻ gọn 3 hàng: người dùng + Level · hạn/key/lưu trữ · vai trò + thao tác */}
                  <div className="@3xl:hidden px-3 py-3 space-y-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center font-semibold text-sm text-white shrink-0 ${avatarColor(effLevel)}`}>
                        {(u.displayName || u.email || 'U').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 text-sm truncate">{u.displayName || u.email.split('@')[0]}</span>
                          {u.isBlocked && <span className="shrink-0 px-1.5 py-0.5 bg-rose-100 text-rose-700 text-[10px] font-semibold rounded">Bị chặn</span>}
                        </div>
                        <span className="text-xs text-slate-500 block truncate" title={u.email}>{u.email}</span>
                      </div>
                      <span className={`shrink-0 inline-flex items-center h-6 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap ${levelBadge(effLevel)}`} title={`Level ${effLevel} · ${levelName(effLevel)}`}>
                        L{effLevel} · {SHORT_LEVEL[Math.min(effLevel, 6)] || levelName(effLevel)}
                      </span>
                    </div>
                    <div className="relative flex flex-wrap items-center gap-1.5 pl-[46px]">
                      {isMember && (
                        <span>
                          <button type="button" onClick={() => setDurationPickerUid(durationPickerUid === u.uid ? null : u.uid)}
                            className={`${chipBtn} ${expInfo.isExpired ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 bg-white text-slate-600'}`} title="Gia hạn Level">
                            <Clock className="w-3 h-3" />{levelText}<ChevronDown className="w-3 h-3 text-slate-400" />
                          </button>
                          {durationPickerUid === u.uid && (
                            <DurationPicker pos="absolute left-0 top-full mt-1" title="Thời hạn Level" currentText={levelText} tone="indigo"
                              onAdjust={(d) => onUpdateLevel(u.uid, Math.max(2, effLevel), d)}
                              onPermanent={() => onUpdateLevel(u.uid, Math.max(2, effLevel), null)}
                              onClose={() => setDurationPickerUid(null)} />
                          )}
                        </span>
                      )}
                      <button type="button" onClick={() => setManagedKeyUser(u)} className={`${chipBtn} border-slate-200 bg-white text-slate-600`} title="Quản lý key của tài khoản này">
                        <KeyRound className="w-3 h-3" /><b className="font-semibold text-emerald-700 tabular-nums">{keyCounts.freeCount}</b>
                        {keyCounts.shopAiCount > 0 && <span className="tabular-nums">· <b className="font-semibold text-purple-700">{keyCounts.shopAiCount}</b> proxy</span>}
                        {(keyCounts.supportCount || 0) > 0 && <span className="tabular-nums">· <b className="font-semibold text-amber-700">{keyCounts.supportCount}</b> hỗ trợ</span>}
                      </button>
                      {isAdminRole ? (
                        <span className={`${chipBtn} border-emerald-100 bg-emerald-50 text-emerald-700`}><HardDrive className="w-3 h-3" />Có sẵn</span>
                      ) : (
                        <span>
                          <button type="button" onClick={() => setStoragePickerUid(storagePickerUid === u.uid ? null : u.uid)} title="Gói Lưu trữ bản dịch"
                            className={`${chipBtn} ${storageEnabled ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : u.cloudStorageEnabled && storageExpInfo.isExpired ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 bg-white text-slate-500'}`}>
                            <HardDrive className="w-3 h-3" />{storageText}<ChevronDown className="w-3 h-3 opacity-60" />
                          </button>
                          {storagePickerUid === u.uid && (
                            <DurationPicker pos="absolute left-0 top-full mt-1" title="Gói Lưu trữ bản dịch" currentText={storageText} tone="emerald"
                              onAdjust={(d) => onUpdateCloudStorage(u.uid, true, d)}
                              onPermanent={() => onUpdateCloudStorage(u.uid, true, null)}
                              onClose={() => setStoragePickerUid(null)}
                              extra={<button type="button" onClick={() => { onUpdateCloudStorage(u.uid, false, null); setStoragePickerUid(null); }} className="w-full text-left px-2 h-8 text-xs rounded-lg font-semibold text-rose-600 hover:bg-rose-50">Tắt gói Lưu trữ</button>} />
                          )}
                        </span>
                      )}
                      {monthPages?.[u.uid] ? <span className="text-[11px] text-indigo-700 whitespace-nowrap tabular-nums" title="Số trang dịch trong tháng này">{monthPages[u.uid].toLocaleString('vi-VN')} trang/tháng</span> : null}
                    </div>
                    <div className="flex items-center gap-1.5 pl-[46px]">
                      <div className="min-w-0 flex-1">
                        {isPrimaryUser ? (
                          <span className="text-xs font-medium text-slate-600">Quản trị chính</span>
                        ) : isPrimaryAdmin ? (
                          <select value={isAdminRole ? 'admin' : 'user'} onChange={(e) => onUpdateRole(u.uid, u.email, e.target.value as 'admin' | 'user')} aria-label={`Vai trò của ${u.email}`}
                            className="h-8 max-w-[150px] pl-2 pr-1 rounded-lg text-xs bg-white text-slate-700 border border-slate-200 outline-none cursor-pointer">
                            <option value="user">Thành viên</option>
                            <option value="admin">Quản trị (L5)</option>
                          </select>
                        ) : (
                          <span className="text-xs text-slate-600">{isAdminRole ? 'Quản trị (L5+)' : 'Thành viên'}</span>
                        )}
                      </div>
                      {isMember && (
                        <span className="inline-flex items-center h-8 rounded-lg border border-slate-200 bg-white shrink-0">
                          <button onClick={() => onUpdateLevel(u.uid, Math.max(1, effLevel - 1))} disabled={effLevel <= 1} className="w-8 h-8 flex items-center justify-center text-slate-500 disabled:opacity-30" title="Giảm Level" aria-label="Giảm Level"><Minus className="w-3.5 h-3.5" /></button>
                          <span className="w-px h-4 bg-slate-200" />
                          <button onClick={() => onUpdateLevel(u.uid, Math.min(4, effLevel + 1))} disabled={effLevel >= 4} className="w-8 h-8 flex items-center justify-center text-slate-500 disabled:opacity-30" title="Tăng Level" aria-label="Tăng Level"><Plus className="w-3.5 h-3.5" /></button>
                        </span>
                      )}
                      <button type="button" onClick={() => setHistoryUser(u)} aria-label={`Nhật ký của ${u.email}`} title="Nhật ký"
                        className="w-8 h-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><History className="w-4 h-4" /></button>
                      {canManage && (
                        <span className="relative shrink-0">
                          <button type="button" onClick={() => setRowMenuUid(menuOpen ? null : u.uid)} aria-label={`Thao tác khác với ${u.email}`} aria-expanded={menuOpen}
                            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"><MoreHorizontal className="w-4 h-4" /></button>
                          {menuOpen && (
                            <>
                              <div className="fixed inset-0 z-20" onClick={() => setRowMenuUid(null)} />
                              <div role="menu" className="absolute right-0 top-full mt-1 z-30 w-56 bg-white border border-slate-200 rounded-xl shadow-xl p-1">
                                <button role="menuitem" type="button" onClick={() => { setRowMenuUid(null); onSendResetEmail(u.email); }} className="w-full h-10 px-3 rounded-lg text-left text-sm text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2"><Mail className="w-4 h-4 text-indigo-600" />Gửi email đổi mật khẩu</button>
                                {isFull && <button role="menuitem" type="button" onClick={() => { setRowMenuUid(null); setPendingPasswordUid(u.uid); }} className="w-full h-10 px-3 rounded-lg text-left text-sm text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-600" />Đổi mật khẩu trực tiếp</button>}
                                <button role="menuitem" type="button" onClick={() => { setRowMenuUid(null); onToggleBlock(u.uid, u.email, !!u.isBlocked); }} className="w-full h-10 px-3 rounded-lg text-left text-sm text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2">{u.isBlocked ? <><ShieldCheck className="w-4 h-4 text-emerald-600" />Bỏ chặn tài khoản</> : <><ShieldAlert className="w-4 h-4 text-rose-600" />Chặn tài khoản</>}</button>
                                {isFull && staffCan('delete') && <button role="menuitem" type="button" onClick={() => { setRowMenuUid(null); setPendingDeleteUid(u.uid); setDeleteReason(''); }} className="w-full h-10 px-3 rounded-lg text-left text-sm text-rose-600 hover:bg-rose-50 inline-flex items-center gap-2"><Trash2 className="w-4 h-4" />Xoá tài khoản</button>}
                                {(u as any).createdAt && <p className="px-3 pt-1.5 pb-1 text-[11px] text-slate-400 border-t border-slate-100 mt-1">Tạo {formatCreated((u as any).createdAt)}</p>}
                              </div>
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="hidden @3xl:grid grid-cols-[minmax(150px,1.6fr)_minmax(150px,1.3fr)_minmax(88px,0.9fr)_minmax(72px,0.8fr)_minmax(116px,0.9fr)_172px] gap-x-3 px-4 py-3.5 items-center">
                  {/* Người dùng */}
                  <div className="col-span-2 @lg:col-span-4 @3xl:col-span-1 flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center font-semibold text-sm text-white shrink-0 ${avatarColor(effLevel)}`}>
                      {(u.displayName || u.email || 'U').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-900 text-sm truncate">{u.displayName || u.email.split('@')[0]}</span>
                        {u.isBlocked && <span className="shrink-0 px-1.5 py-0.5 bg-rose-100 text-rose-700 text-[10px] font-semibold rounded">Bị chặn</span>}
                      </div>
                      <span className="text-xs text-slate-500 block truncate" title={u.email}>{u.email}</span>
                      {(u as any).createdAt && <span className="text-[11px] text-slate-400 block truncate">Tạo {formatCreated((u as any).createdAt)}</span>}
                      {monthPages?.[u.uid] ? (
                        <span className="text-[11px] text-indigo-700 block truncate" title="Số trang dịch trong tháng này (xem Thống kê dịch)">{monthPages[u.uid].toLocaleString('vi-VN')} trang tháng này</span>
                      ) : null}
                    </div>
                  </div>

                  {/* Gói & thời hạn */}
                  <div className="min-w-0 col-span-2 @lg:col-span-2 @3xl:col-span-1">
                    <span className={label}>Gói & thời hạn</span>
                    <div className="flex items-center gap-1.5">
                      <span className={`inline-flex items-center h-6 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap ${levelBadge(effLevel)}`} title={`Level ${effLevel} · ${levelName(effLevel)}`}>
                        L{effLevel} · {SHORT_LEVEL[Math.min(effLevel, 6)] || levelName(effLevel)}
                      </span>
                      {isMember && (
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                          <button onClick={() => onUpdateLevel(u.uid, Math.max(1, effLevel - 1))} disabled={effLevel <= 1} className="w-6 h-6 flex items-center justify-center text-slate-500 hover:text-slate-900 disabled:opacity-30" title="Giảm Level" aria-label="Giảm Level"><Minus className="w-3 h-3" /></button>
                          <span className="w-px h-4 bg-slate-200" />
                          <button onClick={() => onUpdateLevel(u.uid, Math.min(4, effLevel + 1))} disabled={effLevel >= 4} className="w-6 h-6 flex items-center justify-center text-slate-500 hover:text-slate-900 disabled:opacity-30" title="Tăng Level" aria-label="Tăng Level"><Plus className="w-3 h-3" /></button>
                        </span>
                      )}
                    </div>
                    {isMember && (
                      <div className="relative mt-1 flex items-center gap-1.5 text-xs">
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap ${expInfo.isExpired ? 'text-rose-600 font-medium' : 'text-slate-500'}`}><Clock className="w-3 h-3" />{levelText}</span>
                        <button onClick={() => setDurationPickerUid(durationPickerUid === u.uid ? null : u.uid)} className="text-indigo-600 hover:text-indigo-800 font-medium whitespace-nowrap inline-flex items-center gap-0.5">
                          Gia hạn<ChevronDown className="w-3 h-3" />
                        </button>
                        {durationPickerUid === u.uid && (
                          <DurationPicker title="Thời hạn Level" currentText={levelText} tone="indigo"
                            onAdjust={(d) => onUpdateLevel(u.uid, Math.max(2, effLevel), d)}
                            onPermanent={() => onUpdateLevel(u.uid, Math.max(2, effLevel), null)}
                            onClose={() => setDurationPickerUid(null)} />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Lưu trữ */}
                  <div className="min-w-0 col-span-2 @lg:col-span-2 @3xl:col-span-1">
                    <span className={label}>Lưu trữ bản dịch</span>
                    {isAdminRole ? (
                      <span className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 whitespace-nowrap"><HardDrive className="w-3 h-3" />Có sẵn</span>
                    ) : (
                      <div className="relative flex items-center gap-1.5 flex-wrap">
                        <span className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap ${
                          storageEnabled ? 'bg-emerald-50 text-emerald-700' : u.cloudStorageEnabled && storageExpInfo.isExpired ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-500'}`}>
                          <HardDrive className="w-3 h-3" />{storageText}
                        </span>
                        <button onClick={() => setStoragePickerUid(storagePickerUid === u.uid ? null : u.uid)} className="text-xs text-emerald-700 hover:text-emerald-900 font-medium whitespace-nowrap inline-flex items-center gap-0.5">
                          {storageEnabled ? 'Đổi' : 'Bật'}<ChevronDown className="w-3 h-3" />
                        </button>
                        {storagePickerUid === u.uid && (
                          <DurationPicker title="Gói Lưu trữ bản dịch" currentText={storageText} tone="emerald"
                            onAdjust={(d) => onUpdateCloudStorage(u.uid, true, d)}
                            onPermanent={() => onUpdateCloudStorage(u.uid, true, null)}
                            onClose={() => setStoragePickerUid(null)}
                            extra={<button type="button" onClick={() => { onUpdateCloudStorage(u.uid, false, null); setStoragePickerUid(null); }} className="w-full text-left px-2 h-8 text-xs rounded-lg font-semibold text-rose-600 hover:bg-rose-50">Tắt gói Lưu trữ</button>} />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Key */}
                  <div className="min-w-0">
                    <span className={label}>Key</span>
                    <button onClick={() => setManagedKeyUser(u)} className="group inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-h-7 max-w-full px-2 py-1 rounded-md border border-slate-200 bg-white hover:border-indigo-300 text-xs text-slate-700 text-left" title="Quản lý key của tài khoản này">
                      <span className="tabular-nums whitespace-nowrap"><b className="font-semibold text-emerald-700">{keyCounts.freeCount}</b> Gemini</span>
                      {keyCounts.shopAiCount > 0 && <span className="tabular-nums whitespace-nowrap text-slate-400">· <b className="font-semibold text-purple-700">{keyCounts.shopAiCount}</b> proxy</span>}
                      {(keyCounts.supportCount || 0) > 0 && <span className="tabular-nums whitespace-nowrap text-slate-400">· <b className="font-semibold text-amber-700">{keyCounts.supportCount}</b> hỗ trợ</span>}
                    </button>
                  </div>

                  {/* Vai trò */}
                  <div className="min-w-0">
                    <span className={label}>Vai trò</span>
                    {isPrimaryUser ? (
                      <span className={`inline-flex items-center h-6 px-2 rounded-md text-[11px] font-semibold whitespace-nowrap max-w-full overflow-hidden ${levelBadge(6)}`}>Quản trị chính</span>
                    ) : isPrimaryAdmin ? (
                      <select value={isAdminRole ? 'admin' : 'user'} onChange={(e) => onUpdateRole(u.uid, u.email, e.target.value as 'admin' | 'user')}
                        className="h-7 w-full min-w-0 pl-2 pr-1 rounded-md text-xs bg-white text-slate-700 border border-slate-200 outline-none cursor-pointer">
                        <option value="user">Thành viên</option>
                        <option value="admin">Quản trị (L5)</option>
                      </select>
                    ) : (
                      <span className="text-xs text-slate-600">{isAdminRole ? 'Quản trị (L5+)' : 'Thành viên'}</span>
                    )}
                  </div>

                  {/* Thao tác */}
                  <div className="col-span-2 @lg:col-span-4 @3xl:col-span-1 justify-self-end">
                        <div className="flex items-center justify-end gap-0.5">
                          <button type="button" onClick={() => setHistoryUser(u)} aria-label={`Nhật ký của ${u.email}`} title="Nhật ký: ngày tạo, đổi Level, gia hạn…"
                            className="p-2 hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded-lg transition-colors">
                            <History className="w-4 h-4" />
                          </button>
                          {!isFull || !canManage ? (
                            canManage && (
                              <button
                                onClick={() => onSendResetEmail(u.email)}
                                className="p-2 hover:bg-indigo-50 text-indigo-600 rounded-lg transition-colors"
                                title="Gửi email đổi mật khẩu"
                              >
                                <Mail className="w-4 h-4" />
                              </button>
                            )
                          ) : (
                            <>
                              <button
                                onClick={() => onSendResetEmail(u.email)}
                                className="p-2 hover:bg-indigo-50 text-indigo-600 rounded-lg transition-colors"
                                title="Gửi email đổi mật khẩu"
                              >
                                <Mail className="w-4 h-4" />
                              </button>

                              <button
                                onClick={() => setPendingPasswordUid(u.uid)}
                                className="p-2 hover:bg-amber-50 text-amber-600 rounded-lg transition-colors"
                                title="Đổi mật khẩu trực tiếp"
                              >
                                <KeyRound className="w-4 h-4" />
                              </button>
                            </>
                          )}

                          {canManage && (
                            <button
                              onClick={() => onToggleBlock(u.uid, u.email, !!u.isBlocked)}
                              className={`p-2 rounded-lg transition-colors ${
                                u.isBlocked
                                  ? 'hover:bg-emerald-50 text-emerald-600'
                                  : 'hover:bg-rose-50 text-rose-600'
                              }`}
                              title={u.isBlocked ? 'Bỏ chặn tài khoản' : 'Chặn tài khoản này'}
                            >
                              {u.isBlocked ? (
                                <ShieldCheck className="w-4 h-4" />
                              ) : (
                                <ShieldAlert className="w-4 h-4" />
                              )}
                            </button>
                          )}

                          {!isFull || !canManage || !staffCan('delete') ? null : (
                            <button
                              onClick={() => { setPendingDeleteUid(u.uid); setDeleteReason(''); }}
                              className="p-2 hover:bg-rose-50 text-rose-600 rounded-lg transition-colors"
                              title="Xoá tài khoản (vào mục Tài khoản đã xoá, khôi phục được)"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                  </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* v14: xác nhận xoá trong hộp thoại riêng (trước đây ô lý do nằm trong hàng, đè lên cột Key và Vai trò) */}
      {(() => {
        const du = pendingDeleteUid ? allUsers.find(x => x.uid === pendingDeleteUid) : null;
        if (!du) return null;
        const close = () => { setPendingDeleteUid(null); setDeleteReason(''); };
        return (
          createPortal(<div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="del-user-title">
            <div className="absolute inset-0 bg-slate-900/50" onClick={close} />
            <form className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 space-y-3"
              onSubmit={e => { e.preventDefault(); onDeleteUser(du.uid, du.email, deleteReason.trim()); close(); }}>
              <h3 id="del-user-title" className="text-base font-semibold text-slate-900">Xoá tài khoản {du.email}?</h3>
              <p className="text-sm text-slate-600">Tài khoản bị khoá đăng nhập và chuyển vào mục Tài khoản đã xoá. Level, key, tài liệu và lịch sử vẫn giữ nguyên, khôi phục được bất cứ lúc nào.</p>
              <label className="block"><span className="text-xs text-slate-500">Lý do xoá (không bắt buộc)</span>
                <input autoFocus value={deleteReason} onChange={e => setDeleteReason(e.target.value)} maxLength={300}
                  placeholder="VD: tài khoản trùng, vi phạm điều khoản" className="mt-1 w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" /></label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={close} className="h-10 px-4 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
                <button type="submit" className="h-10 px-4 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700">Xoá tài khoản</button>
              </div>
            </form>
          </div>, document.body)
        );
      })()}
      {(() => {
        const pu = pendingPasswordUid ? allUsers.find(x => x.uid === pendingPasswordUid) : null;
        if (!pu) return null;
        const close = () => { setPendingPasswordUid(null); setNewPasswordInput(''); };
        return createPortal(
          <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="pw-user-title">
            <div className="absolute inset-0 bg-slate-900/50" onClick={close} />
            <form className="relative bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 space-y-3"
              onSubmit={e => { e.preventDefault(); onChangePasswordDirect(pu.uid, pu.email, newPasswordInput); close(); }}>
              <h3 id="pw-user-title" className="text-base font-semibold text-slate-900">Đặt mật khẩu mới cho {pu.email}</h3>
              <label className="block"><span className="text-xs text-slate-500">Mật khẩu mới (ít nhất 6 ký tự)</span>
                <input autoFocus type="text" value={newPasswordInput} onChange={e => setNewPasswordInput(e.target.value)} minLength={6}
                  className="mt-1 w-full h-10 px-3 rounded-lg border border-slate-200 text-sm" /></label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={close} className="h-10 px-4 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Huỷ</button>
                <button type="submit" disabled={newPasswordInput.length < 6} className="h-10 px-4 rounded-lg bg-indigo-600 disabled:opacity-50 text-white text-sm font-semibold hover:bg-indigo-700">Đổi mật khẩu</button>
              </div>
            </form>
          </div>, document.body);
      })()}
      {historyUser && <UserHistoryModal user={historyUser} onClose={() => setHistoryUser(null)} />}
      {/* User Keys Manager Modal */}
      {managedKeyUser && (
        <UserKeysManagerModal
          user={managedKeyUser}
          onClose={() => setManagedKeyUser(null)}
          showToast={showToast}
          staffLevel={staffLevel}
          getIdToken={getIdToken}
          canDelete={canDelete}
        />
      )}
    </div>
  );
};
