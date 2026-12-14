export interface UserProfile {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role: 'admin' | 'deputy' | 'user'; // admin/deputy = Level 5 (primary admin = Level 6), user = Level 1-4
  level?: number; // 1: Thành viên, 2: 1 Key không giới hạn, 3: Nhiều Key Gemini, 4: Gói Chuyên gia (xem src/services/levels.ts)
  levelExpiresAt?: any; // Timestamp, ISO string or null (null = permanent/unlimited)
  cloudStorageEnabled?: boolean; // Chức năng Lưu trữ bản dịch online (nâng cấp & thu phí riêng)
  cloudStorageExpiresAt?: any; // Timestamp, ISO string or null (null = permanent)
  isBlocked?: boolean;
  createdAt?: any;
  /** v11.21: thời điểm nhận ưu đãi chạy thử (máy chủ ghi; mỗi tài khoản một lần) */
  launchGiftAt?: any;
  launchGiftLevel?: number;
}

export interface ProxyEngineConfig {
  provider: string;
  baseUrl: string;
  modelNormal: string;
  modelDeep: string;
  modelLayout: string;
  modelOcr: string;
  modelReview: string;
  maxConcurrent: number;
}

export const DEFAULT_PROXY_ENGINE_CONFIG: ProxyEngineConfig = {
  provider: 'shopaikey',
  baseUrl: 'https://api.shopaikey.com/v1',
  modelNormal: '',
  modelDeep: '',
  modelLayout: '',
  modelOcr: '',
  modelReview: '',
  maxConcurrent: 6,
};

export interface ApiKeyItem {
  id: string;
  name: string;
  value: string;
  engine: string;
  provider?: string;
  baseUrl?: string;
  ownerId: string;
  sharedWith?: string[];
  status?: 'active' | 'error';
  createdAt?: any;
  lastUsed?: any;
}

export interface SystemShopAiKey {
  id: string;
  name: string;
  value: string;
  engine: string;
  provider?: string;
  baseUrl?: string;
  isActive: boolean;
  createdAt?: any;
  lastTestedAt?: any;
  latencyMs?: number;
  status?: 'active' | 'error';
}

/**
 * v11.20: cộng dồn / bớt ngày vào hạn hiện có. days > 0: cộng (tính từ hạn cũ nếu còn hạn, không thì từ hôm nay);
 * days < 0: bớt khỏi hạn cũ. Trả null nếu không bớt được (đang vĩnh viễn / chưa có hạn).
 */
export function shiftExpiration(current: any, days: number): Date | null {
  const now = Date.now();
  const cur = parseExpirationDate(current);
  const curMs = cur && !isNaN(cur.getTime()) ? cur.getTime() : null;
  if (days > 0) return new Date(Math.max(now, curMs ?? now) + days * 86400000);
  if (curMs === null) return null;
  return new Date(curMs + days * 86400000);
}

export function parseExpirationDate(expiresAt: any): Date | null {
  if (!expiresAt) return null;
  let expDate: Date | null = null;
  if (typeof expiresAt === 'string') {
    expDate = new Date(expiresAt);
  } else if (expiresAt?.toDate && typeof expiresAt.toDate === 'function') {
    expDate = expiresAt.toDate();
  } else if (expiresAt?._seconds) {
    expDate = new Date(expiresAt._seconds * 1000);
  } else if (expiresAt?.seconds) {
    expDate = new Date(expiresAt.seconds * 1000);
  } else if (expiresAt instanceof Date) {
    expDate = expiresAt;
  }
  return expDate;
}

/**
 * Helper function to calculate effective level (1–6) based on role and expiration date.
 * - Level 6: Primary Admin (handled by caller when token/email matches primary admin, or passed via effectiveLevel)
 * - Level 5: Quản trị (role === 'admin' | 'deputy')
 * - Level 1–4: Thành viên / 1 Key / Nhiều Key Gemini / Gói Chuyên gia
 */
export function getEffectiveUserLevel(user: Partial<UserProfile> | null | undefined, isPrimaryAdmin = false): number {
  if (isPrimaryAdmin) return 6;
  if (!user) return 1;
  if (user.role === 'admin' || user.role === 'deputy') return 5;

  const rawLevel = Math.min(4, Math.max(1, Math.floor(Number(user.level ?? 1)) || 1));
  if (rawLevel <= 1) return 1;

  if (user.levelExpiresAt) {
    const expDate = parseExpirationDate(user.levelExpiresAt);
    if (!expDate || isNaN(expDate.getTime()) || expDate.getTime() < Date.now()) {
      return 1;
    }
  }

  return rawLevel;
}

/**
 * Kiểm tra quyền sử dụng chức năng Lưu trữ bản dịch online (gói thu phí riêng).
 * Quản trị viên (Level 5–6) luôn có sẵn; thành viên Level 1–4 cần kích hoạt gói Lưu trữ còn hạn.
 */
export function hasCloudStorageAccess(user: Partial<UserProfile> | null | undefined, effectiveLevel?: number): boolean {
  const lv = typeof effectiveLevel === 'number' ? effectiveLevel : getEffectiveUserLevel(user);
  if (lv >= 5) return true;
  if (!user?.cloudStorageEnabled) return false;
  if (!user.cloudStorageExpiresAt) return true;
  const expDate = parseExpirationDate(user.cloudStorageExpiresAt);
  if (!expDate || isNaN(expDate.getTime())) return false;
  return expDate.getTime() > Date.now();
}

/**
 * Format remaining time for a level subscription.
 */
export function formatLevelExpiration(expiresAt: any): { text: string; isExpired: boolean; daysLeft: number | null } {
  if (!expiresAt) {
    return { text: 'Vĩnh viễn', isExpired: false, daysLeft: null };
  }

  let expDate: Date | null = null;
  if (typeof expiresAt === 'string') {
    expDate = new Date(expiresAt);
  } else if (expiresAt?.toDate && typeof expiresAt.toDate === 'function') {
    expDate = expiresAt.toDate();
  } else if (expiresAt?._seconds) {
    expDate = new Date(expiresAt._seconds * 1000);
  } else if (expiresAt instanceof Date) {
    expDate = expiresAt;
  }

  if (!expDate || isNaN(expDate.getTime())) {
    // v10.4: có giá trị nhưng không đọc được → báo lỗi, không hiển thị "Vĩnh viễn"
    return { text: 'Ngày hết hạn không hợp lệ', isExpired: true, daysLeft: 0 };
  }

  const diffMs = expDate.getTime() - Date.now();
  if (diffMs <= 0) {
    return { text: 'Đã hết hạn', isExpired: true, daysLeft: 0 };
  }

  const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (daysLeft === 1) {
    const hoursLeft = Math.ceil(diffMs / (1000 * 60 * 60));
    return { text: `Còn ${hoursLeft} giờ`, isExpired: false, daysLeft: 1 };
  }

  return { text: `Còn ${daysLeft} ngày`, isExpired: false, daysLeft };
}
