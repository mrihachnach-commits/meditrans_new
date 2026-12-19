export interface Level1LimitsConfig {
  dailyNormalPages: number;
  dailyLayoutPages: number;
  dailySummaryPages: number;
  maxThreads: number;
  cloudSavePages: number;
}

export interface TierPricingConfig {
  /** v16: kỳ 1 tháng là gói dùng thử, mỗi tài khoản mua một lần đầu; từ lần sau chỉ bán từ 3 tháng */
  m1: number;
  m3: number;
  /** v16: kỳ 6 tháng */
  m6: number;
  /** 12 tháng */
  y1: number;
}

/** v16: kỳ hạn bán gói. m1 = dùng thử (một lần đầu cho mỗi tài khoản) */
export type PricingPeriod = 'm1' | 'm3' | 'm6' | 'y1';
export const PRICING_PERIODS: PricingPeriod[] = ['m1', 'm3', 'm6', 'y1'];
export const PERIOD_LABELS: Record<PricingPeriod, string> = { m1: '1 tháng', m3: '3 tháng', m6: '6 tháng', y1: '12 tháng' };
/** v16: phiên bản bảng giá mặc định. Cấu hình lưu từ trước v16 (chưa có version) dùng bảng giá mặc định mới */
export const PRICING_VERSION = 16;

export interface AppPricingConfig {
  level2: TierPricingConfig;
  level3: TierPricingConfig;
  level4: TierPricingConfig;
  storage: TierPricingConfig;
  /** v13: gói Hỗ trợ lấy key, mua một lần — chỉ dùng m1 (m3, m6, y1 luôn bằng m1); không áp khuyến mãi */
  keysupport: TierPricingConfig;
  /** v16: phiên bản bảng giá (PRICING_VERSION) */
  version?: number;
}

export interface BankTransferConfig {
  bankId: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  transferNote: string;
  qrImageUrl: string;
}

/** v11.21: giai đoạn ra mắt — chạy thử (demo) và khuyến mãi; Quản trị bật/tắt trong mục "Thông báo & khuyến mại" */
export interface DemoModeConfig {
  enabled: boolean;
  /** ngày kết thúc dạng YYYY-MM-DD (hết ngày theo giờ Việt Nam); trống = đến khi tắt */
  endsAt: string;
  /** email nhận yêu cầu nâng cấp trong thời gian chạy thử (chưa nhận chuyển khoản) */
  contactEmail: string;
  /** ưu đãi cho mỗi tài khoản đăng nhập trong thời gian chạy thử: Level giftLevel trong giftDays ngày (nhận một lần) */
  giftLevel: number;
  giftDays: number;
}

export interface PromoConfig {
  enabled: boolean;
  /** phần trăm giảm cho mọi gói (Level 2–4, Lưu trữ) */
  percent: number;
  endsAt: string;
  /** tên chương trình hiển thị, ví dụ "Ưu đãi ra mắt" */
  label: string;
}

export interface LaunchConfig {
  demo: DemoModeConfig;
  promo: PromoConfig;
}

export type AnnouncementKind = 'info' | 'promo' | 'warning' | 'success';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  kind: AnnouncementKind;
  /** đang hiển thị trong ứng dụng */
  active: boolean;
  /** ghim lên đầu danh sách */
  pinned: boolean;
  /** tự bật cửa sổ thông báo khi người dùng chưa đọc */
  popup: boolean;
  /** YYYY-MM-DD, trống = không hết hạn */
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/** v12.22: dịch thử miễn phí bằng key Gemini của hệ thống (tài khoản chưa có key) */
export interface TrialConfig {
  enabled: boolean;
  /** số trang dịch thử mỗi tài khoản (tính một lần) */
  pages: number;
}

