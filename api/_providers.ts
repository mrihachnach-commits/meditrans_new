/**
 * Cấu hình cổng AI phía máy chủ: chỉ dùng ShopAIKey.
 */
export const SERVER_PROVIDER_PRESETS: Record<string, string> = {
  shopaikey: 'https://api.shopaikey.com/v1',
};

export function normalizeServerBaseUrl(input: string): string {
  return String(input || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
}

export function resolveSystemKeyBaseUrl(_keyObj?: any): string {
  const raw = normalizeServerBaseUrl(String(process.env.SYSTEM_AI_BASE_URL || '')) || SERVER_PROVIDER_PRESETS.shopaikey;
  try {
    const u = new URL(raw);
    const ok = u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (!ok || u.username || u.password) return SERVER_PROVIDER_PRESETS.shopaikey;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return SERVER_PROVIDER_PRESETS.shopaikey;
  }
}
