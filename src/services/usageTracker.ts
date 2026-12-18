/**
 * MedTran - Bộ đếm hạn mức trang/ngày cho Level 1 (xem services/levels.ts)
 *
 * Level 1 (Thành viên), mỗi ngày:
 * - Dịch thường (kể cả dịch chuyên sâu): 100 trang
 * - Dịch giữ nguyên định dạng (layout): 20 trang
 * - Tóm tắt: 20 trang
 * Tự đặt lại lúc 00:00 giờ Việt Nam. Level 2 trở lên: không giới hạn.
 * Bộ đếm lưu trên máy + đồng bộ Firestore (rules chỉ cho TĂNG trong cùng ngày, không tự đặt lại được).
 */

import { useState, useEffect } from 'react';
import { isMysqlStore, usageGetRemote, usageSetRemote } from './translationStore';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { LEVEL_CAPS, capsFor } from './levels';
import { APP_SETTINGS_UPDATED_EVENT } from './appSettings';

export const DAILY_LIMIT_NORMAL = LEVEL_CAPS[1].dailyNormalPages;
export const DAILY_LIMIT_LAYOUT = LEVEL_CAPS[1].dailyLayoutPages;
export const DAILY_LIMIT_SUMMARY = LEVEL_CAPS[1].dailySummaryPages;
/** Giữ tên cũ cho tương thích: "advanced" nay là hạn mức giữ định dạng */
export const DAILY_LIMIT_ADVANCED = DAILY_LIMIT_LAYOUT;

/** 'advanced' (dịch chuyên sâu) được tính chung vào hạn mức dịch thường */
export type TranslationUsageType = 'normal' | 'advanced' | 'layout' | 'summary';
type Bucket = 'normal' | 'layout' | 'summary';
const bucketOf = (t: TranslationUsageType): Bucket => (t === 'layout' ? 'layout' : t === 'summary' ? 'summary' : 'normal');
const getLimitForBucket = (b: Bucket): number => {
  const c = capsFor(1);
  return b === 'layout' ? c.dailyLayoutPages : b === 'summary' ? c.dailySummaryPages : c.dailyNormalPages;
};
const LABELS: Record<Bucket, string> = { normal: 'dịch thường', layout: 'dịch giữ định dạng', summary: 'tóm tắt' };

export interface DailyUsageData {
  date: string;
  normal: number;
  layout: number;
  summary: number;
  updatedAt?: string;
}

export interface RemainingQuotaInfo {
  isUnlimited: boolean;
  normalUsed: number;
  layoutUsed: number;
  summaryUsed: number;
  normalLimit: number;
  layoutLimit: number;
  summaryLimit: number;
  normalRemaining: number;
  layoutRemaining: number;
  summaryRemaining: number;
  /** Tên cũ (= giữ định dạng) để các màn hình cũ không lỗi */
  advancedRemaining: number;
  isNormalExceeded: boolean;
  isLayoutExceeded: boolean;
  isSummaryExceeded: boolean;
  date: string;
}

/** v12.22.2: hạn mức đặt lại lúc 0 giờ theo GIỜ VIỆT NAM (UTC+7, không đổi giờ mùa hè), không theo giờ trên máy */
const VN_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;

/** Ngày hiện tại dạng YYYY-MM-DD theo giờ Việt Nam (khớp với máy chủ: api/_aiQuota.ts, lib/quota/level1Pages.ts) */
export function getTodayDateString(date: Date = new Date()): string {
  return new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Số mili giây còn lại tới 0 giờ ngày mai theo giờ Việt Nam */
export function msToNextVnMidnight(now: number = Date.now()): number {
  const vn = now + VN_OFFSET_MS;
  return (Math.floor(vn / DAY_MS) + 1) * DAY_MS - vn;
}

function getStorageKey(userId?: string, date: string = getTodayDateString()): string {
  return `mediTrans_usage_${userId || 'guest'}_${date}`;
}

const num = (v: unknown) => Math.max(0, Number(v) || 0);

export function getLocalDailyUsage(userId?: string): DailyUsageData {
  const today = getTodayDateString();
  try {
    const raw = localStorage.getItem(getStorageKey(userId, today));
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.date === today) {
        // Dữ liệu cũ: "advanced" từng gộp chuyên sâu + giữ định dạng → coi là giữ định dạng
        return { date: today, normal: num(p.normal), layout: num(p.layout ?? p.advanced), summary: num(p.summary), updatedAt: p.updatedAt };
      }
    }
  } catch (err) {
    console.warn('[UsageTracker] Failed to read from localStorage:', err);
  }
  return { date: today, normal: 0, layout: 0, summary: 0 };
}

