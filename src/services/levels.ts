/**
 * Hệ thống cấp bậc (nguồn sự thật duy nhất cho web + máy chủ + rules tham chiếu).
 *
 *  Level 1 — Thành viên:           dịch thường 100 trang/ngày, giữ định dạng 20 trang/ngày, tóm tắt 20 trang/ngày;
 *                                   2 luồng dịch cùng lúc; chỉ 1 key Gemini miễn phí; chỉ LƯU ONLINE bản dịch của 5 trang
 *                                   cho cả tài khoản (dùng thử) — trang khác vẫn dịch, chỉ lưu trên máy đang dùng.
 *  Level 2 — Thành viên trung bình: đầy đủ chức năng; NHIỀU key Gemini miễn phí (tự đảo key tránh hạn mức);
 *                                   tuỳ chỉnh số luồng; kèm key hệ thống bổ sung.
 *  Level 3 — Thành viên cao cấp:   như Level 2 + thêm key của NHIỀU hệ thống (OpenRouter, Coarena, ShopAIKey, OpenAI...),
 *                                   thêm hàng loạt & tự nhận diện hệ thống.
 *  Level 4 — Quản trị phụ:          thay quản trị viên khi cần (quản lý thành viên); KHÔNG đụng được key hệ thống,
 *                                   không đọc key của ai, không xóa tài khoản/đổi mật khẩu/đổi vai trò.
 *  Level 5 — Quản trị viên:         toàn quyền.
 *
 * Trường hồ sơ: `role` = 'user' | 'deputy' | 'admin' (deputy = Level 4, admin = Level 5);
 * với role 'user' thì `level` (1–3) và `levelExpiresAt` quyết định cấp.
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
  /** Được thêm key của hệ thống khác Gemini + thêm hàng loạt */
  multiProviderKeys: boolean;
  /** Được tuỳ chỉnh số luồng */
  customThreads: boolean;
  /** Tổng số trang (cả tài khoản) được lưu bản dịch lên máy chủ (Infinity = không giới hạn) */
  cloudSavePages: number;
}

const INF = Infinity;
export const LEVEL_CAPS: Record<number, LevelCaps> = {
  1: { level: 1, name: 'Thành viên', dailyNormalPages: 100, dailyLayoutPages: 20, dailySummaryPages: 20, maxThreads: 2, maxFreeKeys: 1, systemPool: false, autoRotate: false, multiProviderKeys: false, customThreads: false, cloudSavePages: 5 },
  2: { level: 2, name: 'Thành viên trung bình', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 16, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: false, customThreads: true, cloudSavePages: INF },
  3: { level: 3, name: 'Thành viên cao cấp', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 32, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: INF },
  4: { level: 4, name: 'Quản trị phụ', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 64, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: INF },
  5: { level: 5, name: 'Quản trị viên', dailyNormalPages: INF, dailyLayoutPages: INF, dailySummaryPages: INF, maxThreads: 200, maxFreeKeys: INF, systemPool: true, autoRotate: true, multiProviderKeys: true, customThreads: true, cloudSavePages: INF },
};

export const clampLevel = (n: unknown): number => {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.min(5, Math.max(1, v)) : 1;
};
export const capsFor = (level: number): LevelCaps => LEVEL_CAPS[clampLevel(level)];
export const levelName = (level: number): string => capsFor(level).name;

/** Level 4 trở lên = nhân sự quản trị (xem được danh sách thành viên, khóa/mở khóa, đặt Level 1–3). */
export const isStaffLevel = (level: number): boolean => clampLevel(level) >= 4;
/** Chỉ Level 5: key hệ thống, đổi vai trò, xóa tài khoản, đổi mật khẩu, chẩn đoán... */
export const isFullAdminLevel = (level: number): boolean => clampLevel(level) >= 5;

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
