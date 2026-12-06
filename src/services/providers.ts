/**
 * Cấu hình cổng AI duy nhất của ứng dụng: ShopAIKey (https://api.shopaikey.com/v1).
 */
export interface AiProvider {
  id: string;
  name: string;
  baseUrl: string;
  modelHint: string;
}

export const DEFAULT_PROVIDER_ID = 'shopaikey';
export const DEFAULT_BASE_URL = 'https://api.shopaikey.com/v1';

export const AI_PROVIDERS: AiProvider[] = [
  { id: DEFAULT_PROVIDER_ID, name: 'ShopAIKey', baseUrl: DEFAULT_BASE_URL, modelHint: 'gpt-4.1-mini, gpt-4.1-nano, gemini-3.1-flash-lite' },
];

/** Chuẩn hoá Base URL: bỏ đuôi /chat/completions và dấu "/" cuối. */
export function normalizeApiBaseUrl(input: string): string {
  return String(input || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
}

export function detectProvider(_baseUrl: string): AiProvider {
  return AI_PROVIDERS[0];
}

export function providerDisplayName(_baseUrl: string): string {
  return 'ShopAIKey';
}

export function providerExtraHeaders(_baseUrl: string): Record<string, string> {
  return {};
}
