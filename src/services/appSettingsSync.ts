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
  const normalized = normalizeAppSettings({
    ...cfg,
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
