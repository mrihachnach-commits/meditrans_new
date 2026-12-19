import React, { useState } from 'react';
import { UserProfile } from '../types';
import { UserAccountsManager } from './admin/UserAccountsManager';
import { SystemShopAiKeyManager } from './admin/SystemShopAiKeyManager';
import { FactoryResetPanel } from './admin/FactoryResetPanel';
import { SiteContentManager } from './admin/SiteContentManager';
import { SystemHealthPanel } from './admin/SystemHealthPanel';
import { SystemConfigManager } from './admin/SystemConfigManager';
import { LaunchManager } from './admin/LaunchManager';
import { AssistantManager } from './admin/AssistantManager';
import { AssistantInbox } from './admin/AssistantInbox';
import { UpgradeRequestsManager } from './admin/UpgradeRequestsManager';
import { TrialRequestsManager } from './admin/TrialRequestsManager';
import { SupportKeysManager } from './admin/SupportKeysManager';
import { TelegramManager } from './admin/TelegramManager';
import { AdminLogViewer } from './admin/AdminLogViewer';
import { BankAutoManager, type BankTab } from './admin/BankAutoManager';
import { SeoManager } from './admin/SeoManager';
import { TranslationStatsManager } from './admin/TranslationStatsManager';
import { PageReportsManager } from './admin/PageReportsManager';
import { DocActivityManager } from './admin/DocActivityManager';
import { PurgeLogsPanel } from './admin/PurgeLogsPanel';
import { AdminRolesManager } from './admin/AdminRolesManager';
import { DeletedUsersManager } from './admin/DeletedUsersManager';
import { RevenueManager } from './admin/RevenueManager';
import { collection, query, where, getCountFromServer } from 'firebase/firestore';
import { db } from '../firebase';
import { AppSettingsConfig } from '../services/appSettings';
import { X, Users, Shield, Newspaper, Sliders, Server, Megaphone, Bot, MessagesSquare, Send, ScrollText, Landmark, Search, BarChart3, Flag, KeyRound, LineChart, ChevronDown, Inbox, LayoutDashboard } from 'lucide-react';

interface AdminPanelModalProps {
  allUsers: UserProfile[];
  userKeysMap: Record<string, { freeCount: number; shopAiCount: number; supportCount?: number }>;
  onClose: () => void;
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
  appSettings: AppSettingsConfig;
  currentUserEmail?: string;
  getIdToken: () => Promise<string>;
  /** v12.5: mở thẳng một nhóm (liên kết từ Telegram: /app/?admin=upgrade) */
  initialGroup?: string;
  /** v12.20: quyền theo nhóm quản trị (null = chưa tải → coi như đủ quyền) */
  staffPerms?: { primary: boolean; perms: string[]; roleName: string } | null;
}

