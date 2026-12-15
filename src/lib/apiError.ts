/**
 * v12.13: đọc phản hồi API và đưa ra thông báo lỗi dễ hiểu. Khi máy chủ không trả JSON (Vercel báo lỗi khởi động,
 * tường lửa / chống bot chặn, hết thời gian) thì nói rõ nguyên nhân thay vì chỉ "Lỗi 500".
 */
export async function readApiJson(r: Response): Promise<any> {
  const text = await r.text().catch(() => '');
  let j: any = null;
  try { j = text ? JSON.parse(text) : {}; } catch { j = null; }
  if (r.ok && j) return j;
  if (j?.error) throw new Error(String(j.error));
  const t = text.slice(0, 400);
  let why = `Lỗi ${r.status}`;
  if (/FUNCTION_INVOCATION_FAILED|FUNCTION_INVOCATION_TIMEOUT/i.test(t)) why += /TIMEOUT/i.test(t) ? ': máy chủ xử lý quá lâu (hết thời gian)' : ': chức năng máy chủ bị lỗi khi chạy (xem Vercel → Logs)';
  else if (r.status === 403 || r.status === 429) why += ': yêu cầu bị chặn (tường lửa / chống bot hoặc gửi quá nhiều lần)';
  else if (r.status === 502 || r.status === 503 || r.status === 504) why += ': máy chủ tạm không phản hồi, thử lại sau ít phút';
  else if (/<html/i.test(t)) why += ': máy chủ trả về trang HTML thay vì dữ liệu (có thể bị chặn hoặc cấu hình sai)';
  else if (!r.ok && t) why += `: ${t.replace(/\s+/g, ' ').slice(0, 120)}`;
  throw new Error(why);
}
