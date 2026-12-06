/**
 * Lớp nhà cung cấp AI (provider) — mọi hệ thống tương thích chuẩn OpenAI (/chat/completions)
 * đều dùng chung một đường gọi: chỉ khác Base URL, model gợi ý và vài header riêng.
 * - OpenAI: mặc định trung tính khi người dùng chưa cấu hình (OpenAI là nhà cung cấp phổ biến nhất).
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

export const DEFAULT_PROVIDER_ID = 'openai';
export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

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

/**
 * Một số API tương thích OpenAI không cho gọi trực tiếp từ trình duyệt (không có CORS cho
 * trang web) hoặc không đọc được ảnh (model text-only). Các trường hợp này phải nhận rõ
 * nguyên nhân và cách xử lý thay vì báo \"lỗi mạng\" chung chung.
 * - OpenAI chính thức có CORS header nhưng chặn gọi từ trình duyệt bằng khóa API của
 *   người dùng cuối (chính sách của OpenAI) nếu trình duyệt không có sẵn origin hợp lệ;
 *   vẫn thử gọi trực tiếp được nhưng dễ bị chặn bởi CSP/waf của họ → khuyến khích qua
 *   proxy riêng hoặc key hệ thống phía máy chủ.
 * - DeepSeek: CORS * nhưng cần token hợp lệ; Gọi từ trình duyệt hoạt động bình thường
 *   nếu key đúng và Base URL đúng. Lỗi thường là key sai hoặc model không hỗ trợ ảnh.
 */
export interface ProviderCapability {
  /** Host có hỗ trợ CORS cho gọi từ trình duyệt không */
  browserCors: boolean;
  /** Model mặc định có đọc được ảnh (vision) không — bản dịch trang dùng ảnh cần vision */
  visionDefault: boolean;
  note?: string;
}

const CAP_BY_HOST: Record<string, ProviderCapability> = {
  'api.deepseek.com':      { browserCors: true,  visionDefault: false, note: 'DeepSeek (deepseek-chat/reasoner) là model chữ — không đọc được ảnh trang PDF. Dịch thường (text PDF / OCR sẵn) dùng bình thường; dịch từ ảnh cần model vision hoặc đi qua OCR trước.' },
  'api.openai.com':        { browserCors: true,  visionDefault: true,  note: 'OpenAI chặn gọi API bằng key người dùng từ trình duyệt ở một số tài khoản/khu vực; nên dùng qua proxy riêng hoặc key hệ thống.' },
  'api.groq.com':          { browserCors: true,  visionDefault: false, note: 'Groq: model chữ mặc định không đọc ảnh; một số model vision (llama-3.2-11b-vision-preview...) tùy tài khoản.' },
  'api.together.xyz':      { browserCors: true,  visionDefault: false, note: 'Together: tùy model có vision hay không; model chữ không đọc được ảnh.' },
  'openrouter.ai':         { browserCors: true,  visionDefault: true,  note: 'OpenRouter: chọn model có vision (vd. google/gemini-2.5-flash-lite, openai/gpt-4.1-mini) nếu dịch từ ảnh.' },
  'coarena.ai':            { browserCors: true,  visionDefault: true },
  'api.shopaikey.com':     { browserCors: true,  visionDefault: true },
  'api.mistral.ai':        { browserCors: false, visionDefault: false, note: 'Mistral không bật CORS cho trình duyệt — cần proxy phía máy chủ (key hệ thống) hoặc Base URL qua proxy CORS.' },
  'api.cohere.com':        { browserCors: true,  visionDefault: false },
  'api.x.ai':              { browserCors: false, visionDefault: true,  note: 'xAI không bật CORS cho trình duyệt — cần proxy phía máy chủ (key hệ thống).' },
};

export function providerCapability(baseUrl: string): ProviderCapability {
  const host = providerHost(baseUrl);
  return CAP_BY_HOST[host] || { browserCors: true, visionDefault: true };
}

/** Tên model có vẻ là model chữ-thuần (không đọc được ảnh) theo quy ước đặt tên phổ biến. */
export function looksTextOnlyModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  if (!m) return false;
  if (/(vision|vl-|-vl\b|multimodal|omni|gpt-4o|gpt-4.1|gpt-5|claude|gemini|llava|pixtral|qwen.*vl|internvl)/i.test(m)) return false;
  return /(^|\/)deepseek-(chat|reasoner|coder)|deepseek-vl|llama-3.*(70b|8b)-instruct|mixtral|mistral-(large|medium|small)|command-r|qwen[23]-\d+b-instruct|kimi-k2|glm-4|chatglm/i.test(m);
}
