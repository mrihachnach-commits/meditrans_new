/**
 * v12.20: che mọi chuỗi trông giống API key / token trước khi ghi nhật ký hay hiển thị lỗi.
 * Dùng chung cho trình duyệt và máy chủ. Thà che nhầm một chuỗi dài còn hơn lộ key.
 */
const PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_\-]{10,}/g,                       // Google
  /\b(?:sk|pk|rk)[-_](?:[A-Za-z0-9]+[-_])*[A-Za-z0-9]{8,}/g, // OpenAI, OpenRouter (sk-or-v1-…), ShopAIKey, Anthropic…
  /\b(?:gsk|xai|hf|ghp|gho|glpat|ya29)[-_.][A-Za-z0-9_\-.]{8,}/g, // Groq, xAI, HuggingFace, GitHub, Google OAuth
  /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}(?:\.[A-Za-z0-9_\-]+)?/g, // JWT / Firebase ID token
  /(Bearer|Basic)\s+[A-Za-z0-9_\-.=+/]{8,}/gi,
  /((?:api[_-]?key|key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"'&,;]{6,}/gi,
  /\b[A-Za-z0-9_\-]{32,}\b/g,                       // chuỗi ngẫu nhiên rất dài
];

export function redactKeys(input: unknown): string {
  let s = typeof input === 'string' ? input : String(input ?? '');
  if (!s) return s;
  s = s.replace(PATTERNS[4], '$1 [đã ẩn]');
  s = s.replace(PATTERNS[5], '$1[đã ẩn]');
  for (const re of [PATTERNS[0], PATTERNS[1], PATTERNS[2], PATTERNS[3], PATTERNS[6]]) s = s.replace(re, '[đã ẩn]');
  // "…xxxx" / "••••xxxx" (4 ký tự cuối của key) cũng không ghi
  s = s.replace(/(?:\.\.\.|…|•{2,})[A-Za-z0-9]{3,6}\b/g, '[đã ẩn]');
  return s;
}