export interface AppSettingsConfig {
  level1Limits: Level1LimitsConfig;
  trial: TrialConfig;
  pricing: AppPricingConfig;
  bankTransfer: BankTransferConfig;
  launch: LaunchConfig;
  announcements: Announcement[];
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
  trial: { enabled: true, pages: 5 },
  pricing: {
    // v16: giá niêm yết mới; khi chạy khuyến mãi 20% giá bán về 29k/79k/149k/249k (Level 2)… (Quản trị chỉnh được)
    level2: { m1: 36000, m3: 99000, m6: 186000, y1: 311000 },
    level3: { m1: 74000, m3: 199000, m6: 374000, y1: 624000 },
    level4: { m1: 161000, m3: 436000, m6: 811000, y1: 1374000 },
    storage: { m1: 31000, m3: 86000, m6: 161000, y1: 274000 },
    keysupport: { m1: 5000, m3: 5000, m6: 5000, y1: 5000 },
    version: PRICING_VERSION,
  },
  bankTransfer: {
    bankId: 'MB',
    bankName: 'MB Bank (Ngân hàng Quân đội)',
    accountNumber: '',
    accountName: '',
    transferNote: 'MEDTRAN [Email tài khoản]',
    qrImageUrl: '',
  },
  launch: {
    demo: { enabled: false, endsAt: '', contactEmail: '', giftLevel: 2, giftDays: 7 },
    promo: { enabled: false, percent: 20, endsAt: '', label: 'Ưu đãi ra mắt' },
  },
  announcements: [],
};

export const MAX_ANNOUNCEMENTS = 20;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const cleanDate = (v: unknown): string => (typeof v === 'string' && DATE_RE.test(v.trim()) ? v.trim() : '');
const cleanBody = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max) : '';