export function setLocalDailyUsage(usage: DailyUsageData, userId?: string): void {
  try {
    localStorage.setItem(getStorageKey(userId, usage.date), JSON.stringify(usage));
  } catch (err) {
    console.warn('[UsageTracker] Failed to write to localStorage:', err);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('mediTrans_usage_updated', { detail: usage }));
  }
}

export function getRemainingDailyQuota(userId: string | undefined, effectiveUserLevel: number): RemainingQuotaInfo {
  const today = getTodayDateString();
  if (effectiveUserLevel >= 2) {
    return {
      isUnlimited: true,
      normalUsed: 0, layoutUsed: 0, summaryUsed: 0,
      normalLimit: Infinity, layoutLimit: Infinity, summaryLimit: Infinity,
      normalRemaining: Infinity, layoutRemaining: Infinity, summaryRemaining: Infinity, advancedRemaining: Infinity,
      isNormalExceeded: false, isLayoutExceeded: false, isSummaryExceeded: false,
      date: today,
    };
  }
  const u = getLocalDailyUsage(userId);
  const c = capsFor(1);
  const normalLimit = c.dailyNormalPages;
  const layoutLimit = c.dailyLayoutPages;
  const summaryLimit = c.dailySummaryPages;
  const normalRemaining = Math.max(0, normalLimit - u.normal);
  const layoutRemaining = Math.max(0, layoutLimit - u.layout);
  const summaryRemaining = Math.max(0, summaryLimit - u.summary);
  return {
    isUnlimited: false,
    normalUsed: u.normal, layoutUsed: u.layout, summaryUsed: u.summary,
    normalLimit, layoutLimit, summaryLimit,
    normalRemaining, layoutRemaining, summaryRemaining, advancedRemaining: layoutRemaining,
    isNormalExceeded: normalRemaining <= 0, isLayoutExceeded: layoutRemaining <= 0, isSummaryExceeded: summaryRemaining <= 0,
    date: today,
  };
}

/** Kiểm tra trước khi gửi yêu cầu */
export function canTranslatePages(
  type: TranslationUsageType,
  count: number,
  userId: string | undefined,
  effectiveUserLevel: number
): { allowed: boolean; remaining: number; maxAllowed: number; limit: number; message?: string } {
  if (effectiveUserLevel >= 2) {
    return { allowed: true, remaining: Infinity, maxAllowed: count, limit: Infinity };
  }
  const b = bucketOf(type);
  const q = getRemainingDailyQuota(userId, effectiveUserLevel);
  const remaining = b === 'layout' ? q.layoutRemaining : b === 'summary' ? q.summaryRemaining : q.normalRemaining;
  const limit = getLimitForBucket(b);
  const label = LABELS[b];
  if (remaining <= 0) {
    return {
      allowed: false, remaining: 0, maxAllowed: 0, limit,
      message: `Tài khoản Level 1 đã dùng hết hạn mức ${label} (${limit} trang/ngày). Hạn mức được làm mới lúc 0 giờ ngày mai, hoặc nâng cấp lên Level 2 để dùng không giới hạn.`,
    };
  }
  return {
    allowed: true, remaining, maxAllowed: Math.min(count, remaining), limit,
    message: count > remaining ? `Tài khoản Level 1 hôm nay chỉ còn ${remaining}/${limit} trang ${label}.` : undefined,
  };
}

/** Ghi nhận số trang đã dùng sau khi thành công */
export function recordDailyUsage(type: TranslationUsageType, count: number = 1, userId?: string): DailyUsageData {
  if (count <= 0) return getLocalDailyUsage(userId);
  const cur = getLocalDailyUsage(userId);
  const b = bucketOf(type);
  const updated: DailyUsageData = { ...cur, [b]: cur[b] + count, updatedAt: new Date().toISOString() };
  setLocalDailyUsage(updated, userId);
  if (userId && userId !== 'guest') {
    syncUsageToCloud(userId, updated).catch(() => { /* đồng bộ nền */ });
  }
  return updated;
}

