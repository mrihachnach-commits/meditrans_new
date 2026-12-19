import { useState, useEffect } from 'react';
import { db, doc, onSnapshot, setDoc, handleFirestoreError, OperationType } from '../firebase';
import { logAdminAction } from './adminLog';
import {
  APP_SETTINGS_UPDATED_EVENT,
  type AppSettingsConfig,
  getAppSettings,
  normalizeAppSettings,
  setAppSettingsCache,
} from './appSettings';

export function subscribeAppSettings(onUpdate?: (cfg: AppSettingsConfig) => void): () => void {
  const ref = doc(db, 'appConfig', 'settings');
  const unsub = onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        const next = setAppSettingsCache(snap.data());
        onUpdate?.(next);
      } else {
        onUpdate?.(getAppSettings());
      }
    },
    (err) => {
      console.warn('[AppSettings] Không đọc được appConfig/settings:', err?.code || err?.message);
    }
  );
  return unsub;
}

export async function saveAppSettings(cfg: AppSettingsConfig, updatedBy?: string, opts: { keepBank?: boolean } = {}): Promise<AppSettingsConfig> {
  // v11.21: giữ phần "Thông báo & khuyến mại" mới nhất (đồng bộ trực tiếp) để hai màn hình quản trị không ghi đè lẫn nhau
  const live = getAppSettings();
  const normalized = normalizeAppSettings({
    ...cfg,
    launch: live.launch,
    announcements: live.announcements,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || cfg.updatedBy || '',
  });
  const path = 'appConfig/settings';
  try {
    const before = getAppSettings();
    // v12.23: chỉ Quản trị viên chính đổi tài khoản nhận tiền → người khác lưu thì không gửi bankTransfer (giữ nguyên bản đang lưu)
    if (opts.keepBank) normalized.bankTransfer = before.bankTransfer;
    const payload: any = { ...normalized };
    if (opts.keepBank) delete payload.bankTransfer;
    await setDoc(doc(db, 'appConfig', 'settings'), payload, { merge: true });
    const changed = (['level1Limits', 'trial', 'pricing', 'bankTransfer', 'launch', 'announcements'] as const)
      .filter(k => JSON.stringify((before as any)[k]) !== JSON.stringify((normalized as any)[k]));
    const NAMES: Record<string, string> = { level1Limits: 'giới hạn Level 1', trial: 'dịch thử miễn phí', pricing: 'bảng giá', bankTransfer: 'thông tin chuyển khoản', launch: 'chạy thử / khuyến mãi', announcements: 'thông báo' };
    const extra = changed.includes('launch')
      ? ` (chạy thử: ${normalized.launch.demo.enabled ? 'bật' : 'tắt'}; khuyến mãi: ${normalized.launch.promo.enabled ? `bật ${normalized.launch.promo.percent}%` : 'tắt'})` : '';
    logAdminAction('app-settings', changed.length ? `Lưu cấu hình: ${changed.map(k => NAMES[k]).join(', ')}${extra}` : 'Lưu cấu hình (không đổi gì)');
    return setAppSettingsCache(normalized);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

export function useAppSettings(): AppSettingsConfig {
  const [settings, setSettings] = useState<AppSettingsConfig>(() => getAppSettings());
  useEffect(() => {
    setSettings(getAppSettings());
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<AppSettingsConfig>).detail;
      setSettings(detail ? normalizeAppSettings(detail) : getAppSettings());
    };
    window.addEventListener(APP_SETTINGS_UPDATED_EVENT, onEvt);
    return () => window.removeEventListener(APP_SETTINGS_UPDATED_EVENT, onEvt);
  }, []);
  return settings;
}

/** v11.21: lưu riêng phần chạy thử / khuyến mãi / thông báo; giữ nguyên bảng giá, giới hạn, chuyển khoản hiện có */
export async function saveLaunchSettings(
  part: { launch?: AppSettingsConfig['launch']; announcements?: AppSettingsConfig['announcements'] },
  updatedBy?: string,
): Promise<AppSettingsConfig> {
  const live = getAppSettings();
  const normalized = normalizeAppSettings({
    ...live,
    ...(part.launch ? { launch: part.launch } : {}),
    ...(part.announcements ? { announcements: part.announcements } : {}),
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || live.updatedBy || '',
  });
  try {
    const before = getAppSettings();
    // v12.23: phần này không đổi tài khoản nhận tiền → không gửi bankTransfer (quy tắc chỉ cho Quản trị viên chính đổi)
    const payload: any = { ...normalized };
    delete payload.bankTransfer;
    await setDoc(doc(db, 'appConfig', 'settings'), payload, { merge: true });
    const changed = (['level1Limits', 'trial', 'pricing', 'bankTransfer', 'launch', 'announcements'] as const)
      .filter(k => JSON.stringify((before as any)[k]) !== JSON.stringify((normalized as any)[k]));
    const NAMES: Record<string, string> = { level1Limits: 'giới hạn Level 1', trial: 'dịch thử miễn phí', pricing: 'bảng giá', bankTransfer: 'thông tin chuyển khoản', launch: 'chạy thử / khuyến mãi', announcements: 'thông báo' };
    const extra = changed.includes('launch')
      ? ` (chạy thử: ${normalized.launch.demo.enabled ? 'bật' : 'tắt'}; khuyến mãi: ${normalized.launch.promo.enabled ? `bật ${normalized.launch.promo.percent}%` : 'tắt'})` : '';
    logAdminAction('app-settings', changed.length ? `Lưu cấu hình: ${changed.map(k => NAMES[k]).join(', ')}${extra}` : 'Lưu cấu hình (không đổi gì)');
    return setAppSettingsCache(normalized);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appConfig/settings');
    throw err;
  }
}
