export interface UserProfile {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role: 'admin' | 'deputy' | 'user'; // admin = Level 5, deputy = Level 4
  level?: number; // 1: Thành viên, 2: Trung bình, 3: Cao cấp (xem src/services/levels.ts)
  levelExpiresAt?: any; // Timestamp, ISO string or null (null = permanent/unlimited)
  isBlocked?: boolean;
  createdAt?: any;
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
  Helper function to calculate effective level based on expiration date.
 */
export function getEffectiveUserLevel(user: Partial<UserProfile> | null | undefined): number {
  if (!user) return 1;
  // Vai trò quản trị: admin = Level 5, deputy (quản trị phụ) = Level 4
  if (user.role === 'admin') return 5;
  if (user.role === 'deputy') return 4;

  // Thành viên thường chỉ có Level 1–3 (dữ liệu cũ/ngoài khoảng bị cắt về 3)
  const rawLevel = Math.min(3, Math.max(1, Math.floor(Number(user.level ?? 1)) || 1));
  if (rawLevel <= 1) return 1;

  // Check if level has expired
  if (user.levelExpiresAt) {
    let expDate: Date | null = null;
    if (typeof user.levelExpiresAt === 'string') {
      expDate = new Date(user.levelExpiresAt);
    } else if (user.levelExpiresAt?.toDate && typeof user.levelExpiresAt.toDate === 'function') {
      expDate = user.levelExpiresAt.toDate();
    } else if (user.levelExpiresAt?._seconds) {
      expDate = new Date(user.levelExpiresAt._seconds * 1000);
    } else if (user.levelExpiresAt instanceof Date) {
      expDate = user.levelExpiresAt;
    }

    // v10.4: ngày hết hạn hỏng (chuỗi sai định dạng, kiểu lạ) → coi như ĐÃ HẾT HẠN (trước đây NaN → giữ cấp VIP vĩnh viễn)
    if (!expDate || isNaN(expDate.getTime())) return 1;
    if (expDate.getTime() < Date.now()) {
      return 1; // Expired VIP level reverts to Level 1
    }
  }

  return rawLevel;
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
