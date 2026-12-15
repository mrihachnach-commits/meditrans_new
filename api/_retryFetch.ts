/**
 * v12.15: gọi hosting PHP (api.medtran.top) có thử lại 1 lần khi mạng chập chờn.
 * "fetch failed" thỉnh thoảng xảy ra giữa Vercel và hosting (DNS, bắt tay TLS, hosting quá tải).
 * Chỉ thử lại khi lỗi xảy ra TRƯỚC khi hosting nhận yêu cầu (kết nối/DNS/TLS), hoặc khi người gọi khẳng định
 * thao tác chỉ đọc / ghi lặp lại an toàn (idempotent) → không bao giờ ghi trùng.
 */
const CONNECT_CODES = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export const errCode = (e: any): string => String(e?.cause?.code || e?.code || e?.cause?.name || e?.name || "");

export async function fetchRetry(url: string, init: RequestInit & { timeoutMs?: number }, opts?: { safe?: boolean; label?: string }): Promise<Response> {
  const { timeoutMs = 15_000, ...rest } = init;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e: any) {
      const code = errCode(e);
      const retry = attempt === 0 && (CONNECT_CODES.has(code) || (opts?.safe && code !== "TimeoutError"));
      if (!retry) {
        (e as any).medtranCode = code;
        throw e;
      }
      console.warn(`[${opts?.label || "fetch"}] thử lại sau lỗi mạng (${code || e?.message})`);
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}
