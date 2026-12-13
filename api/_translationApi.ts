/**
 * v11.13: yêu cầu API bản dịch MySQL (hosting PHP) xoá dữ liệu — dùng khi Đặt lại hệ thống / xoá tài khoản.
 * Biến môi trường Vercel: VITE_TRANSLATION_API_URL (hoặc TRANSLATION_API_URL) và TRANSLATION_API_PURGE_SECRET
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
