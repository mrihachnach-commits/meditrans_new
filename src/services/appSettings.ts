export interface Level1LimitsConfig {
  dailyNormalPages: number;
  dailyLayoutPages: number;
  dailySummaryPages: number;
  maxThreads: number;
  cloudSavePages: number;
}

export interface TierPricingConfig {
  m1: number;
  m3: number;
  y1: number;
}

export interface AppPricingConfig {
  level2: TierPricingConfig;
  level3: TierPricingConfig;
  level4: TierPricingConfig;
  storage: TierPricingConfig;
}

export interface BankTransferConfig {
  bankId: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  transferNote: string;
  qrImageUrl: string;
}

export interface AppSettingsConfig {
  level1Limits: Level1LimitsConfig;
  pricing: AppPricingConfig;
  bankTransfer: BankTransferConfig;
  updatedAt?: string;
  updatedBy?: string;
}

export const VIETQR_BANKS: Array<{ id: string; name: string }> = [
  { id: 'MB', name: 'MB Bank (Ngân hàng Quân đội)' },
  { id: 'VCB', name: 'Vietcombank' },
  { id: 'TCB', name: 'Techcombank' },
  { id: 'ACB', name: 'ACB (Á Châu)' },
  { id: 'BIDV', name: 'BIDV' },
  { id: 'CTG', name: 'VietinBank' },
  { id: 'VPB', name: 'VPBank' },
  { id: 'TPB', name: 'TPBank' },
  { id: 'STB', name: 'Sacombank' },
  { id: 'VIB', name: 'VIB' },
  { id: 'MSB', name: 'MSB' },
  { id: 'SHB', name: 'SHB' },
  { id: 'OCB', name: 'OCB' },
  { id: 'HDB', name: 'HDBank' },
  { id: 'LPB', name: 'LPBank' },
  { id: 'CAKE', name: 'CAKE by VPBank' },
];

export const DEFAULT_APP_SETTINGS: AppSettingsConfig = {
  level1Limits: {
    dailyNormalPages: 100,
    dailyLayoutPages: 20,
    dailySummaryPages: 20,
    maxThreads: 3,
    cloudSavePages: 5,
  },
  pricing: {
    level2: { m1: 29000, m3: 79000, y1: 269000 },
    level3: { m1: 59000, m3: 159000, y1: 529000 },
    level4: { m1: 118000, m3: 318000, y1: 1058000 }, // mặc định ≈ 2 × Level 3 (Quản trị chỉnh được)
    storage: { m1: 49000, m3: 129000, y1: 449000 },
  },
  bankTransfer: {
    bankId: 'MB',
    bankName: 'MB Bank (Ngân hàng Quân đội)',
    accountNumber: '',
    accountName: '',
    transferNote: 'MEDTRAN [Email tài khoản]',
    qrImageUrl: '',
  },
};

export const APP_SETTINGS_STORAGE_KEY = 'medtran_app_settings_v1';
export const APP_SETTINGS_UPDATED_EVENT = 'meditran:app-settings-updated';

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

const clampVnd = (v: unknown, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 100_000_000 ? n : fallback;
};

const cleanStr = (v: unknown, max: number, fallback = ''): string => {
  if (typeof v !== 'string') return fallback;
  return v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);
};

const cleanQrUrl = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  const s = v.trim().slice(0, 90000);
  if (!s) return '';
  if (/^https:\/\/.+/i.test(s) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    return s;
  }
  return '';
};

export function buildBankQrUrl(
  bank: BankTransferConfig,
  opts?: { amount?: number; addInfo?: string }
): string {
  const custom = cleanQrUrl(bank?.qrImageUrl);
  if (custom) return custom;
  const bankId = cleanStr(bank?.bankId, 32).replace(/[^A-Za-z0-9_-]/g, '');
  const accountNo = cleanStr(bank?.accountNumber, 40).replace(/\s+/g, '');
  if (!bankId || !accountNo) return '';
  const params = new URLSearchParams();
  if (opts?.amount && opts.amount > 0) {
    params.set('amount', String(Math.round(opts.amount)));
  }
  const memo = cleanStr(opts?.addInfo || bank?.transferNote, 120);
  if (memo) params.set('addInfo', memo);
  const accName = cleanStr(bank?.accountName, 80);
  if (accName) params.set('accountName', accName);
  const qs = params.toString();
  return `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.png${qs ? `?${qs}` : ''}`;
}

export function normalizeAppSettings(raw: any): AppSettingsConfig {
  const l1 = raw?.level1Limits || {};
  const pr = raw?.pricing || {};
  const bt = raw?.bankTransfer || {};
  const dL1 = DEFAULT_APP_SETTINGS.level1Limits;
  const dPr = DEFAULT_APP_SETTINGS.pricing;
  const dBt = DEFAULT_APP_SETTINGS.bankTransfer;

  const normTier = (src: any, def: TierPricingConfig): TierPricingConfig => ({
    m1: clampVnd(src?.m1, def.m1),
    m3: clampVnd(src?.m3, def.m3),
    y1: clampVnd(src?.y1, def.y1),
  });

  const bankId = cleanStr(bt.bankId, 32, dBt.bankId).replace(/[^A-Za-z0-9_-]/g, '') || dBt.bankId;
  const preset = VIETQR_BANKS.find((b) => b.id.toUpperCase() === bankId.toUpperCase());

  return {
    level1Limits: {
      dailyNormalPages: clampInt(l1.dailyNormalPages, 1, 100000, dL1.dailyNormalPages),
      dailyLayoutPages: clampInt(l1.dailyLayoutPages, 1, 100000, dL1.dailyLayoutPages),
      dailySummaryPages: clampInt(l1.dailySummaryPages, 1, 100000, dL1.dailySummaryPages),
      maxThreads: clampInt(l1.maxThreads, 1, 32, dL1.maxThreads),
      cloudSavePages: clampInt(l1.cloudSavePages, 0, 1000, dL1.cloudSavePages),
    },
    pricing: {
      level2: normTier(pr.level2, dPr.level2),
      level3: normTier(pr.level3, dPr.level3),
      level4: normTier(pr.level4, dPr.level4), // v11.20: Quản trị tự đặt; mặc định ≈ 2 × Level 3
      storage: normTier(pr.storage, dPr.storage),
    },
    bankTransfer: {
      bankId,
      bankName: cleanStr(bt.bankName, 80, preset?.name || dBt.bankName) || preset?.name || bankId,
      accountNumber: cleanStr(bt.accountNumber, 40, dBt.accountNumber),
      accountName: cleanStr(bt.accountName, 80, dBt.accountName),
      transferNote: cleanStr(bt.transferNote, 120, dBt.transferNote) || dBt.transferNote,
      qrImageUrl: cleanQrUrl(bt.qrImageUrl),
    },
    ...(typeof raw?.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw?.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : {}),
  };
}

let memorySettings: AppSettingsConfig | null = null;

export function getAppSettings(): AppSettingsConfig {
  if (memorySettings) return memorySettings;
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem(APP_SETTINGS_STORAGE_KEY);
      if (cached) {
        memorySettings = normalizeAppSettings(JSON.parse(cached));
        return memorySettings;
      }
    } catch { /* ignore */ }
  }
  return DEFAULT_APP_SETTINGS;
}

export function setAppSettingsCache(next: any): AppSettingsConfig {
  const normalized = normalizeAppSettings(next);
  memorySettings = normalized;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent(APP_SETTINGS_UPDATED_EVENT, { detail: normalized }));
  }
  return normalized;
}
