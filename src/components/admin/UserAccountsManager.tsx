import React, { useState } from 'react';
import {
  UserProfile,
  getEffectiveUserLevel,
  formatLevelExpiration,
  hasCloudStorageAccess,
} from '../../types';
import { levelName } from '../../services/levels';
import { UserKeysManagerModal } from './UserKeysManagerModal';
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

    const effLevel = getEffectiveUserLevel(u);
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
      {/* Key Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        <div className="bg-indigo-50/80 p-3.5 rounded-2xl border border-indigo-100 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-indigo-500">Tổng tài khoản</span>
            <p className="text-xl font-semibold text-indigo-950 tabular-nums">{allUsers.length}</p>
          </div>
          <Users className="w-5 h-5 text-indigo-400 opacity-70" />
        </div>
        {[1, 2, 3, 4].map((lv) => (
          <div
            key={lv}
            className="bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between"
          >
            <div>
              <span className="text-[10px] font-semibold text-slate-500 block">
                Level {lv}
              </span>
              <span className="text-[10px] text-slate-400 block truncate max-w-[100px]">
                {levelName(lv)}
              </span>
              <p className="text-xl font-semibold text-slate-900 tabular-nums">
                {allUsers.filter((u) => getEffectiveUserLevel(u) === lv).length}
              </p>
            </div>
            {lv === 1 ? (
              <UserIcon className="w-5 h-5 text-slate-400 opacity-60" />
            ) : (
              <Sparkles className="w-5 h-5 text-purple-400 opacity-60" />
            )}
          </div>
        ))}
        <div className="bg-amber-50/80 p-3.5 rounded-2xl border border-amber-100 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-amber-700 block">Level 5–6</span>
            <span className="text-[10px] text-amber-600 block">Quản trị</span>
            <p className="text-xl font-semibold text-amber-950 tabular-nums">
              {allUsers.filter((u) => getEffectiveUserLevel(u) >= 5).length}
            </p>
          </div>
          <ShieldCheck className="w-5 h-5 text-amber-500 opacity-70" />
        </div>
        <div className="bg-emerald-50/80 p-3.5 rounded-2xl border border-emerald-100 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-emerald-700 block">Lưu trữ online</span>
            <span className="text-[10px] text-emerald-600 block">Đang bật</span>
            <p className="text-xl font-semibold text-emerald-950 tabular-nums">
              {allUsers.filter((u) => hasCloudStorageAccess(u, getEffectiveUserLevel(u))).length}
            </p>
          </div>
          <HardDrive className="w-5 h-5 text-emerald-500 opacity-70" />
        </div>
      </div>

      {/* Create User Form Section */}
      <section className="bg-slate-50/80 p-5 rounded-2xl border border-slate-200 space-y-3">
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
              <option value={4}>Level 4 · Gói Doanh nghiệp</option>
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
      </section>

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
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value as any)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none font-medium cursor-pointer"
          >
            <option value="all">Tất cả Level</option>
            {[1, 2, 3, 4].map((lv) => (
              <option key={lv} value={String(lv)}>
                Level {lv} · {levelName(lv)}
              </option>
            ))}
            <option value="5">Level 5–6 · Quản trị</option>
          </select>

          <select
            value={storageFilter}
            onChange={(e) => setStorageFilter(e.target.value as any)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none font-medium cursor-pointer"
          >
            <option value="all">Tất cả Lưu trữ</option>
            <option value="enabled">Đã bật Lưu trữ</option>
            <option value="disabled">Chưa bật Lưu trữ</option>
          </select>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as any)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none font-medium cursor-pointer"
          >
            <option value="all">Tất cả vai trò</option>
            <option value="user">Thành viên (L1–L4)</option>
            <option value="admin">Quản trị (L5–L6)</option>
            <option value="blocked">Đã chặn</option>
          </select>

          <button
            onClick={onRefresh}
            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition-colors"
            title="Làm mới danh sách"
          >
            <RefreshCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-400 font-semibold border-b border-slate-100">
              <tr>
                <th className="px-4 py-3.5">Người dùng</th>
                <th className="px-4 py-3.5">Level & Thời hạn</th>
                <th className="px-4 py-3.5">Lưu trữ bản dịch</th>
                <th className="px-4 py-3.5">Keys Khả Dụng</th>
                <th className="px-4 py-3.5">Vai trò</th>
                <th className="px-4 py-3.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-slate-400 italic">
                    Không tìm thấy tài khoản người dùng phù hợp.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const effLevel = getEffectiveUserLevel(u);
                  const expInfo = formatLevelExpiration(u.levelExpiresAt);
                  const storageEnabled = hasCloudStorageAccess(u, effLevel);
                  const storageExpInfo = formatLevelExpiration(u.cloudStorageExpiresAt);
                  const keyCounts = userKeysMap[u.uid] || { freeCount: 0, shopAiCount: 0 };
                  const isAdminRole = u.role === 'admin' || u.role === 'deputy';
                  const isMember = !isAdminRole;
                  const canManage = isPrimaryAdmin || isMember;

                  return (
                    <tr
                      key={u.uid}
                      className={`hover:bg-slate-50/60 transition-colors ${u.isBlocked ? 'bg-rose-50/20' : ''}`}
                    >
                      {/* User Info */}
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center font-semibold text-xs text-white shadow-inner shrink-0 ${avatarColor(effLevel)}`}
                          >
                            {(u.displayName || u.email || 'U').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-800 text-xs">
                                {u.displayName || u.email.split('@')[0]}
                              </span>
                              {u.isBlocked && (
                                <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 text-[9px] font-semibold rounded-md">
                                  Bị chặn
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-400 block">{u.email}</span>
                          </div>
                        </div>
                      </td>

                      {/* Level & Expiration Duration Management */}
                      <td className="px-4 py-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold ${levelBadge(effLevel)}`}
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
                                  className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md font-semibold text-[9px] transition-colors flex items-center gap-1"
                                >
                                  Gia hạn
                                  <ChevronDown className="w-2.5 h-2.5" />
                                </button>

                                {durationPickerUid === u.uid && (
                                  <div className="absolute left-0 mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-xl p-2 z-20 space-y-1">
                                    <p className="text-[9px] font-semibold text-slate-400 px-2 py-1">
                                      Gia hạn Level
                                    </p>
                                    {[
                                      { days: 7, label: '+7 ngày' },
                                      { days: 30, label: '+30 ngày (1 tháng)' },
                                      { days: 90, label: '+90 ngày (3 tháng)' },
                                      { days: 365, label: '+365 ngày (1 năm)' },
                                    ].map((opt) => (
                                      <button
                                        key={opt.days}
                                        onClick={() => {
                                          onUpdateLevel(u.uid, Math.max(2, effLevel), opt.days);
                                          setDurationPickerUid(null);
                                        }}
                                        className="w-full text-left px-2 py-1 text-xs hover:bg-slate-50 rounded-lg text-slate-700 font-medium"
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                    <button
                                      onClick={() => {
                                        onUpdateLevel(u.uid, Math.max(2, effLevel), null);
                                        setDurationPickerUid(null);
                                      }}
                                      className="w-full text-left px-2 py-1 text-xs hover:bg-indigo-50 text-indigo-700 rounded-lg font-semibold"
                                    >
                                      Vĩnh viễn (Không giới hạn)
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Cloud Storage Add-on Column */}
                      <td className="px-4 py-4">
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
                                  className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-md font-semibold text-[9px] transition-colors flex items-center gap-1"
                                >
                                  Lưu trữ
                                  <ChevronDown className="w-2.5 h-2.5" />
                                </button>

                                {storagePickerUid === u.uid && (
                                  <div className="absolute left-0 mt-1 w-44 bg-white border border-slate-200 rounded-xl shadow-xl p-2 z-20 space-y-1">
                                    <p className="text-[9px] font-semibold text-slate-400 px-2 py-1">
                                      Gói Lưu trữ bản dịch
                                    </p>
                                    {[
                                      { days: 7, label: '+7 ngày' },
                                      { days: 30, label: '+30 ngày (1 tháng)' },
                                      { days: 90, label: '+90 ngày (3 tháng)' },
                                      { days: 365, label: '+365 ngày (1 năm)' },
                                    ].map((opt) => (
                                      <button
                                        key={opt.days}
                                        onClick={() => {
                                          onUpdateCloudStorage(u.uid, true, opt.days);
                                          setStoragePickerUid(null);
                                        }}
                                        className="w-full text-left px-2 py-1 text-xs hover:bg-emerald-50 rounded-lg text-slate-700 font-medium"
                                      >
                                        {opt.label}
                                      </button>
                                    ))}
                                    <button
                                      onClick={() => {
                                        onUpdateCloudStorage(u.uid, true, null);
                                        setStoragePickerUid(null);
                                      }}
                                      className="w-full text-left px-2 py-1 text-xs hover:bg-emerald-50 text-emerald-700 rounded-lg font-semibold"
                                    >
                                      Vĩnh viễn
                                    </button>
                                    <button
                                      onClick={() => {
                                        onUpdateCloudStorage(u.uid, false, null);
                                        setStoragePickerUid(null);
                                      }}
                                      className="w-full text-left px-2 py-1 text-xs hover:bg-rose-50 text-rose-600 rounded-lg font-semibold border-t border-slate-100 mt-1 pt-1.5"
                                    >
                                      Tắt lưu trữ
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Account Keys Summary & Action */}
                      <td className="px-4 py-4">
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
                      <td className="px-4 py-4">
                        {isPrimaryAdmin ? (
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
                      <td className="px-4 py-4 text-right">
                        <div className="flex items-center justify-end gap-1">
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
