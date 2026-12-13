import { getAppSettings } from './appSettings';

/**
 * Hệ thống 6 cấp bậc (nguồn sự thật duy nhất cho web + máy chủ + rules tham chiếu).
 *
 *  Level 1 — Thành viên (Miễn phí): giới hạn trang/ngày tuỳ chỉnh từ Admin (mặc định: dịch thường 100, giữ định dạng 20,
 *                                   tóm tắt 20), 3 luồng dịch, chỉ 1 key Gemini miễn phí, dùng thử lưu online 5 trang.
 *  Level 2 — Thành viên không giới hạn (1 Key): CHỈ thêm được 1 key Google Gemini miễn phí như Level 1 nhưng không giới
 *                                   hạn lượt dịch từ MedTran (phụ thuộc hạn mức token free do Google cấp cho key Gemini đó).
 *  Level 3 — Thành viên (Nhiều Key Gemini): như Level 2 nhưng thêm được NHIỀU key Google Gemini miễn phí (tự đảo key).
 *  Level 4 — Gói Doanh nghiệp:       dùng nhiều hệ thống AI (OpenRouter, Coarena, ShopAIKey, OpenAI…), thêm key hàng loạt,
 *                                   cấu hình Proxy Engine, dùng kho key hệ thống, tuỳ chỉnh số luồng.
 *  Level 5 — Quản trị:              quản lý tài khoản, nâng cấp/lưu trữ, cài đặt giới hạn & bảng giá, bài viết, key hệ thống.
 *  Level 6 — Quản trị viên chính:   toàn quyền cao nhất (cấp/thu hồi Level 5, Đặt lại toàn bộ hệ thống).
 *
 * Lưu ý: Chức năng "Lưu trữ bản dịch online" (vượt mốc dùng thử) là gói nâng cấp thu phí riêng áp dụng cho Level 1–4.
 */
export type Role = 'user' | 'deputy' | 'admin';

export interface LevelCaps {
  level: number;
  name: string;
  /** Số trang/ngày (Infinity = không giới hạn) */
  dailyNormalPages: number;
  dailyLayoutPages: number;
  dailySummaryPages: number;
  /** Số luồng dịch tối đa mỗi người dùng */
  maxThreads: number;
  /** Số key Gemini miễn phí tối đa (Infinity = không giới hạn) */
  maxFreeKeys: number;
  /** Được dùng kho key hệ thống (qua máy chủ, không bao giờ lộ key) */
  systemPool: boolean;
  /** Được tự đảo key khi một key hết lượt */
  autoRotate: boolean;
  /** Được thêm key của hệ thống khác Gemini + thêm hàng loạt đa nhà cung cấp */
  multiProviderKeys: boolean;
  /** Được tuỳ chỉnh số luồng */
  customThreads: boolean;
  /** Tổng số trang dùng thử được lưu bản dịch online khi chưa mua gói Lưu trữ (Infinity = luôn không giới hạn) */
  cloudSavePages: number;
}

const INF = Infinity;
export const LEVEL_CAPS: Record<number, LevelCaps> = {
  1: { level: 1, name: 'Thành viên', dailyNormalPages: 100, dailyLayoutPages: 20, dailySummaryPages: 20, maxThreads: 3, maxFreeKeys: 1, systemPool: false, autoRotate: false, multiProviderKeys: false, customThreads: false, cloudSavePages: 5 },
  2: { level: 2, name: 'Gói Cơ bản (1 Key)', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 3, maxFreeKeys: 1, systemPool: false, autoRotate: false, multiProviderKeys: false, customThreads: false, cloudSavePages: 5 },
  3: { level: 3, name: 'Gói Nâng cao (Nhiều Key Gemini)', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 6, maxFreeKeys: INF, systemPool: false, autoRotate: true, multiProviderKeys: false, customThreads: false, cloudSavePages: 5 },
  4: { level: 4, name: 'Gói Doanh nghiệp', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 64, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: 5 },
  5: { level: 5, name: 'Quản trị', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 200, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: INF },
  6: { level: 6, name: 'Quản trị viên chính', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 200, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: INF },
};

export const clampLevel = (n: unknown): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.min(6, Math.max(1, v)) : 1;
};

export const capsFor = (level: number): LevelCaps => {
  const lv = clampLevel(level);
  const base = LEVEL_CAPS[lv];
  const l1 = getAppSettings().level1Limits;
  if (lv === 1) {
    return {
      ...base,
      dailyNormalPages: l1.dailyNormalPages,
      dailyLayoutPages: l1.dailyLayoutPages,
      dailySummaryPages: l1.dailySummaryPages,
      maxThreads: l1.maxThreads,
      cloudSavePages: l1.cloudSavePages,
    };
  }
  if (lv <= 4) {
    return { ...base, cloudSavePages: l1.cloudSavePages };
  }
  return base;
};

export const levelName = (level: number): string => capsFor(level).name;

/** Level 5 trở lên = Quản trị / nhân sự quản trị. */
export const isStaffLevel = (level: number): boolean => clampLevel(level) >= 5;
/** Level 5 trở lên = Quản trị (có toàn quyền vận hành hệ thống trừ quyền riêng của Level 6). */
export const isFullAdminLevel = (level: number): boolean => clampLevel(level) >= 5;
/** Level 6 = Quản trị viên chính. */
export const isPrimaryAdminLevel = (level: number): boolean => clampLevel(level) >= 6;

/** Che key: chỉ hiện 4 ký tự cuối. Dùng cho MỌI nơi hiển thị key ngoài chủ sở hữu. */
export const maskKey = (value: unknown): string => {
  const s = String(value ?? '').trim();
  if (!s) return '';
  return s.length <= 8 ? '••••' : `••••••••${s.slice(-4)}`;
};

/** Nhận diện nhà cung cấp từ dạng key (dùng cho thêm hàng loạt Level 3+). */
export function detectProviderFromKey(raw: string): { provider: string; engine: 'gemini' | 'shopaikey' } {
  const k = String(raw || '').trim();
  if (k.startsWith('AIza') || k.startsWith('AQ.')) return { provider: 'gemini', engine: 'gemini' };
  if (k.startsWith('sk-or-')) return { provider: 'openrouter', engine: 'shopaikey' };
  if (k.startsWith('gsk_')) return { provider: 'groq', engine: 'shopaikey' };
  if (k.startsWith('sk-ant-')) return { provider: 'custom', engine: 'shopaikey' };
  if (k.startsWith('sk-proj-')) return { provider: 'openai', engine: 'shopaikey' };
  return { provider: 'shopaikey', engine: 'shopaikey' };
}

/** Khoá một trang trong hạn mức lưu online của Level 1: "<mã tài liệu>/<số trang>" (bản dịch thường và giữ định dạng dùng chung) */
export const cloudPageKey = (docId: string, page: number): string => `${docId}/${page}`;