async function syncUsageToCloud(userId: string, usage: DailyUsageData): Promise<void> {
  if (isMysqlStore()) {
    try { await usageSetRemote(usage.date, { normal: usage.normal, layout: usage.layout, summary: usage.summary }); }
    catch (err) { console.warn('[UsageTracker] MySQL:', err); }
    return;
  }
  try {
    await setDoc(doc(db, 'users', userId, 'dailyUsage', usage.date), {
      date: usage.date,
      normal: usage.normal,
      layout: usage.layout,
      summary: usage.summary,
      updatedAt: usage.updatedAt || new Date().toISOString(),
    }, { merge: true });
  } catch (err) {
    console.warn('[UsageTracker] Could not sync daily usage to cloud:', err);
  }
}

/** Tải số đếm trên Firestore và gộp với máy này (lấy số lớn hơn → không lách bằng cách đổi máy/xóa bộ nhớ) */
export async function syncDailyUsageWithCloud(userId?: string): Promise<DailyUsageData> {
  const today = getTodayDateString();
  const local = getLocalDailyUsage(userId);
  if (!userId || userId === 'guest') return local;
  try {
    let d: any = null;
    if (isMysqlStore()) {
      const c = await usageGetRemote(today);
      if (c.normal || c.layout || c.summary) d = c;
    } else {
      const snap = await getDoc(doc(db, 'users', userId, 'dailyUsage', today));
      if (snap.exists()) d = snap.data();
    }
    if (d) {
      const cloud = { normal: num(d.normal), layout: num(d.layout ?? d.advanced), summary: num(d.summary) };
      const merged: DailyUsageData = {
        date: today,
        normal: Math.max(local.normal, cloud.normal),
        layout: Math.max(local.layout, cloud.layout),
        summary: Math.max(local.summary, cloud.summary),
        updatedAt: d.updatedAt || local.updatedAt || new Date().toISOString(),
      };
      setLocalDailyUsage(merged, userId);
      if (local.normal > cloud.normal || local.layout > cloud.layout || local.summary > cloud.summary) {
        syncUsageToCloud(userId, merged).catch(() => {});
      }
      return merged;
    } else if (local.normal > 0 || local.layout > 0 || local.summary > 0) {
      syncUsageToCloud(userId, local).catch(() => {});
    }
  } catch (err) {
    console.warn('[UsageTracker] Failed to load usage from cloud:', err);
  }
  return local;
}

/** Hook theo dõi hạn mức, tự đặt lại lúc nửa đêm */
export function useDailyUsage(userId: string | undefined, effectiveUserLevel: number): RemainingQuotaInfo {
  const [quota, setQuota] = useState<RemainingQuotaInfo>(() => getRemainingDailyQuota(userId, effectiveUserLevel));

  useEffect(() => {
    setQuota(getRemainingDailyQuota(userId, effectiveUserLevel));
    if (userId && effectiveUserLevel < 2) {
      syncDailyUsageWithCloud(userId).then(() => setQuota(getRemainingDailyQuota(userId, effectiveUserLevel)));
    }
    const handleUpdate = () => setQuota(getRemainingDailyQuota(userId, effectiveUserLevel));
    window.addEventListener('mediTrans_usage_updated', handleUpdate);
    window.addEventListener(APP_SETTINGS_UPDATED_EVENT, handleUpdate);
    // v11.20: hẹn lại mỗi nửa đêm (tab mở qua nhiều ngày vẫn tự làm mới hạn mức)
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      // v12.22.2: hẹn tới 0:00:01 giờ Việt Nam (máy để múi giờ khác vẫn đặt lại đúng lúc)
      timer = setTimeout(() => { handleUpdate(); schedule(); }, Math.max(1000, msToNextVnMidnight() + 1000));
    };
    schedule();
    return () => {
      window.removeEventListener('mediTrans_usage_updated', handleUpdate);
      window.removeEventListener(APP_SETTINGS_UPDATED_EVENT, handleUpdate);
      clearTimeout(timer);
    };
  }, [userId, effectiveUserLevel]);

  return quota;
}
