import React, { useState } from 'react';
import {
  X,
  Check,
  AlertTriangle,
  HardDrive,
  Key,
  Sparkles,
  Building2,
  ExternalLink,
  ShieldCheck,
  QrCode,
  Copy,
} from 'lucide-react';
import { UserProfile, getEffectiveUserLevel, hasCloudStorageAccess, formatLevelExpiration } from '../types';
import { levelName } from '../services/levels';
import { buildBankQrUrl } from '../services/appSettings';
import { useAppSettings } from '../services/appSettingsSync';

interface UpgradeModalProps {
  userProfile: UserProfile | null;
  isPrimaryAdmin: boolean;
  onClose: () => void;
}

const formatVnd = (n: number): string =>
  `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN')}đ`;

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  userProfile,
  isPrimaryAdmin,
  onClose,
}) => {
  const settings = useAppSettings();
  const [period, setPeriod] = useState<'m1' | 'm3' | 'y1'>('m1');
  const [qrPkg, setQrPkg] = useState<'level2' | 'level3' | 'storage'>('level2');
  const [copiedField, setCopiedField] = useState<'stk' | 'memo' | null>(null);

  const effLevel = getEffectiveUserLevel(userProfile, isPrimaryAdmin);
  const storageActive = hasCloudStorageAccess(userProfile, effLevel);
  const levelExp = formatLevelExpiration(userProfile?.levelExpiresAt);
  const storageExp = formatLevelExpiration(userProfile?.cloudStorageExpiresAt);

  const periodLabel = period === 'm1' ? '1 tháng' : period === 'm3' ? '3 tháng' : '1 năm';
  const selectedAmount = settings.pricing[qrPkg][period];
  const emailTag = userProfile?.email || '[email]';
  const pkgShort = qrPkg === 'level2' ? 'L2' : qrPkg === 'level3' ? 'L3' : 'LUUTRU';
  const periodShort = period === 'm1' ? '1T' : period === 'm3' ? '3T' : '1N';
  const rawNote = settings.bankTransfer.transferNote || 'MEDTRAN [Email tài khoản]';
  const computedMemo = /\[.*?\]/.test(rawNote)
    ? `${rawNote.replace(/\[.*?\]/, emailTag)} ${pkgShort} ${periodShort}`
    : `${rawNote} ${pkgShort} ${periodShort}`;
  const qrUrl = buildBankQrUrl(settings.bankTransfer, {
    amount: selectedAmount,
    addInfo: computedMemo,
  });

  const handleCopy = async (text: string, field: 'stk' | 'memo') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1600);
    } catch { /* ignore */ }
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Nâng cấp tài khoản & Lưu trữ bản dịch online
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Miễn phí (Level 1): {settings.level1Limits.dailyNormalPages} trang dịch thường ·{' '}
              {settings.level1Limits.dailyLayoutPages} trang giữ định dạng ·{' '}
              {settings.level1Limits.dailySummaryPages} trang tóm tắt/ngày ({settings.level1Limits.maxThreads}{' '}
              luồng, đặt lại lúc 0h).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* 1. Bank Transfer + QR (First Section) */}
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 sm:p-5 grid grid-cols-1 md:grid-cols-[1fr_196px] gap-4 items-center">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-indigo-600" />
                  Chuyển khoản nâng cấp (Mã QR)
                </h3>
                <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5">
                  {(
                    [
                      { id: 'level2', label: 'Level 2' },
                      { id: 'level3', label: 'Level 3' },
                      { id: 'storage', label: 'Lưu trữ' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setQrPkg(item.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition ${
                        qrPkg === item.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {settings.bankTransfer.accountNumber || qrUrl ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-white border border-slate-200 rounded-xl p-3">
                  <div>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                      Ngân hàng
                    </span>
                    <span className="font-semibold text-slate-900">
                      {settings.bankTransfer.bankName}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                      Số tiền ({periodLabel})
                    </span>
                    <span className="font-bold text-indigo-700 tabular-nums">
                      {formatVnd(selectedAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                        Số tài khoản
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {settings.bankTransfer.accountNumber || '—'}
                      </span>
                    </div>
                    {settings.bankTransfer.accountNumber && (
                      <button
                        type="button"
                        onClick={() => handleCopy(settings.bankTransfer.accountNumber, 'stk')}
                        className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedField === 'stk' ? 'Đã chép' : 'Chép'}
                      </button>
                    )}
                  </div>
                  <div>
                    <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                      Chủ tài khoản
                    </span>
                    <span className="font-semibold text-slate-900">
                      {settings.bankTransfer.accountName || '—'}
                    </span>
                  </div>
                  <div className="sm:col-span-2 flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                    <div className="min-w-0">
                      <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                        Nội dung chuyển khoản
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-slate-900 break-all">
                        {computedMemo}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(computedMemo, 'memo')}
                      className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedField === 'memo' ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-600">
                  Quản trị viên chưa cập nhật số tài khoản / mã QR. Vui lòng{' '}
                  <a href="/lien-he/" className="text-indigo-600 font-semibold underline">
                    gửi yêu cầu qua trang Liên hệ
                  </a>{' '}
                  để được hỗ trợ kích hoạt.
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                Sau khi chuyển khoản, gửi thông báo qua{' '}
                <a href="/lien-he/" className="text-indigo-600 font-semibold hover:underline">
                  Liên hệ
                </a>{' '}
                (kèm email tài khoản) để mở quyền nhanh.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center text-center min-h-[172px]">
              {qrUrl ? (
                <>
                  <img
                    src={qrUrl}
                    alt="Mã QR chuyển khoản nâng cấp"
                    className="w-40 h-40 object-contain"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 tabular-nums">
                    Quét QR · {formatVnd(selectedAmount)}
                  </span>
                </>
              ) : (
                <div className="text-[11px] text-slate-400 space-y-1">
                  <QrCode className="w-8 h-8 mx-auto text-slate-300" />
                  <p>Chưa có mã QR</p>
                </div>
              )}
            </div>
          </div>

          {/* Current Account Status + Duration Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                <span>
                  Cấp hiện tại: Level {effLevel} · {levelName(effLevel)}
                </span>
                {effLevel > 1 && effLevel < 5 && (
                  <span className="text-slate-500 font-normal">({levelExp.text})</span>
                )}
              </div>
              <span className="text-slate-300">|</span>
              <div className="flex items-center gap-1.5 font-semibold">
                <HardDrive
                  className={`w-4 h-4 ${storageActive ? 'text-emerald-600' : 'text-slate-400'}`}
                />
                <span className={storageActive ? 'text-emerald-700' : 'text-slate-600'}>
                  Lưu trữ bản dịch:{' '}
                  {effLevel >= 5
                    ? 'Có sẵn (Quản trị)'
                    : storageActive
                      ? `Đang bật (${storageExp.text})`
                      : `Dùng thử ${settings.level1Limits.cloudSavePages} trang`}
                </span>
              </div>
            </div>

            <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 self-start sm:self-auto shrink-0">
              {(
                [
                  { id: 'm1', label: '1 tháng' },
                  { id: 'm3', label: '3 tháng' },
                  { id: 'y1', label: '1 năm' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriod(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                    period === opt.id
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Levels 2, 3, 4 Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Level 2 */}
            <div className="rounded-2xl border border-purple-200 bg-purple-50/40 p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-purple-100 text-purple-700">
                    Level 2
                  </span>
                  {effLevel === 2 && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                      Đang dùng
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Key className="w-5 h-5 text-slate-700 shrink-0" />
                  <h3 className="font-bold text-slate-900 text-sm">Gói Cơ bản (1 Key)</h3>
                </div>
                <div className="flex items-baseline gap-1.5 pt-1">
                  <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                    {formatVnd(settings.pricing.level2[period])}
                  </span>
                  <span className="text-xs text-slate-500">/ {periodLabel}</span>
                </div>
                <ul className="space-y-2 pt-2 border-t border-slate-200/70">
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>Không giới hạn lượt dịch & tóm tắt mỗi ngày từ MedTran</span>
                  </li>
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>1 Key Google Gemini miễn phí (3 luồng, giống Level 1)</span>
                  </li>
                </ul>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2 text-[11px] text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>Sản lượng thực tế phụ thuộc hạn mức token free do Google cấp cho key.</span>
              </div>
            </div>

            {/* Level 3 */}
            <div className="rounded-2xl border border-sky-200 bg-sky-50/40 p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-sky-100 text-sky-700">
                    Level 3
                  </span>
                  {effLevel === 3 && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                      Đang dùng
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-slate-700 shrink-0" />
                  <h3 className="font-bold text-slate-900 text-sm">Gói Nâng cao (Nhiều Key)</h3>
                </div>
                <div className="flex items-baseline gap-1.5 pt-1">
                  <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                    {formatVnd(settings.pricing.level3[period])}
                  </span>
                  <span className="text-xs text-slate-500">/ {periodLabel}</span>
                </div>
                <ul className="space-y-2 pt-2 border-t border-slate-200/70">
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>Không giới hạn lượt dịch & thêm nhiều Key Gemini hàng loạt</span>
                  </li>
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>Tự động đảo key khi hết lượt, tới 6 luồng song song</span>
                  </li>
                </ul>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2 text-[11px] text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>Chỉ dùng Key Google Gemini Free; phụ thuộc tổng token free Google cấp.</span>
              </div>
            </div>

            {/* Level 4 — Contact only, NO price */}
            <div className="rounded-2xl border border-orange-300 bg-orange-50/50 p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-orange-100 text-orange-700">
                    Level 4
                  </span>
                  {effLevel === 4 && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md">
                      Đang dùng
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-slate-700 shrink-0" />
                  <h3 className="font-bold text-slate-900 text-sm">Gói Doanh nghiệp</h3>
                </div>
                <div className="pt-1">
                  <span className="inline-block text-base font-bold text-orange-800">
                    Trao đổi trực tiếp theo nhu cầu
                  </span>
                </div>
                <ul className="space-y-2 pt-2 border-t border-slate-200/70">
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>Đa hệ thống AI (OpenRouter, Coarena, OpenAI, DeepSeek, Groq…)</span>
                  </li>
                  <li className="flex items-start gap-2 text-xs text-slate-700">
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>Proxy Engine, Kho Key Hệ Thống & tối đa 64 luồng song song</span>
                  </li>
                </ul>
              </div>
              <a
                href="/lien-he/"
                className="w-full py-2.5 px-4 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-semibold text-center transition"
              >
                Liên hệ ngay
              </a>
            </div>
          </div>

          {/* Separate Cloud Storage Add-on Card */}
          <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-800">
                  Gói thu phí riêng
                </span>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-emerald-600" />
                  Lưu trữ bản dịch online (áp dụng kèm Level 1–4)
                </h3>
              </div>
              <p className="text-xs text-slate-700">
                Đồng bộ toàn bộ bản dịch, trang giữ định dạng & tóm tắt lên tài khoản để mở lại trên mọi thiết bị.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 shrink-0">
              {(
                [
                  { key: 'm1', label: '1 tháng', price: settings.pricing.storage.m1 },
                  { key: 'm3', label: '3 tháng', price: settings.pricing.storage.m3 },
                  { key: 'y1', label: '1 năm', price: settings.pricing.storage.y1 },
                ] as const
              ).map((pkg) => (
                <div
                  key={pkg.key}
                  className={`rounded-xl border px-3 py-2 text-center bg-white ${
                    period === pkg.key ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-slate-200'
                  }`}
                >
                  <span className="text-[10px] font-semibold text-slate-500 block">{pkg.label}</span>
                  <span className="text-sm font-bold text-emerald-700 tabular-nums mt-0.5 block">
                    {formatVnd(pkg.price)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Compact Footer CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 text-white rounded-xl px-5 py-3.5">
            <p className="text-xs text-slate-200">
              Tài khoản của bạn: <strong className="text-white">{userProfile?.email || 'đang đăng nhập'}</strong>
            </p>
            <div className="flex items-center gap-2">
              <a
                href="/nang-cap/"
                className="px-3.5 py-2 bg-white text-slate-900 rounded-xl text-xs font-semibold hover:bg-slate-100 transition inline-flex items-center gap-1.5"
              >
                Trang Nâng cấp
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href="/lien-he/"
                className="px-3.5 py-2 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-semibold transition"
              >
                Liên hệ kích hoạt
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
