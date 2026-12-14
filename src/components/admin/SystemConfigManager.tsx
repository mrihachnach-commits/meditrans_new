import React, { useState, useEffect, useRef } from 'react';
import {
  Sliders,
  Coins,
  RotateCcw,
  Save,
  CheckCircle2,
  HardDrive,
  Layers,
  QrCode,
  Upload,
  Trash2,
  Info,
} from 'lucide-react';
import {
  AppSettingsConfig,
  BankTransferConfig,
  DEFAULT_APP_SETTINGS,
  VIETQR_BANKS,
  buildBankQrUrl,
  normalizeAppSettings,
} from '../../services/appSettings';
import { saveAppSettings } from '../../services/appSettingsSync';

interface SystemConfigManagerProps {
  settings: AppSettingsConfig;
  currentUserEmail?: string;
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

const formatVnd = (n: number): string =>
  `${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('vi-VN')}đ`;

async function compressQrImageFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh QR.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Tệp ảnh QR không hợp lệ.'));
    el.src = dataUrl;
  });

  const maxSide = 420;
  const scale = Math.min(1, maxSide / Math.max(img.width || maxSide, img.height || maxSide));
  const w = Math.max(1, Math.round((img.width || maxSide) * scale));
  const h = Math.max(1, Math.round((img.height || maxSide) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  let out = canvas.toDataURL('image/webp', 0.85);
  if (out.length > 85000 || !out.startsWith('data:image/webp')) {
    out = canvas.toDataURL('image/jpeg', 0.8);
  }
  if (out.length > 88000) {
    out = canvas.toDataURL('image/jpeg', 0.55);
  }
  if (out.length > 89000) {
    throw new Error('Ảnh QR quá lớn sau khi nén. Vui lòng chọn ảnh gọn hơn hoặc dùng VietQR tự động.');
  }
  return out;
}

export const SystemConfigManager: React.FC<SystemConfigManagerProps> = ({
  settings,
  currentUserEmail,
  showToast,
}) => {
  const [draft, setDraft] = useState<AppSettingsConfig>(() => normalizeAppSettings(settings));
  const [isSaving, setIsSaving] = useState(false);
  const qrInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(normalizeAppSettings(settings));
  }, [settings]);

  const setLimit = (key: keyof AppSettingsConfig['level1Limits'], raw: string) => {
    const val = Math.max(0, Math.floor(Number(raw) || 0));
    setDraft((prev) => ({
      ...prev,
      level1Limits: {
        ...prev.level1Limits,
        [key]: val,
      },
    }));
  };

  const setPrice = (
    tier: keyof AppSettingsConfig['pricing'],
    period: 'm1' | 'm3' | 'y1',
    raw: string
  ) => {
    const val = Math.max(0, Math.round(Number(raw) || 0));
    setDraft((prev) => ({
      ...prev,
      pricing: {
        ...prev.pricing,
        [tier]: {
          ...prev.pricing[tier],
          [period]: val,
        },
      },
    }));
  };

  const setBankField = (key: keyof BankTransferConfig, value: string) => {
    setDraft((prev) => ({
      ...prev,
      bankTransfer: {
        ...prev.bankTransfer,
        [key]: value,
      },
    }));
  };

  const handleBankPresetChange = (bankId: string) => {
    const found = VIETQR_BANKS.find((b) => b.id === bankId);
    setDraft((prev) => ({
      ...prev,
      bankTransfer: {
        ...prev.bankTransfer,
        bankId,
        bankName: found ? found.name : prev.bankTransfer.bankName,
      },
    }));
  };

  const handleQrFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressQrImageFile(file);
      setBankField('qrImageUrl', compressed);
      showToast('Đã nạp ảnh mã QR. Bấm "Lưu cài đặt hệ thống" để áp dụng.', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Không thể tải ảnh QR.', 'error');
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const saved = await saveAppSettings(draft, currentUserEmail);
      setDraft(saved);
      showToast('Đã lưu giới hạn Level 1, bảng giá và thông tin chuyển khoản QR.', 'success');
    } catch (e: any) {
      showToast(e?.message || 'Không thể lưu cài đặt hệ thống.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setDraft(normalizeAppSettings(DEFAULT_APP_SETTINGS));
    showToast('Đã điền giá trị mặc định. Bấm "Lưu cài đặt" để áp dụng.', 'info');
  };

  const pricingRows: Array<{
    key: 'level2' | 'level3' | 'level4' | 'storage';
    title: string;
    subtitle: string;
    badge: string;
    badgeCls: string;
  }> = [
    {
      key: 'level2',
      title: 'Level 2 · Gói Cơ bản (1 Key)',
      subtitle: '1 Key Gemini Free · Không giới hạn lượt từ MedTran',
      badge: 'L2',
      badgeCls: 'bg-purple-100 text-purple-700',
    },
    {
      key: 'level3',
      title: 'Level 3 · Gói Nâng cao (Nhiều Key Gemini)',
      subtitle: 'Nhiều Key Gemini Free · Tự đảo key · Gấp đôi mức cơ bản',
      badge: 'L3',
      badgeCls: 'bg-sky-100 text-sky-700',
    },
    {
      key: 'level4',
      title: 'Level 4 · Gói Chuyên gia',
      subtitle: 'Đa hệ thống AI · Proxy Engine · Bản dịch giữ định dạng không dấu bản quyền',
      badge: 'L4',
      badgeCls: 'bg-orange-100 text-orange-700',
    },
    {
      key: 'storage',
      title: 'Lưu trữ bản dịch online (Gói riêng)',
      subtitle: 'Thu phí riêng cho Level 1–4 · Lưu không giới hạn trên đám mây',
      badge: 'LT',
      badgeCls: 'bg-emerald-100 text-emerald-700',
    },
  ];

  const previewQrUrl = buildBankQrUrl(draft.bankTransfer, {
    amount: draft.pricing.level2.m1,
  });

  return (
    <div className="space-y-6">
      {/* Bank Transfer & QR Section (Top) */}
      <section className="bg-slate-50/80 border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-100 text-emerald-700 rounded-xl">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Chuyển khoản & Mã QR (Trang Nâng cấp)
              </h3>
              <p className="text-xs text-slate-500">
                Hiển thị đầu tiên trong trang Nâng cấp và hộp thoại Nâng cấp; tự tạo VietQR hoặc dùng ảnh QR riêng.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-lg self-start sm:self-auto">
            {draft.bankTransfer.qrImageUrl ? 'Đang dùng ảnh QR tuỳ chỉnh' : 'VietQR tự động theo STK'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">
                Ngân hàng (VietQR)
              </label>
              <select
                value={
                  VIETQR_BANKS.some((b) => b.id === draft.bankTransfer.bankId)
                    ? draft.bankTransfer.bankId
                    : 'CUSTOM'
                }
                onChange={(e) => {
                  if (e.target.value !== 'CUSTOM') handleBankPresetChange(e.target.value);
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {VIETQR_BANKS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id} — {b.name}
                  </option>
                ))}
                {!VIETQR_BANKS.some((b) => b.id === draft.bankTransfer.bankId) && (
                  <option value="CUSTOM">Khác ({draft.bankTransfer.bankId})</option>
                )}
              </select>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={draft.bankTransfer.bankId}
                  onChange={(e) => setBankField('bankId', e.target.value.toUpperCase())}
                  placeholder="Mã (MB, VCB...)"
                  maxLength={32}
                  className="w-24 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <input
                  type="text"
                  value={draft.bankTransfer.bankName}
                  onChange={(e) => setBankField('bankName', e.target.value)}
                  placeholder="Tên hiển thị ngân hàng"
                  maxLength={80}
                  className="flex-1 min-w-0 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">
                Số tài khoản nhận
              </label>
              <input
                type="text"
                value={draft.bankTransfer.accountNumber}
                onChange={(e) => setBankField('accountNumber', e.target.value)}
                placeholder="VD: 0912345678"
                maxLength={40}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <p className="text-[10px] text-slate-400">Để trống nếu chưa nhận chuyển khoản trực tiếp.</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">
                Tên chủ tài khoản
              </label>
              <input
                type="text"
                value={draft.bankTransfer.accountName}
                onChange={(e) => setBankField('accountName', e.target.value)}
                placeholder="VD: NGUYEN VAN A"
                maxLength={80}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-900 uppercase outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-600 block">
                Mẫu nội dung chuyển khoản
              </label>
              <input
                type="text"
                value={draft.bankTransfer.transferNote}
                onChange={(e) => setBankField('transferNote', e.target.value)}
                placeholder="MEDTRAN [Email tài khoản]"
                maxLength={120}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="sm:col-span-2 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-600">
                  Ảnh QR tuỳ chỉnh (tuỳ chọn — bỏ trống để tự sinh VietQR)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={qrInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleQrFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => qrInputRef.current?.click()}
                    className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition"
                  >
                    <Upload className="w-3 h-3" />
                    Tải ảnh QR
                  </button>
                  {draft.bankTransfer.qrImageUrl && (
                    <button
                      type="button"
                      onClick={() => setBankField('qrImageUrl', '')}
                      className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition"
                    >
                      <Trash2 className="w-3 h-3" />
                      Xoá ảnh riêng
                    </button>
                  )}
                </div>
              </div>
              <input
                type="text"
                value={
                  draft.bankTransfer.qrImageUrl.startsWith('data:image/')
                    ? '(Đã tải ảnh QR trực tiếp — bấm "Xoá ảnh riêng" nếu muốn đổi sang URL hoặc VietQR)'
                    : draft.bankTransfer.qrImageUrl
                }
                readOnly={draft.bankTransfer.qrImageUrl.startsWith('data:image/')}
                onChange={(e) => setBankField('qrImageUrl', e.target.value)}
                placeholder="https://... (hoặc bấm Tải ảnh QR ở trên)"
                className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Live QR Preview */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-center text-center space-y-2 min-h-[240px]">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Xem trước mã QR
            </span>
            {previewQrUrl ? (
              <>
                <img
                  src={previewQrUrl}
                  alt="Xem trước mã QR chuyển khoản"
                  className="w-44 h-44 object-contain rounded-xl border border-slate-100 bg-white p-1"
                />
                <p className="text-[11px] text-slate-500">
                  {draft.bankTransfer.bankName} · {draft.bankTransfer.accountNumber || 'QR riêng'}
                </p>
              </>
            ) : (
              <div className="py-8 px-3 text-xs text-slate-400 space-y-1">
                <QrCode className="w-10 h-10 mx-auto text-slate-300" />
                <p>Nhập Số tài khoản hoặc tải ảnh QR để xem trước.</p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Level 1 Limits Section */}
      <section className="bg-slate-50/80 border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-100 text-indigo-600 rounded-xl">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Giới hạn tài khoản miễn phí (Level 1)
              </h3>
              <p className="text-xs text-slate-500">
                Áp dụng cho thành viên Level 1; bộ đếm ngày tự động đặt lại lúc 00:00 (GMT+7).
              </p>
            </div>
          </div>
          <span className="text-[11px] font-medium text-slate-500 bg-white border border-slate-200 px-3 py-1 rounded-lg self-start sm:self-auto">
            Có hiệu lực ngay sau khi lưu
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 block">
              Dịch thường / ngày (trang)
            </label>
            <input
              type="number"
              min={1}
              max={100000}
              value={draft.level1Limits.dailyNormalPages}
              onChange={(e) => setLimit('dailyNormalPages', e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[10px] text-slate-400">Mặc định: 100 trang/ngày</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 block">
              Giữ định dạng & Nâng cao / ngày
            </label>
            <input
              type="number"
              min={1}
              max={100000}
              value={draft.level1Limits.dailyLayoutPages}
              onChange={(e) => setLimit('dailyLayoutPages', e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[10px] text-slate-400">Mặc định: 20 trang/ngày</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 block">
              Tóm tắt / ngày (trang)
            </label>
            <input
              type="number"
              min={1}
              max={100000}
              value={draft.level1Limits.dailySummaryPages}
              onChange={(e) => setLimit('dailySummaryPages', e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[10px] text-slate-400">Mặc định: 20 trang/ngày</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 block">
              Số luồng xử lý Level 1
            </label>
            <input
              type="number"
              min={1}
              max={32}
              value={draft.level1Limits.maxThreads}
              onChange={(e) => setLimit('maxThreads', e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[10px] text-slate-400">Mặc định: 3 luồng</p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <label className="text-[11px] font-semibold text-slate-600 block">
              Lưu online dùng thử (trang)
            </label>
            <input
              type="number"
              min={0}
              max={1000}
              value={draft.level1Limits.cloudSavePages}
              onChange={(e) => setLimit('cloudSavePages', e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[10px] text-slate-400">Khi chưa bật gói Lưu trữ (5)</p>
          </div>
        </div>
      </section>

      {/* Upgrade & Storage Pricing Section */}
      <section className="bg-slate-50/80 border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-amber-100 text-amber-700 rounded-xl">
            <Coins className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Bảng giá Level 2, 3, 4 & gói Lưu trữ bản dịch (VNĐ)
            </h3>
            <p className="text-xs text-slate-500">
              Hiển thị trực tiếp trên hộp thoại nâng cấp và trang giới thiệu bảng giá.
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Gói dịch vụ</th>
                  <th className="px-4 py-3">Gói 1 tháng (VNĐ)</th>
                  <th className="px-4 py-3">Gói 3 tháng (VNĐ)</th>
                  <th className="px-4 py-3">Gói 1 năm (VNĐ)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pricingRows.map((row) => {
                  const tier = draft.pricing[row.key];
                  return (
                    <tr key={row.key} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3.5">
                        <div className="flex items-start gap-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 mt-0.5 ${row.badgeCls}`}
                          >
                            {row.badge}
                          </span>
                          <div>
                            <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                              {row.key === 'storage' ? (
                                <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Layers className="w-3.5 h-3.5 text-slate-400" />
                              )}
                              {row.title}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">{row.subtitle}</p>
                          </div>
                        </div>
                      </td>

                      {(['m1', 'm3', 'y1'] as const).map((period) => (
                        <td key={period} className="px-4 py-3.5">
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={tier[period]}
                            onChange={(e) => setPrice(row.key, period, e.target.value)}
                            className="w-36 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-900 tabular-nums outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <p className="text-[10px] font-medium text-indigo-600 mt-1 tabular-nums">
                            {formatVnd(tier[period])}
                          </p>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700 bg-orange-50/60 border border-orange-200 rounded-xl px-3.5 py-3">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
            <span>
              Gợi ý giá Level 4 ≈ 2 × Level 3:{' '}
              <span className="tabular-nums font-semibold text-slate-900">
                {formatVnd(draft.pricing.level3.m1 * 2)} · {formatVnd(draft.pricing.level3.m3 * 2)} · {formatVnd(draft.pricing.level3.y1 * 2)}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => (['m1', 'm3', 'y1'] as const).forEach((p) => setPrice('level4', p, String(draft.pricing.level3[p] * 2)))}
            className="h-8 px-3 rounded-lg bg-white border border-orange-200 text-orange-700 font-semibold hover:bg-orange-50 transition-colors"
          >
            Điền theo gợi ý
          </button>
        </div>
      </section>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={handleResetDefaults}
          className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition flex items-center gap-2"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Khôi phục mặc định
        </button>

        <div className="flex items-center gap-3">
          {draft.updatedAt && (
            <span className="text-[11px] text-slate-400 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Cập nhật: {new Date(draft.updatedAt).toLocaleString('vi-VN')}
            </span>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold transition flex items-center gap-2 shadow-sm disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {isSaving ? 'Đang lưu...' : 'Lưu cài đặt hệ thống'}
          </button>
        </div>
      </div>
    </div>
  );
};