/** hết ngày YYYY-MM-DD theo giờ Việt Nam (UTC+7) */
export function endOfDayVN(date: string): number {
  if (!DATE_RE.test(date)) return Number.POSITIVE_INFINITY;
  const t = Date.parse(`${date}T23:59:59.999+07:00`);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

export function formatDateVN(date: string): string {
  if (!DATE_RE.test(date)) return '';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

export function isDemoActive(cfg: AppSettingsConfig, now = Date.now()): boolean {
  const d = cfg.launch?.demo;
  return !!d?.enabled && now <= endOfDayVN(d.endsAt);
}

export function isPromoActive(cfg: AppSettingsConfig, now = Date.now()): boolean {
  const p = cfg.launch?.promo;
  return !!p?.enabled && p.percent > 0 && now <= endOfDayVN(p.endsAt);
}

/** giá sau khuyến mãi, làm tròn tới 1.000đ */
export function discounted(vnd: number, percent: number): number {
  if (!(percent > 0)) return vnd;
  return Math.max(0, Math.round((vnd * (100 - percent)) / 100 / 1000) * 1000);
}

/** bảng giá đang áp dụng (đã trừ khuyến mãi nếu đang chạy) */
export function effectivePricing(cfg: AppSettingsConfig, now = Date.now()): AppPricingConfig {
  if (!isPromoActive(cfg, now)) return cfg.pricing;
  const pct = cfg.launch.promo.percent;
  const t = (x: TierPricingConfig): TierPricingConfig => ({ m1: discounted(x.m1, pct), m3: discounted(x.m3, pct), m6: discounted(x.m6, pct), y1: discounted(x.y1, pct) });
  return { level2: t(cfg.pricing.level2), level3: t(cfg.pricing.level3), level4: t(cfg.pricing.level4), storage: t(cfg.pricing.storage), keysupport: cfg.pricing.keysupport, version: cfg.pricing.version };
}

/** thông báo đang hiển thị: bật, chưa hết hạn; ghim trước, mới trước */
export function activeAnnouncements(cfg: AppSettingsConfig, now = Date.now()): Announcement[] {
  return (cfg.announcements || [])
    .filter(a => a.active && now <= endOfDayVN(a.expiresAt))
    .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || b.createdAt.localeCompare(a.createdAt));
}

/** khoá "đã đọc" của một thông báo: đổi nội dung thì coi như thông báo mới */
export const announcementSeenKey = (a: Announcement) => `${a.id}@${a.updatedAt || a.createdAt}`;

function normalizeLaunch(raw: any): LaunchConfig {
  const d = raw?.demo || {};
  const p = raw?.promo || {};
  const def = DEFAULT_APP_SETTINGS.launch;
  const email = cleanStr(d.contactEmail, 254).toLowerCase();
  return {
    demo: {
      enabled: d.enabled === true,
      endsAt: cleanDate(d.endsAt),
      contactEmail: /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/.test(email) ? email : '',
      giftLevel: clampInt(d.giftLevel, 2, 4, def.demo.giftLevel),
      giftDays: clampInt(d.giftDays, 0, 365, def.demo.giftDays),
    },
    promo: {
      enabled: p.enabled === true,
      percent: clampInt(p.percent, 0, 90, def.promo.percent),
      endsAt: cleanDate(p.endsAt),
      label: cleanStr(p.label, 60, def.promo.label) || def.promo.label,
    },
  };
}

function normalizeAnnouncements(raw: any): Announcement[] {
  if (!Array.isArray(raw)) return [];
  const kinds: AnnouncementKind[] = ['info', 'promo', 'warning', 'success'];
  const out: Announcement[] = [];
  const seen = new Set<string>();
  for (const a of raw) {
    const id = cleanStr(a?.id, 40).replace(/[^A-Za-z0-9_-]/g, '');
    const title = cleanStr(a?.title, 120);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const createdAt = cleanStr(a?.createdAt, 40) || new Date(0).toISOString();
    out.push({
      id, title,
      body: cleanBody(a?.body, 2000),
      kind: kinds.includes(a?.kind) ? a.kind : 'info',
      active: a?.active !== false,
      pinned: a?.pinned === true,
      popup: a?.popup !== false,
      expiresAt: cleanDate(a?.expiresAt),
      createdAt,
      updatedAt: cleanStr(a?.updatedAt, 40) || createdAt,
    });
    if (out.length >= MAX_ANNOUNCEMENTS) break;
  }
  return out;
}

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
  // v12.6: ưu tiên mã VietQR tạo từ đúng số tài khoản (có sẵn số tiền + mã chuyển khoản);
  // ảnh QR tải lên chỉ dùng khi chưa nhập mã ngân hàng / số tài khoản (ảnh tĩnh không chứa số tiền, nội dung).
  const custom = cleanQrUrl(bank?.qrImageUrl);
  const bankId = cleanStr(bank?.bankId, 32).replace(/[^A-Za-z0-9_-]/g, '');
  const accountNo = cleanStr(bank?.accountNumber, 40).replace(/\s+/g, '');
  // v12.15: chỉ dùng VietQR tự sinh (có số tiền + mã giao dịch); ảnh QR tĩnh cũ không còn dùng
  void custom;
  if (!bankId || !accountNo) return '';
  const params = new URLSearchParams();
  if (opts?.amount && opts.amount > 0) {
    params.set('amount', String(Math.round(opts.amount)));
  }
  // v12.15: nội dung chuyển khoản luôn là mã giao dịch tự sinh (MT + 6 ký tự); trường transferNote cũ không còn dùng
  const memo = cleanStr(opts?.addInfo, 120);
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
    m6: clampVnd(src?.m6, def.m6),
    y1: clampVnd(src?.y1, def.y1),
  });
  // v16: bảng giá lưu từ trước v16 → dùng bảng giá mặc định mới (một lần; Quản trị lưu bảng giá thì ghi version mới)
  const prFresh = Number(pr.version) >= PRICING_VERSION;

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
    trial: {
      enabled: raw?.trial?.enabled !== false,
      pages: clampInt(raw?.trial?.pages, 0, 100, DEFAULT_APP_SETTINGS.trial.pages),
    },
    pricing: {
      level2: normTier(prFresh ? pr.level2 : null, dPr.level2),
      level3: normTier(prFresh ? pr.level3 : null, dPr.level3),
      level4: normTier(prFresh ? pr.level4 : null, dPr.level4), // v11.20: Quản trị tự đặt
      storage: normTier(prFresh ? pr.storage : null, dPr.storage),
      keysupport: (() => { const v = clampVnd(pr.keysupport?.m1, dPr.keysupport.m1); return { m1: v, m3: v, m6: v, y1: v }; })(),
      version: PRICING_VERSION,
    },
    bankTransfer: {
      bankId,
      bankName: cleanStr(bt.bankName, 80, preset?.name || dBt.bankName) || preset?.name || bankId,
      accountNumber: cleanStr(bt.accountNumber, 40, dBt.accountNumber),
      accountName: cleanStr(bt.accountName, 80, dBt.accountName),
      transferNote: cleanStr(bt.transferNote, 120, dBt.transferNote) || dBt.transferNote,
      qrImageUrl: cleanQrUrl(bt.qrImageUrl),
    },
    launch: normalizeLaunch(raw?.launch),
    announcements: normalizeAnnouncements(raw?.announcements),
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
