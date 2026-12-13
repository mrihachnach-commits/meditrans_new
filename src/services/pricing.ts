/**
 * Gói cước & quy đổi hạn mức (nguồn sự thật duy nhất cho cả web, máy chủ và trang Quản trị).
 *
 * Cách tính cho khách hiểu: bán theo "trang chuẩn" (1 trang tài liệu tiếng Anh thông thường
 * khoảng 450–600 từ). Cách máy tính bên trong: theo TOKEN thật do nhà cung cấp trả về —
 * chống gian lận tốt hơn đếm trang (trang ảnh/scan tốn nhiều token hơn trang chữ nhiều).
 * Quy đổi cố định: 1 trang chuẩn = 2.500 token (vào + ra). Hạn mức tháng của từng gói bên dưới
 * đã gồm biên an toàn cho trang giữ định dạng/ảnh (thường tốn gấp 2–4 lần trang chữ).
 *
 * Căn cứ thị trường (xem PRICING.md): dịch người thật 49.000–180.000đ/trang y khoa; Google
 * Cloud Translation tài liệu 0,08 USD/trang (≈2.100đ); DeepL Individual 7,49€/tháng cho
 * 300.000 ký tự. Giá token gốc của model rẻ (gpt-4.1-nano / Gemini Flash-Lite: 0,10đô vào /
 * 0,40đô ra trên 1 triệu token) chỉ tốn khoảng 10–50đ cho một trang chữ → bán 250–500đ/trang
 * vẫn lời nhiều lần, kể cả khi mua key qua proxy bán lại (giá thường gấp 2–4 lần giá gốc).
 */
export type PlanId = 'free' | 'starter' | 'pro' | 'team';

export interface PlanDef {
  id: PlanId;
  name: string;
  /** Giá bán đề xuất (VND/tháng). 0 = miễn phí. */
  priceVnd: number;
  /** Hạn mức token/tháng khi dùng key hệ thống. 0 = không giới hạn (chỉ dành cho admin/nội bộ). */
  monthlyTokenLimit: number;
  /** Gói này có được dùng kho key hệ thống không. Free chỉ dùng key riêng của mình (BYOK). */
  systemPool: boolean;
  blurb: string;
}

/** 1 trang chuẩn ≈ 2.500 token vào+ra (đã gồm hệ thống prompt cho trang chữ thông thường). */
export const PAGE_TOKEN_EQUIVALENT = 2500;

export const PLANS: PlanDef[] = [
  {
    id: 'free',
    name: 'Miễn phí (Key riêng)',
    priceVnd: 0,
    monthlyTokenLimit: 0,
    systemPool: false,
    blurb: 'Dùng API key của chính bạn (mọi nhà cung cấp), tự trả phí cho nhà cung cấp đó. Không tốn hạn mức hệ thống.',
  },
  {
    id: 'starter',
    name: 'Starter',
    priceVnd: 99000,
    monthlyTokenLimit: 500000,
    systemPool: true,
    blurb: '200 trang chuẩn/tháng — phù hợp sinh viên/bác sĩ dịch lẻ vài tài liệu mỗi tuần.',
  },
  {
    id: 'pro',
    name: 'Pro',
    priceVnd: 249000,
    monthlyTokenLimit: 2500000,
    systemPool: true,
    blurb: '1.000 trang chuẩn/tháng — tài liệu tham khảo/học thuật thường xuyên, biên dịch bán chuyên.',
  },
  {
    id: 'team',
    name: 'Team',
    priceVnd: 649000,
    monthlyTokenLimit: 7500000,
    systemPool: true,
    blurb: '3.000 trang chuẩn/tháng — nhóm dịch, phòng khám, công ty dịch thuật. Thêm chỗ ngồi tính riêng theo thoả thuận.',
  },
];

/** Giá lẻ theo trang (để bán thêm khi hết hạn mức tháng / khách không muốn thuê bao). */
export const PAY_AS_YOU_GO = {
  pricePerPageVnd: 2000,
  pricePer100kTokensVnd: 80000,
  minTopupVnd: 20000,
} as const;

export function planById(id?: string | null): PlanDef {
  return PLANS.find(p => p.id === String(id || '').trim().toLowerCase()) || PLANS[0];
}

/**
 * Hạn mức token/tháng hiệu lực của một tài khoản:
 * 1) Trường ghi đè của admin trên hồ sơ (monthlyTokenLimit): số dương = áp dụng; 0 = không giới hạn; null/undefined = theo gói.
 * 2) Gói cước (planId) trên hồ sơ.
 * 3) Tương thích ngược: chưa có planId thì suy từ Level cũ — Level 1 = free (key riêng),
 *    Level 2 = starter, Level 3/admin = không giới hạn.
 */
export function monthlyTokenLimitFor(profile: any, effectiveLevel?: number): number {
  const override = profile?.monthlyTokenLimit;
  if (typeof override === 'number' && Number.isFinite(override)) return Math.max(0, Math.floor(override));
  if (profile?.planId) return planById(profile.planId).monthlyTokenLimit;
  const level = typeof effectiveLevel === 'number' ? effectiveLevel : Number(profile?.level ?? 1);
  if (profile?.role === 'admin' || profile?.role === 'deputy' || level >= 5) return 0;
  if (level >= 4) return planById('starter').monthlyTokenLimit;
  return 0;
}

/** Gói cước hiệu lực (để hiển thị tên gói). Cùng quy tắc tương thích ngược với hàm trên. */
export function planForProfile(profile: any, effectiveLevel?: number): PlanDef {
  if (profile?.planId) return planById(profile.planId);
  const level = typeof effectiveLevel === 'number' ? effectiveLevel : Number(profile?.level ?? 1);
  if (profile?.role === 'admin' || profile?.role === 'deputy' || level >= 5) return { ...planById('team'), id: 'team', name: 'Quản trị / Nội bộ', monthlyTokenLimit: 0 };
  if (level >= 4) return planById('starter');
  return planById('free');
}

export const tokensToPages = (tokens: number): number =>
  Math.max(0, tokens) / PAGE_TOKEN_EQUIVALENT;

export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1000)}k`;
  return `${Math.round(n)}`;
}

export function formatVnd(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')}đ`;
}
