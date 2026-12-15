import React, { useState } from 'react';
import {
  UserProfile,
  getEffectiveUserLevel,
  formatLevelExpiration,
  hasCloudStorageAccess,
} from '../../types';
import { levelName } from '../../services/levels';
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
} from 'lucide-react';

interface UserAccountsManagerProps {
  allUsers: UserProfile[];
  userKeysMap: Record<string, { freeCount: number; shopAiCount: number }>;
  onUpdateLevel: (uid: string, level: number, durationDays?: number | null) => Promise<void>;
  onUpdateCloudStorage: (uid: string, enabled: boolean, durationDays?: number | null) => Promise<void>;
  onToggleBlock: (uid: string, email: string, isBlocked: boolean) => Promise<void>;
  onUpdateRole: (uid: string, email: string, role: 'admin' | 'deputy' | 'user') => Promise<void>;
  onDeleteUser: (uid: string, email: string) => Promise<void>;
  onChangePasswordDirect: (uid: string, email: string, newPass: string) => Promise<void>;
  onSendResetEmail: (email: string) => Promise<void>;
  onCreateNewUser: (data: any) => Promise<void>;
  onRefresh: () => void;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  /** 5 = Quản trị, 6 = Quản trị viên chính */
  staffLevel: number;
  isPrimaryAdmin: boolean;
  getIdToken: () => Promise<string>;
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
}> = ({ title, currentText, tone, onAdjust, onPermanent, onClose, extra }) => {
  const [custom, setCustom] = React.useState('');
  const n = Math.floor(Number(custom));
  const valid = Number.isFinite(n) && n >= 1 && n <= 3650;
  const chip = tone === 'indigo'
    ? 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
    : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100';
  const run = (d: number) => { onAdjust(d); onClose(); };
  return (
    <div className="absolute left-0 mt-1 w-64 bg-white border border-slate-200 rounded-xl shadow-xl p-3 z-30 space-y-3"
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
}) => {
  const isFull = staffLevel >= 5;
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

  const [pendingPasswordUid, setPendingPasswordUid] = useState<string | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [pendingDeleteUid, setPendingDeleteUid] = useState<string | null>(null);

  // New user creation
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserDisplayName, setNewUserDisplayName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'admin'>('user');
  const [showCreate, setShowCreate] = useState(false);
  const [historyUser, setHistoryUser] = useState<UserProfile | null>(null);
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
      await onCreateNewUser({
        email: newUserEmail,
        password: newUserPassword,
        displayName: newUserDisplayName,
        role: newUserRole,
        level: newUserRole === 'admin' ? 5 : newUserLevel,
        cloudStorageEnabled: newUserRole === 'admin' ? true : newUserStorage,
      });
      showToast('Đã tạo người dùng mới thành công', 'success');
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
    <div className="space-y-6">
      {/* v11.20: thống kê gọn một dòng; bấm để lọc */}
      <div className="flex flex-wrap items-center gap-2">
        {([
          { key: 'all', label: 'Tất cả', n: allUsers.length },
          ...[1, 2, 3, 4].map(lv => ({ key: String(lv), label: `Level ${lv}`, n: allUsers.filter(u => effOf(u) === lv).length })),
          { key: '5', label: 'Quản trị', n: allUsers.filter(u => effOf(u) >= 5).length },
          { key: 'blocked', label: 'Đã chặn', n: allUsers.filter(u => u.isBlocked).length },
        ]).map(c => {
          const active = c.key === 'blocked' ? roleFilter === 'blocked' : (roleFilter !== 'blocked' && levelFilter === c.key);
          return (
            <button key={c.key} type="button" aria-pressed={active}
              onClick={() => { if (c.key === 'blocked') { setRoleFilter('blocked'); setLevelFilter('all'); } else { setRoleFilter('all'); setLevelFilter(c.key as any); } }}
              className={`h-8 px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${active ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
              {c.label}<span className={`tabular-nums ${active ? 'text-indigo-100' : 'text-slate-400'}`}>{c.n}</span>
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
      <div className="flex flex-col lg:flex-row items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200">
        <div className="relative w-full lg:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="Tìm theo email, tên..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">

          <select
            value={storageFilter}
            onChange={(e) => setStorageFilter(e.target.value as any)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none font-medium cursor-pointer"
          >
            <option value="all">Tất cả Lưu trữ</option>
            <option value="enabled">Đã bật Lưu trữ</option>
            <option value="disabled">Chưa bật Lưu trữ</option>
          </select>


          <button
            onClick={onRefresh}
            aria-label="Làm mới danh sách"
            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition-colors"
            title="Làm mới danh sách"
          >
            <RefreshCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(v => !v)}
            aria-expanded={showCreate}
            className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {showCreate ? 'Đóng biểu mẫu' : 'Thêm người dùng'}
          </button>
        </div>
      </div>

      {/* Users Table */}
      {/* v11.20: không cắt (overflow) ở dạng thẻ để hộp chọn thời hạn hiện đủ */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm 2xl:overflow-hidden">
        <div className="2xl:overflow-x-auto pb-2 2xl:pb-0">
          <table className="w-full text-left text-xs block 2xl:table">
            <thead className="hidden 2xl:table-header-group bg-slate-50 text-slate-500 font-semibold border-b border-slate-100">
              <tr>
                <th className="px-4 py-3.5">Người dùng</th>
                <th className="px-4 py-3.5">Level & Thời hạn</th>
                <th className="px-4 py-3.5">Lưu trữ bản dịch</th>
                <th className="px-4 py-3.5">Keys Khả Dụng</th>
                <th className="px-4 py-3.5">Vai trò</th>
                <th className="px-4 py-3.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="block 2xl:table-row-group divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="block 2xl:table-cell px-6 py-12 text-center text-slate-500">
                    Không tìm thấy tài khoản người dùng phù hợp.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isPrimaryUser = isPrimaryAccount(u);
                  const effLevel = effOf(u);
                  const expInfo = formatLevelExpiration(u.levelExpiresAt);
                  const storageEnabled = hasCloudStorageAccess(u, effLevel);
                  const storageExpInfo = formatLevelExpiration(u.cloudStorageExpiresAt);
                  const keyCounts = userKeysMap[u.uid] || { freeCount: 0, shopAiCount: 0 };
                  const isAdminRole = isPrimaryUser || u.role === 'admin' || u.role === 'deputy';
                  const isMember = !isAdminRole;
                  const canManage = !isPrimaryUser && (isPrimaryAdmin || isMember); // v11.20: không thao tác xoá/khoá trên tài khoản quản trị viên chính

                  return (
                    <tr
                      key={u.uid}
                      className={`grid grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem] lg:items-start gap-x-4 gap-y-3 p-4 2xl:p-0 2xl:table-row hover:bg-slate-50/60 transition-colors ${u.isBlocked ? 'bg-rose-50/30' : ''}`}
                    >
                      {/* User Info */}
                      <td className="col-span-2 lg:col-span-1 2xl:px-4 2xl:py-4 2xl:table-cell">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center font-semibold text-xs text-white shadow-inner shrink-0 ${avatarColor(effLevel)}`}
                          >
                            {(u.displayName || u.email || 'U').charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-800 text-xs">
                                {u.displayName || u.email.split('@')[0]}
                              </span>
                              {u.isBlocked && (
                                <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 text-[10px] font-semibold rounded-md">
                                  Bị chặn
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-500 block truncate" title={u.email}>{u.email}</span>
                            {(u as any).createdAt && <span className="text-[10px] text-slate-400 block">Tạo {formatCreated((u as any).createdAt)}</span>}
                          </div>
                        </div>
                      </td>

                      {/* Level & Expiration Duration Management */}
                      <td className="col-span-2 lg:col-span-1 2xl:px-4 2xl:py-4 2xl:table-cell">
                        <span className="2xl:hidden block text-[11px] text-slate-500 mb-1.5">Level & thời hạn</span>
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-block max-w-full px-2 py-0.5 rounded-lg text-[11px] font-semibold leading-snug ${levelBadge(effLevel)}`}
                            >
                              Level {effLevel} · {levelName(effLevel)}
                            </span>

                            {isMember && (
                              <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
                                <button
                                  onClick={() => onUpdateLevel(u.uid, Math.max(1, effLevel - 1))}
                                  disabled={effLevel <= 1}
                                  className="p-1 hover:bg-white rounded text-slate-600 disabled:opacity-30"
                                  title="Giảm Level"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => onUpdateLevel(u.uid, Math.min(4, effLevel + 1))}
                                  disabled={effLevel >= 4}
                                  className="p-1 hover:bg-white rounded text-slate-600 disabled:opacity-30"
                                  title="Tăng Level"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>

                          {isMember && (
                            <div className="flex items-center gap-2 text-[10px]">
                              <span
                                className={`font-medium flex items-center gap-1 ${
                                  expInfo.isExpired ? 'text-rose-500 font-semibold' : 'text-slate-500'
                                }`}
                              >
                                <Clock className="w-3 h-3" />
                                {effLevel <= 1 && !u.levelExpiresAt ? 'Miễn phí' : expInfo.text}
                              </span>

                              <div className="relative">
                                <button
                                  onClick={() =>
                                    setDurationPickerUid(durationPickerUid === u.uid ? null : u.uid)
                                  }
                                  className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md font-semibold text-[10px] whitespace-nowrap transition-colors flex items-center gap-1"
                                >
                                  Thời hạn
                                  <ChevronDown className="w-2.5 h-2.5" />
                                </button>

                                {durationPickerUid === u.uid && (
                                  <DurationPicker
                                    title="Thời hạn Level"
                                    currentText={effLevel <= 1 && !u.levelExpiresAt ? 'Miễn phí' : expInfo.text}
                                    tone="indigo"
                                    onAdjust={(d) => onUpdateLevel(u.uid, Math.max(2, effLevel), d)}
                                    onPermanent={() => onUpdateLevel(u.uid, Math.max(2, effLevel), null)}
                                    onClose={() => setDurationPickerUid(null)}
                                  />
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Cloud Storage Add-on Column */}
                      <td className="col-span-2 sm:col-span-1 lg:col-span-1 2xl:px-4 2xl:py-4 2xl:table-cell">
                        <span className="2xl:hidden block text-[11px] text-slate-500 mb-1.5">Lưu trữ bản dịch</span>
                        {isAdminRole ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <HardDrive className="w-3 h-3" />
                            Có sẵn (Admin)
                          </span>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${
                                  storageEnabled
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : u.cloudStorageEnabled && storageExpInfo.isExpired
                                      ? 'bg-rose-50 text-rose-600 border-rose-200'
                                      : 'bg-slate-50 text-slate-500 border-slate-200'
                                }`}
                              >
                                <HardDrive className="w-3 h-3" />
                                {storageEnabled
                                  ? storageExpInfo.text
                                  : u.cloudStorageEnabled && storageExpInfo.isExpired
                                    ? 'Hết hạn'
                                    : 'Chưa bật'}
                              </span>

                              <div className="relative">
                                <button
                                  onClick={() =>
                                    setStoragePickerUid(storagePickerUid === u.uid ? null : u.uid)
                                  }
                                  className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-md font-semibold text-[10px] whitespace-nowrap transition-colors flex items-center gap-1"
                                >
                                  Lưu trữ
                                  <ChevronDown className="w-2.5 h-2.5" />
                                </button>

                                {storagePickerUid === u.uid && (
                                  <DurationPicker
                                    title="Gói Lưu trữ bản dịch"
                                    currentText={storageEnabled ? storageExpInfo.text : (u.cloudStorageEnabled && storageExpInfo.isExpired ? 'Hết hạn' : 'Chưa bật')}
                                    tone="emerald"
                                    onAdjust={(d) => onUpdateCloudStorage(u.uid, true, d)}
                                    onPermanent={() => onUpdateCloudStorage(u.uid, true, null)}
                                    onClose={() => setStoragePickerUid(null)}
                                    extra={
                                      <button type="button" onClick={() => { onUpdateCloudStorage(u.uid, false, null); setStoragePickerUid(null); }}
                                        className="w-full text-left px-2 h-8 text-xs rounded-lg font-semibold text-rose-600 hover:bg-rose-50">Tắt gói Lưu trữ</button>
                                    }
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Account Keys Summary & Action */}
                      <td className="col-span-2 sm:col-span-1 lg:col-span-1 2xl:px-4 2xl:py-4 2xl:table-cell">
                        <span className="2xl:hidden block text-[11px] text-slate-500 mb-1.5">Key</span>
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-100 rounded-md font-semibold">
                              Gemini: {keyCounts.freeCount}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-100 rounded-md font-semibold">
                              Proxy: {keyCounts.shopAiCount}
                            </span>
                          </div>

                          <button
                            onClick={() => setManagedKeyUser(u)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-700 rounded-lg text-[10px] font-semibold transition flex items-center gap-1.5"
                          >
                            <KeyRound className="w-3 h-3" />
                            Quản lý Keys ({keyCounts.freeCount + keyCounts.shopAiCount})
                          </button>
                        </div>
                      </td>

                      {/* Role: chỉ Quản trị viên chính (Level 6) mới cấp/thu hồi Level 5 */}
                      <td className="2xl:px-4 2xl:py-4 2xl:table-cell">
                        <span className="2xl:hidden block text-[11px] text-slate-500 mb-1.5">Vai trò</span>
                        {isPrimaryUser ? (
                          <span className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold whitespace-nowrap ${levelBadge(6)}`}>Quản trị viên chính (L6)</span>
                        ) : isPrimaryAdmin ? (
                          <select
                            value={isAdminRole ? 'admin' : 'user'}
                            onChange={(e) =>
                              onUpdateRole(u.uid, u.email, e.target.value as 'admin' | 'user')
                            }
                            className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-100 outline-none cursor-pointer"
                          >
                            <option value="user">Thành viên (L1–L4)</option>
                            <option value="admin">Quản trị (L5)</option>
                          </select>
                        ) : (
                          <span
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold ${levelBadge(effLevel)}`}
                          >
                            {isAdminRole ? 'Quản trị (L5+)' : 'Thành viên'}
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="2xl:px-4 2xl:py-4 2xl:table-cell 2xl:text-right self-end">
                        <div className="flex items-center justify-end gap-1">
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
                          ) : pendingPasswordUid === u.uid ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={newPasswordInput}
                                onChange={(e) => setNewPasswordInput(e.target.value)}
                                placeholder="Mật khẩu mới"
                                className="px-2 py-1 bg-white border rounded-lg text-[10px] w-24 outline-none focus:ring-1 focus:ring-indigo-500"
                                autoFocus
                              />
                              <button
                                onClick={() => {
                                  onChangePasswordDirect(u.uid, u.email, newPasswordInput);
                                  setPendingPasswordUid(null);
                                  setNewPasswordInput('');
                                }}
                                className="p-1 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setPendingPasswordUid(null)}
                                className="p-1 bg-slate-100 text-slate-600 rounded-lg"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                            </div>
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

                          {!isFull || !canManage ? null : pendingDeleteUid === u.uid ? (
                            <button
                              onClick={() => {
                                onDeleteUser(u.uid, u.email);
                                setPendingDeleteUid(null);
                              }}
                              className="px-2 py-1 bg-rose-600 text-white text-[10px] font-semibold rounded-lg hover:bg-rose-700"
                            >
                              Xóa luôn
                            </button>
                          ) : (
                            <button
                              onClick={() => setPendingDeleteUid(u.uid)}
                              className="p-2 hover:bg-rose-50 text-rose-600 rounded-lg transition-colors"
                              title="Xóa tài khoản"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {historyUser && <UserHistoryModal user={historyUser} onClose={() => setHistoryUser(null)} />}
      {/* User Keys Manager Modal */}
      {managedKeyUser && (
        <UserKeysManagerModal
          user={managedKeyUser}
          onClose={() => setManagedKeyUser(null)}
          showToast={showToast}
          staffLevel={staffLevel}
          getIdToken={getIdToken}
        />
      )}
    </div>
  );
};
