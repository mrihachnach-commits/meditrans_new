import React, { useState } from 'react';
import { UserProfile } from '../types';
import { UserAccountsManager } from './admin/UserAccountsManager';
import { SystemShopAiKeyManager } from './admin/SystemShopAiKeyManager';
import { FactoryResetPanel } from './admin/FactoryResetPanel';
import { SiteContentManager } from './admin/SiteContentManager';
import { SystemHealthPanel } from './admin/SystemHealthPanel';
import { SystemConfigManager } from './admin/SystemConfigManager';
import { AppSettingsConfig } from '../services/appSettings';
import { X, Users, Shield, Sparkles, ShieldAlert, Newspaper, Activity, Sliders } from 'lucide-react';

interface AdminPanelModalProps {
  allUsers: UserProfile[];
  userKeysMap: Record<string, { freeCount: number; shopAiCount: number }>;
  onClose: () => void;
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
  appSettings: AppSettingsConfig;
  currentUserEmail?: string;
  getIdToken: () => Promise<string>;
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
  getIdToken
}) => {
  const isFull = staffLevel >= 5;
  const [activeTab, setActiveTab] = useState<'users' | 'config' | 'systemShopKeys' | 'posts' | 'health' | 'danger'>('users');

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-6xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] border border-slate-100">
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="bg-amber-500 text-white p-2.5 rounded-2xl shadow-md">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-semibold text-slate-800 text-lg">Trang Quản Trị Hệ Thống</h2>
              <p className="text-xs text-slate-400">
                {isPrimaryAdmin
                  ? 'Quản trị viên chính (Level 6): toàn quyền hệ thống, cấp/thu hồi Level 5 và đặt lại dữ liệu'
                  : 'Quản trị (Level 5): quản lý tài khoản, nâng cấp Level 1–4, gói Lưu trữ, giới hạn & bảng giá'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button 
              onClick={onClose}
              className="p-2 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-600 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation Bar */}
        <div className="px-6 pt-3 bg-slate-50/30 border-b border-slate-100 flex items-center gap-2 overflow-x-auto [&>button]:whitespace-nowrap [&>button]:shrink-0">
          <button
            onClick={() => setActiveTab('users')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'users'
                ? 'bg-white border-slate-200 text-indigo-600 shadow-sm -mb-px'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
            }`}
          >
            <Users className="w-4 h-4" />
            Tài Khoản, Level & Lưu Trữ
          </button>

          {isFull && (
          <button
            onClick={() => setActiveTab('config')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'config'
                ? 'bg-white border-slate-200 text-indigo-600 shadow-sm -mb-px'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
            }`}
          >
            <Sliders className="w-4 h-4" />
            Giới Hạn & Bảng Giá
          </button>
          )}

          {isFull && (
          <button
            onClick={() => setActiveTab('systemShopKeys')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'systemShopKeys'
                ? 'bg-white border-slate-200 text-purple-600 shadow-sm -mb-px'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Kho Key Hệ Thống (Pool)
          </button>
          )}

          <button
            onClick={() => setActiveTab('posts')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'posts'
                ? 'bg-white border-slate-200 text-teal-700 shadow-sm -mb-px'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
            }`}
          >
            <Newspaper className="w-4 h-4" />
            Trang web & Bài viết
          </button>

          {isFull && (
          <button
            onClick={() => setActiveTab('health')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'health'
                ? 'bg-white border-slate-200 text-emerald-700 shadow-sm -mb-px'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50'
            }`}
          >
            <Activity className="w-4 h-4" />
            Kiểm tra hệ thống
          </button>
          )}

          {isPrimaryAdmin && (
          <button
            onClick={() => setActiveTab('danger')}
            className={`px-5 py-3 rounded-t-2xl font-semibold text-xs transition flex items-center gap-2 border-t border-x ${
              activeTab === 'danger'
                ? 'bg-white border-slate-200 text-rose-600 -mb-px'
                : 'border-transparent text-slate-500 hover:text-rose-700 hover:bg-slate-100/50'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            Vùng nguy hiểm
          </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-white">
          {activeTab === 'danger' && isPrimaryAdmin ? (
            <FactoryResetPanel showToast={showToast} />
          ) : activeTab === 'config' && isFull ? (
            <SystemConfigManager
              settings={appSettings}
              currentUserEmail={currentUserEmail}
              showToast={showToast}
            />
          ) : activeTab === 'health' && isFull ? (
            <SystemHealthPanel showToast={showToast} getIdToken={getIdToken} />
          ) : activeTab === 'posts' ? (
            <SiteContentManager showToast={showToast} getIdToken={getIdToken} staffLevel={staffLevel} />
          ) : activeTab === 'users' || !isFull ? (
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
            />
          ) : (
            <SystemShopAiKeyManager showToast={showToast} getIdToken={getIdToken} />
          )}
        </div>

      </div>
    </div>
  );
};
