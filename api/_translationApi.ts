/**
 * v11.13: yêu cầu API bản dịch MySQL (hosting PHP) xoá dữ liệu — dùng khi Đặt lại hệ thống / xoá tài khoản.
 * Biến môi trường Vercel: VITE_TRANSLATION_API_URL (hoặc TRANSLATION_API_URL), TRANSLATION_API_PURGE_SECRET (xoá dữ liệu)
 * và TRANSLATION_API_SERVER_SECRET (v11.18: mọi thao tác khác; chưa đặt → dùng chung khoá xoá)
 * (cùng giá trị với purge_secret trong hosting-api/config.php). Chưa cấu hình → 'skipped'.
 */
export async function purgeTranslationStore(body: { action: "purgeUser"; uid: string } | { action: "purgeAll" }): Promise<"ok" | "skipped" | "error"> {
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  const secret = String(process.env.TRANSLATION_API_PURGE_SECRET || "").trim();
  if (!/^https:\/\//.test(url) || secret.length < 32) return "skipped";
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Purge-Secret": secret },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) console.error(`[translationApi] purge ${body.action} lỗi ${r.status}`);
    return r.ok ? "ok" : "error";
  } catch (e: any) {
    console.error("[translationApi] purge lỗi:", e?.message || e);
    return "error";
  }
}

/**
 * v11.16: gọi một thao tác máy chủ của API MySQL (site.diag, site.fix…) bằng khoá bí mật.
 * Trả { ok, status, data, ms } — không ném lỗi, để trang "Kiểm tra hệ thống" luôn hiển thị được.
 */
export async function callTranslationServer(action: string, body: Record<string, unknown> = {}, timeoutMs = 20_000):
  Promise<{ ok: boolean; status: number; data: any; ms: number; configured: boolean; error?: string }> {
  const url = String(process.env.TRANSLATION_API_URL || process.env.VITE_TRANSLATION_API_URL || "").trim();
  const secret = String(process.env.TRANSLATION_API_SERVER_SECRET || process.env.TRANSLATION_API_PURGE_SECRET || "").trim();
  const t0 = Date.now();
  if (!/^https:\/\//.test(url) || secret.length < 32) return { ok: false, status: 0, data: null, ms: 0, configured: false };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Purge-Secret": secret },
      body: JSON.stringify({ action, ...body }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { data = { nonJson: text.slice(0, 200) }; }
    return { ok: r.ok, status: r.status, data, ms: Date.now() - t0, configured: true };
  } catch (e: any) {
    return { ok: false, status: 0, data: null, ms: Date.now() - t0, configured: true, error: String(e?.message || e) };
  }
}
