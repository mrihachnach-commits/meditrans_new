import { isSafeBaseUrl } from "./_safeUrl.js";
/**
 * Preset nhà cung cấp phía MÁY CHỦ (bản sao tối thiểu của src/services/providers.ts,
 * để api/ai/chat không phải nhập module trình duyệt). Mỗi key hệ thống PHẢI thuộc một
 * nhà cung cấp cụ thể: Base URL hiệu lực = Base URL lưu trên key, trống thì preset theo
 * provider đã chọn, trống nữa mới tới biến môi trường SYSTEM_AI_BASE_URL (nếu admin có đặt).
 * Không còn mặc định cứng một nhà cung cấp nào — key không phân loại được sẽ bị bỏ qua
 * (và báo rõ trong log) thay vì âm thầm đi qua một cổng mặc định.
 */
export const SERVER_PROVIDER_PRESETS: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  coarena: 'https://coarena.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  shopaikey: 'https://api.shopaikey.com/v1',
  deepseek: 'https://api.deepseek.com',
  groq: 'https://api.groq.com/openai/v1',
  together: 'https://api.together.xyz/v1',
};

export function normalizeServerBaseUrl(input: string): string {
  return String(input || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
}

/** Base URL máy chủ có chấp nhận cho key này không (https, hoặc localhost khi chạy thử). */
export function resolveSystemKeyBaseUrl(keyObj: any): string {
  // v11.8: Base URL lưu trên tài liệu key phải là https công khai (chống SSRF); localhost chỉ chấp nhận từ biến môi trường
  let fromKey = normalizeServerBaseUrl(String(keyObj?.baseUrl || ''));
  if (fromKey && !isSafeBaseUrl(fromKey)) fromKey = '';
  const fromProvider = SERVER_PROVIDER_PRESETS[String(keyObj?.provider || '').trim().toLowerCase()] || '';
  const fromEnv = normalizeServerBaseUrl(String(process.env.SYSTEM_AI_BASE_URL || ''));
  const raw = fromKey || fromProvider || fromEnv;
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const ok = u.protocol === 'https:' || (raw === fromEnv && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
    if (!ok || u.username || u.password) return '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}