export const AdminPanelModal: React.FC<AdminPanelModalProps> = ({
  allUsers,
  userKeysMap,
  onClose,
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
  appSettings,
  currentUserEmail,
  getIdToken,
  initialGroup,
  staffPerms
}) => {
  const isFull = staffLevel >= 5;
  const can = (p: string) => isFull && (isPrimaryAdmin || !staffPerms || staffPerms.primary || staffPerms.perms.includes(p));
  // v11.20: gom mục theo nhóm. v14: gộp Yêu cầu, Key hệ thống, Nhật ký; mỗi mục có thẻ con
  type Group = 'users' | 'requests' | 'keys' | 'revenue' | 'stats' | 'reports' | 'pricing' | 'payments' | 'launch' | 'assistant' | 'inbox' | 'notify' | 'logs' | 'site' | 'seo' | 'system';
  // Liên kết cũ (Telegram ?admin=upgrade|trial|keyorders|docs|supportkeys|roles|deleted) → mục và thẻ mới
  const LEGACY: Record<string, [Group, string]> = {
    upgrade: ['requests', 'upgrade'], keyorders: ['requests', 'keyorders'], trial: ['requests', 'trial'],
    supportkeys: ['keys', 'grant'], docs: ['logs', 'docs'], roles: ['users', 'roles'], deleted: ['users', 'deleted'],
  };
  const init: [Group, string] | null = initialGroup ? (LEGACY[initialGroup] || [initialGroup as Group, '']) : null;
  const [group, setGroup] = useState<Group>(init ? init[0] : 'users');
  const [tabs, setTabs] = useState<Record<string, string>>(() => (init && init[1] ? { [init[0]]: init[1] } : {}));
  const [pendingUpgrades, setPendingUpgrades] = useState(0);
  const [pendingKeyOrders, setPendingKeyOrders] = useState(0);
  const refreshPending = React.useCallback(() => {
    if (!can('upgrade')) return;
    // v13: đơn Hỗ trợ lấy key đếm riêng, không cộng vào "Yêu cầu nâng hạng"
    Promise.all([
      getCountFromServer(query(collection(db, 'upgradeRequests'), where('status', '==', 'pending'))),
      getCountFromServer(query(collection(db, 'upgradeRequests'), where('status', '==', 'pending'), where('pkg', '==', 'keysupport'))).catch(() => null),
    ]).then(([all, key]) => { const k = key ? key.data().count : 0; setPendingKeyOrders(k); setPendingUpgrades(Math.max(0, all.data().count - k)); })
      .catch(() => { /* chưa đăng quy tắc v12.5 */ });
  }, [isFull, staffPerms, isPrimaryAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { refreshPending(); }, [refreshPending]);
  // v13: yêu cầu xin thêm trang dịch thử đang chờ (quyền Tài khoản hoặc Duyệt nâng hạng)
  const canTrial = can('users') || can('upgrade');
  const [pendingTrial, setPendingTrial] = useState(0);
  const refreshPendingTrial = React.useCallback(() => {
    if (!canTrial) return;
    getCountFromServer(query(collection(db, 'trialRequests'), where('status', '==', 'pending')))
      .then(s => setPendingTrial(s.data().count)).catch(() => { /* chưa đăng quy tắc v13 */ });
  }, [canTrial]);
  React.useEffect(() => { refreshPendingTrial(); }, [refreshPendingTrial]);

  // v12.7: xếp theo công việc — Người dùng → Doanh thu → Nội dung & hỗ trợ → Vận hành
  type Section = 'people' | 'revenue' | 'content' | 'ops';
  const SECTION_LABEL: Record<Section, string> = { people: 'Người dùng', revenue: 'Doanh thu', content: 'Nội dung & hỗ trợ', ops: 'Vận hành' };
  const reqBadge = (can('upgrade') ? pendingUpgrades + pendingKeyOrders : 0) + (canTrial ? pendingTrial : 0);
  const groups: Array<{ id: Group; section: Section; label: string; hint: string; icon: React.ElementType; show: boolean; badge?: number }> = [
    { id: 'users', section: 'people', label: 'Tài khoản', hint: 'Level, khoá, mật khẩu, tài khoản đã xoá, nhóm quản trị', icon: Users, show: can('users') || isPrimaryAdmin },
    { id: 'requests', section: 'people', label: 'Yêu cầu', hint: 'Nâng hạng, Hỗ trợ lấy key, thêm trang dịch thử', icon: Inbox, show: can('upgrade') || canTrial, badge: reqBadge },
    { id: 'stats', section: 'people', label: 'Thống kê dịch', hint: 'Số trang theo loại, người dùng, lỗi', icon: BarChart3, show: can('stats') },
    { id: 'revenue', section: 'revenue', label: 'Báo cáo doanh thu', hint: 'Theo ngày, tháng, gói; giao dịch; xuất CSV', icon: LineChart, show: can('revenue') },
    { id: 'pricing', section: 'revenue', label: 'Gói & bảng giá', hint: 'Giá, giới hạn Level 1, dịch thử, tài khoản nhận tiền', icon: Sliders, show: can('settings') },
    { id: 'payments', section: 'revenue', label: 'Ngân hàng tự động', hint: 'MB Bank, SePay: tiền về là tự nâng cấp', icon: Landmark, show: isPrimaryAdmin },
    { id: 'launch', section: 'revenue', label: 'Thông báo & khuyến mại', hint: 'Chạy thử, giảm giá, mã khuyến mại, thông báo', icon: Megaphone, show: can('settings') },
    { id: 'site', section: 'content', label: 'Trang web', hint: 'Bài viết, trang, bình luận, tin nhắn', icon: Newspaper, show: can('site') },
    { id: 'seo', section: 'content', label: 'SEO', hint: 'Điểm SEO từng trang, cài đặt, công cụ', icon: Search, show: can('seo') },
    { id: 'reports', section: 'content', label: 'Báo lỗi trang', hint: 'Ảnh trang dịch lỗi người dùng gửi, xuất ZIP', icon: Flag, show: can('reports') },
    { id: 'inbox', section: 'content', label: 'Hội thoại & góp ý', hint: 'Câu hỏi với trợ lý, góp ý người dùng', icon: MessagesSquare, show: can('inbox') },
    { id: 'assistant', section: 'content', label: 'Trợ lý MedTran', hint: 'Cấu hình AI hướng dẫn sử dụng', icon: Bot, show: isPrimaryAdmin },
    { id: 'keys', section: 'ops', label: 'Key hệ thống', hint: 'Kho key share, Kho key cấp (gói Hỗ trợ lấy key)', icon: KeyRound, show: can('syskeys') },
    { id: 'system', section: 'ops', label: 'Kiểm tra hệ thống', hint: 'Chẩn đoán máy chủ, dọn dữ liệu, đặt lại', icon: Server, show: can('system') || isPrimaryAdmin },
    { id: 'logs', section: 'ops', label: 'Nhật ký', hint: 'Việc quản trị đã làm, hoạt động tài liệu', icon: ScrollText, show: can('logs') || can('docs') },
    { id: 'notify', section: 'ops', label: 'Thông báo Telegram', hint: 'Báo tài khoản mới, nâng hạng…', icon: Send, show: isPrimaryAdmin },
  ];
  const SUBS: Partial<Record<Group, Array<{ id: string; label: string; show: boolean; badge?: number }>>> = {
    users: [
      { id: 'list', label: 'Danh sách tài khoản', show: can('users') },
      { id: 'deleted', label: 'Tài khoản đã xoá', show: can('users') },
      { id: 'roles', label: 'Nhóm quản trị', show: isPrimaryAdmin },
    ],
    requests: [
      { id: 'upgrade', label: 'Nâng hạng', show: can('upgrade'), badge: pendingUpgrades },
      { id: 'keyorders', label: 'Hỗ trợ lấy key', show: can('upgrade'), badge: pendingKeyOrders },
      { id: 'trial', label: 'Thêm trang dịch thử', show: canTrial, badge: pendingTrial },
    ],
    keys: [
      { id: 'share', label: 'Kho key share', show: can('syskeys') },
      { id: 'grant', label: 'Kho key cấp', show: can('syskeys') },
    ],
    system: [
      { id: 'health', label: 'Kiểm tra', show: can('system') },
      { id: 'danger', label: 'Xoá nhật ký & đặt lại', show: isPrimaryAdmin },
    ],
    payments: [
      { id: 'overview', label: 'Tổng quan', show: isPrimaryAdmin },
      { id: 'mbbank', label: 'MB Bank', show: isPrimaryAdmin },
      { id: 'sepay', label: 'SePay', show: isPrimaryAdmin },
    ],
    logs: [
      { id: 'admin', label: 'Quản trị', show: can('logs') },
      { id: 'docs', label: 'Tài liệu', show: can('docs') },
    ],
  };
  const current: Group = groups.find(g => g.id === group && g.show) ? group : (groups.find(g => g.show)?.id || 'users');
  const subList = (SUBS[current] || []).filter(t => t.show);
  const sub = subList.find(t => t.id === tabs[current])?.id || subList[0]?.id || '';
  const setSub = (id: string) => setTabs(p => ({ ...p, [current]: id }));
  const onReq = () => { refreshPending(); refreshPendingTrial(); onRefresh(); };

  return (
    <div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div role="dialog" aria-modal="true" aria-labelledby="admin-title"
        className="bg-white w-full max-w-6xl rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col h-[94dvh] sm:h-[90dvh] border border-slate-200">
        {/* Đầu */}
        <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Shield className="w-5 h-5 text-amber-600 shrink-0" />
            <h2 id="admin-title" className="font-semibold text-slate-900 text-base whitespace-nowrap">Quản trị</h2>
            {/* v19.4: điện thoại chỉ một dòng — ẩn dòng phụ (vai trò đã có ở Cài đặt → Tài khoản) */}
            <span className="hidden sm:inline text-xs text-slate-500 truncate">{isPrimaryAdmin ? 'Quản trị viên chính · Level 6' : `Quản trị · Level 5${staffPerms?.roleName ? ` · nhóm ${staffPerms.roleName}` : ''}`}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
          {/* v19.3: mở trang Tổng quan kinh doanh (thẻ mới, máy chủ vẫn kiểm tra quyền) */}
          {can('revenue') && can('stats') && can('users') && (
            <a href="/app/tong-quan" target="_blank" rel="noopener" aria-label="Tổng quan kinh doanh" title="Tổng quan kinh doanh"
              className="inline-flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <LayoutDashboard className="w-4 h-4 text-indigo-600" /><span className="hidden sm:inline">Tổng quan kinh doanh</span>
            </a>
          )}
          <button onClick={onClose} aria-label="Đóng"
            className="p-2 -m-1 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-700 transition-colors">
            <X className="w-5 h-5" />
          </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* v13: điện thoại + máy tính bảng — ô chọn có nhóm (thấy hết mục và tên nhóm, không phải vuốt dải tab) */}
          <div className="lg:hidden shrink-0 bg-slate-50 border-b border-slate-200 px-4 py-3">
            <label htmlFor="admin-group" className="sr-only">Nhóm quản trị</label>
            <div className="relative">
              {(() => { const G = groups.find(x => x.id === current); return G ? <G.icon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-indigo-600 pointer-events-none" /> : null; })()}
              <select id="admin-group" value={current} onChange={e => setGroup(e.target.value as Group)}
                className="w-full h-11 pl-9 pr-9 appearance-none rounded-xl border border-slate-200 bg-white text-[15px] font-medium text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-none">
                {(Object.keys(SECTION_LABEL) as Section[]).map(sec => {
                  const items = groups.filter(g => g.show && g.section === sec);
                  if (!items.length) return null;
                  return (
                    <optgroup key={sec} label={SECTION_LABEL[sec]}>
                      {items.map(g => <option key={g.id} value={g.id}>{g.label}{g.badge ? ` (${g.badge} chờ)` : ''}</option>)}
                    </optgroup>
                  );
                })}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{groups.find(g => g.id === current)?.hint}</p>
          </div>

          {/* Máy tính: thanh bên như cũ */}
          <nav role="tablist" aria-label="Nhóm quản trị"
            className="hidden lg:flex shrink-0 w-60 bg-slate-50 border-r border-slate-200 p-2 flex-col gap-0.5 overflow-y-auto">
            {/* v19.1: mục menu không co lại (shrink-0) — trước đây danh sách dài hơn khung thì các mục bị ép thấp, dòng mô tả đè lên mục dưới */}
            {groups.filter(g => g.show).map((g, i, arr) => (
              <React.Fragment key={g.id}>
                {(i === 0 || arr[i - 1].section !== g.section) && (
                  <span className={`block shrink-0 px-3 text-[11px] font-medium text-slate-400 ${i === 0 ? 'pt-1' : 'pt-3'} pb-1`}>{SECTION_LABEL[g.section]}</span>
                )}
                <button type="button" role="tab" aria-selected={current === g.id} onClick={() => setGroup(g.id)}
                  className={`shrink-0 text-left rounded-xl px-3 py-2 transition-colors flex items-start gap-2.5 border ${
                    current === g.id ? 'bg-white border-slate-200 shadow-sm' : 'border-transparent hover:bg-white/70'}`}>
                  <g.icon className={`w-4 h-4 mt-0.5 shrink-0 ${current === g.id ? 'text-indigo-600' : 'text-slate-400'}`} />
                  <span className="min-w-0">
                    <span className={`flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${current === g.id ? 'text-slate-900' : 'text-slate-700'}`}>{g.label}{!!g.badge && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">{g.badge}</span>}</span>
                    <span className="block text-[11px] text-slate-500 leading-snug">{g.hint}</span>
                  </span>
                </button>
              </React.Fragment>
            ))}
          </nav>

          {/* Nội dung */}
          <div className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-6 bg-white">
            {subList.length > 1 && (
              <div className="mb-4 sm:mb-5 flex overflow-x-auto no-scrollbar bg-slate-100 rounded-xl p-1 w-full sm:w-fit max-w-full" role="tablist" aria-label={groups.find(g => g.id === current)?.label}>
                {subList.map(t => (
                  <button key={t.id} type="button" role="tab" aria-selected={sub === t.id} onClick={() => setSub(t.id)}
                    className={`flex-1 sm:flex-none justify-center px-2.5 sm:px-3 h-8 rounded-lg text-xs font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                      sub === t.id ? (t.id === 'danger' ? 'bg-white text-rose-700 shadow-sm' : 'bg-white text-slate-900 shadow-sm') : (t.id === 'danger' ? 'text-rose-600 hover:text-rose-800' : 'text-slate-600 hover:text-slate-900')}`}>
                    {t.label}{!!t.badge && <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">{t.badge}</span>}
                  </button>
                ))}
              </div>
            )}
            {current === 'users' && sub === 'deleted' && <DeletedUsersManager showToast={showToast} getIdToken={getIdToken} canDelete={can('delete')} onChanged={onRefresh} />}
            {current === 'users' && sub === 'roles' && isPrimaryAdmin && <AdminRolesManager showToast={showToast} getIdToken={getIdToken} />}
            {current === 'users' && sub === 'list' && (
              <UserAccountsManager
                allUsers={allUsers}
                userKeysMap={userKeysMap}
                onUpdateLevel={onUpdateLevel}
                onUpdateCloudStorage={onUpdateCloudStorage}
                onToggleBlock={onToggleBlock}
                onUpdateRole={onUpdateRole}
                onDeleteUser={onDeleteUser}
                onChangePasswordDirect={onChangePasswordDirect}
                onSendResetEmail={onSendResetEmail}
                onCreateNewUser={onCreateNewUser}
                onRefresh={onRefresh}
                showToast={showToast}
                staffLevel={staffLevel}
                isPrimaryAdmin={isPrimaryAdmin}
                getIdToken={getIdToken}
                canDelete={can('delete')}
              />
            )}
            {current === 'pricing' && (
              <SystemConfigManager settings={appSettings} currentUserEmail={currentUserEmail} showToast={showToast} isPrimaryAdmin={isPrimaryAdmin} />
            )}
            {current === 'launch' && (
              <LaunchManager settings={appSettings} currentUserEmail={currentUserEmail} showToast={showToast} getIdToken={getIdToken} />
            )}
            {current === 'inbox' && isFull && <AssistantInbox showToast={showToast} />}
            {current === 'requests' && sub === 'trial' && isFull && <TrialRequestsManager showToast={showToast} getIdToken={getIdToken} trialPages={appSettings.trial?.pages} trialEnabled={appSettings.trial?.enabled} onChanged={onReq} />}
            {current === 'requests' && sub === 'upgrade' && isFull && <UpgradeRequestsManager only="levels" showToast={showToast} getIdToken={getIdToken} onChanged={onReq} />}
            {current === 'requests' && sub === 'keyorders' && isFull && <UpgradeRequestsManager only="keysupport" showToast={showToast} getIdToken={getIdToken} onChanged={onReq} />}
            {current === 'keys' && sub === 'share' && <SystemShopAiKeyManager showToast={showToast} getIdToken={getIdToken} />}
            {current === 'keys' && sub === 'grant' && <SupportKeysManager showToast={showToast} getIdToken={getIdToken} canDelete={can('delete')} userEmails={allUsers.map(u => u.email).filter(Boolean) as string[]} />}
            {current === 'reports' && isFull && <PageReportsManager showToast={showToast} />}
            {current === 'logs' && sub === 'docs' && isFull && <DocActivityManager showToast={showToast} />}
            {current === 'revenue' && isFull && <RevenueManager showToast={showToast} getIdToken={getIdToken} />}
            {current === 'stats' && isFull && <TranslationStatsManager showToast={showToast} level1Limits={appSettings?.level1Limits} />}
            {current === 'logs' && sub === 'admin' && isFull && <AdminLogViewer showToast={showToast} isPrimaryAdmin={isPrimaryAdmin} />}
            {current === 'seo' && <SeoManager showToast={showToast} getIdToken={getIdToken} staffLevel={staffLevel} />}
            {current === 'payments' && isPrimaryAdmin && <BankAutoManager showToast={showToast} getIdToken={getIdToken} tab={(sub || 'overview') as BankTab} onTab={setSub} />}
            {current === 'notify' && isPrimaryAdmin && <TelegramManager showToast={showToast} getIdToken={getIdToken} />}
            {current === 'assistant' && isPrimaryAdmin && (
              <AssistantManager currentUserEmail={currentUserEmail} showToast={showToast} />
            )}
            {current === 'site' && (
              <SiteContentManager showToast={showToast} getIdToken={getIdToken} staffLevel={staffLevel} />
            )}
            {current === 'system' && sub === 'health' && <SystemHealthPanel showToast={showToast} getIdToken={getIdToken} />}
            {current === 'system' && sub === 'danger' && isPrimaryAdmin && <><PurgeLogsPanel showToast={showToast} getIdToken={getIdToken} /><FactoryResetPanel showToast={showToast} /></>}
          </div>
        </div>
      </div>
    </div>
  );
};
