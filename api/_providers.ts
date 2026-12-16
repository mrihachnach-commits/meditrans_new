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
  // v12.21.2: key Google AI Studio (AIza…) gọi qua cổng tương thích OpenAI của chính Google
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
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
export const isGoogleKeyValue = (v: unknown) => /^(AIza|AQ\.)/.test(String(v || '').trim());

export function resolveSystemKeyBaseUrl(keyObj: any): string {
  // v12.21.2: key Google (AIza…) luôn đi cổng Google, kể cả khi lỡ lưu nhà cung cấp khác (VD OpenAI)
  if (isGoogleKeyValue(keyObj?.value)) return SERVER_PROVIDER_PRESETS.gemini;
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

/** Nhà cung cấp suy ra từ Base URL (khi key lưu Base URL riêng) hoặc trường provider. */
export function providerOfKey(keyObj: any, base: string): string {
  let host = '';
  try { host = new URL(base).hostname.toLowerCase(); } catch { /* ignore */ }
  if (isGoogleKeyValue(keyObj?.value) || host === 'generativelanguage.googleapis.com') return 'gemini';
  if (host === 'api.openai.com') return 'openai';
  if (host === 'openrouter.ai') return 'openrouter';
  if (host.endsWith('shopaikey.com')) return 'shopaikey';
  if (host.endsWith('coarena.ai')) return 'coarena';
  if (host === 'api.deepseek.com') return 'deepseek';
  if (host === 'api.groq.com') return 'groq';
  if (host.endsWith('together.xyz')) return 'together';
  return String(keyObj?.provider || '').trim().toLowerCase();
}

const OPENAI_NATIVE = /^(gpt-|o\d|chatgpt-)/i;
const GEMINI_OK = new Set(['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest']);
const PROVIDER_FALLBACK_MODEL: Record<string, string> = {
  openai: 'gpt-4.1-mini',
  deepseek: 'deepseek-chat',
  groq: 'llama-3.3-70b-versatile',
  together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
};

/**
 * v12.20.2: kho key hệ thống có thể trộn nhiều nhà cung cấp, còn trình duyệt chỉ gửi MỘT tên model
 * (vd. gemini-3.1-flash-lite của ShopAIKey). Đổi tên model cho đúng nhà cung cấp của từng key:
 *  - OpenAI: giữ model gpt-/o-series (bỏ tiền tố "openai/"), model khác → gpt-4.1-mini (bản nhỏ "nano" giữ nano)
 *  - OpenRouter: thêm tiền tố hãng nếu thiếu (openai/…, google/…, anthropic/…)
 *  - DeepSeek / Groq / Together: model riêng của họ
 *  - ShopAIKey / Coarena / tuỳ chỉnh: giữ nguyên
 */
export function modelForProvider(provider: string, model: string): string {
  const m = String(model || '').trim();
  const bare = m.split('/').pop() || m;
  switch (provider) {
    case 'gemini': return GEMINI_OK.has(bare) ? bare : 'gemini-3.1-flash-lite';
    case 'openai':
      if (OPENAI_NATIVE.test(bare)) return bare;
      return /nano|lite/i.test(bare) ? 'gpt-4.1-nano' : PROVIDER_FALLBACK_MODEL.openai;
    case 'openrouter':
      if (m.includes('/')) return m;
      if (OPENAI_NATIVE.test(bare)) return `openai/${bare}`;
      if (/^gemini/i.test(bare)) return `google/${bare}`;
      if (/^claude/i.test(bare)) return `anthropic/${bare}`;
      return m;
    case 'deepseek': return /^deepseek/i.test(bare) ? bare : PROVIDER_FALLBACK_MODEL.deepseek;
    case 'groq': return PROVIDER_FALLBACK_MODEL.groq;
    case 'together': return m.includes('/') ? m : PROVIDER_FALLBACK_MODEL.together;
    default: return m;
  }
}
export const isOpenAIReasoningModel = (model: string) => /^(gpt-5|gpt-6|o\d)/i.test(String(model).split('/').pop() || '');
