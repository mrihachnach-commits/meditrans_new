import { useState, useEffect } from 'react';
import { db, doc, onSnapshot, setDoc, handleFirestoreError, OperationType } from '../firebase';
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

export async function saveAppSettings(cfg: AppSettingsConfig, updatedBy?: string): Promise<AppSettingsConfig> {
  // v11.21: giữ phần "Ra mắt & thông báo" mới nhất (đồng bộ trực tiếp) để hai màn hình quản trị không ghi đè lẫn nhau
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
    await setDoc(doc(db, 'appConfig', 'settings'), normalized, { merge: true });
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
    await setDoc(doc(db, 'appConfig', 'settings'), normalized, { merge: true });
    return setAppSettingsCache(normalized);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'appConfig/settings');
    throw err;
  }
}
