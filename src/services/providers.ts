/**
 * Lớp nhà cung cấp AI (provider) — mọi hệ thống tương thích chuẩn OpenAI (/chat/completions)
 * đều dùng chung một đường gọi: chỉ khác Base URL, model gợi ý và vài header riêng.
 * - ShopAIKey: proxy mặc định của ứng dụng (key hệ thống máy chủ cũng dùng hệ thống này).
 * - OpenRouter: gộp nhiều nhà cung cấp; model dạng vendor/model (vd. openai/gpt-4.1-mini).
 *   Nên gửi HTTP-Referer + X-Title để được ghi nhận nguồn gọi.
 * - Coarena (coarena.ai): một key gọi nhiều model (Claude/Gemini/GPT/DeepSeek...), base OpenAI https://coarena.ai/api/v1.
 * - DeepSeek, Groq, Together... hoặc bất kỳ Base URL tương thích OpenAI nào khác dùng "Tuỳ chỉnh" hoặc nhập thẳng Base URL.
 */
export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  /** Ví dụ tên model hay dùng với nhà cung cấp này (chỉ để gợi ý trong Cài đặt). */
  modelHint: string;
}

export const AI_PROVIDERS: AiProvider[] = [
  { id: 'shopaikey', name: 'ShopAIKey', baseUrl: 'https://api.shopaikey.com/v1', modelHint: 'gpt-4.1-mini, gpt-4.1-nano, gemini-3.1-flash-lite' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', modelHint: 'openai/gpt-4.1-mini, google/gemini-2.5-flash-lite, anthropic/claude-sonnet-4.5' },
  { id: 'coarena', name: 'Coarena', baseUrl: 'https://coarena.ai/api/v1', modelHint: 'gpt-6-luna, claude-sonnet-5-5, gemini-3-8-flash, deepseek-v4-1-flash-1017 (danh sách tại coarena.ai/docs)' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelHint: 'gpt-4.1-mini, gpt-4.1-nano, gpt-4o-mini' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', modelHint: 'deepseek-chat, deepseek-reasoner' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', modelHint: 'llama-3.3-70b-versatile, qwen-qwq-32b, kimi-k2-instruct' },
  { id: 'together', name: 'Together AI', baseUrl: 'https://api.together.xyz/v1', modelHint: 'meta-llama/Llama-3.3-70B-Instruct-Turbo, Qwen/Qwen2.5-72B-Instruct-Turbo' },
  { id: 'custom', name: 'Tuỳ chỉnh', baseUrl: '', modelHint: 'Bất kỳ API tương thích OpenAI nào (vd. Cohere, Mistral, xAI, proxy riêng...)' },
];

export const DEFAULT_PROVIDER_ID = 'shopaikey';
export const DEFAULT_BASE_URL = 'https://api.shopaikey.com/v1';

const HOST_TO_PROVIDER: Record<string, string> = {
  'api.shopaikey.com': 'shopaikey',
  'openrouter.ai': 'openrouter',
  'coarena.ai': 'coarena',
  'api.openai.com': 'openai',
  'api.deepseek.com': 'deepseek',
  'api.groq.com': 'groq',
  'api.together.xyz': 'together',
};

export function providerHost(baseUrl: string): string {
  try { return new URL(baseUrl).hostname.toLowerCase(); } catch { return ''; }
}

/** Chuẩn hoá Base URL: bỏ đuôi /chat/completions và dấu "/" cuối để nối thêm endpoint cho nhất quán. */
export function normalizeApiBaseUrl(input: string): string {
  return String(input || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
}

export function detectProvider(baseUrl: string): AiProvider {
  const host = providerHost(baseUrl);
  const id = HOST_TO_PROVIDER[host];
  return AI_PROVIDERS.find(p => p.id === id) || AI_PROVIDERS[AI_PROVIDERS.length - 1];
}

export function providerDisplayName(baseUrl: string): string {
  return detectProvider(baseUrl).name;
}

/** Header riêng theo nhà cung cấp. OpenRouter khuyến nghị gửi HTTP-Referer + X-Title. */
export function providerExtraHeaders(baseUrl: string): Record<string, string> {
  const host = providerHost(baseUrl);
  if (host === 'openrouter.ai') {
    const referer = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://medi-trans-ai.vercel.app';
    return { 'HTTP-Referer': referer, 'X-Title': 'MediTrans AI' };
  }
  return {};
}
