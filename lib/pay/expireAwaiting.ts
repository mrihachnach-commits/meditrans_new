import { FieldValue } from "firebase-admin/firestore";

/**
 * v19.7: tự đóng đơn "chưa báo chuyển khoản" (awaiting) để quá 24 giờ mà chưa có tiền về.
 *
 * Mỗi lần khách mở màn chuyển khoản là có một đơn awaiting (mã chuyển khoản tạo sẵn). Trước v19.7 các đơn này nằm mãi,
 * mà trạm MB (hỏi mỗi 30 giây) và trang Tổng quan (làm mới mỗi 30 giây) đều đọc lại TẤT CẢ đơn awaiting ở mỗi lần
 * → lượt đọc Firestore tăng theo số đơn cũ. Đóng chúng đi thì mỗi lần chỉ còn đọc vài đơn mới.
 *
 * An toàn: đơn đã đóng vẫn nhận tiền theo mã (bankCore.findRequest mở lại đơn "closed"); khách mở lại cùng gói thì
 * dùng lại mã cũ (events.ts). Giống nút "Dọn" ở Quản trị → Yêu cầu nâng cấp, chỉ là tự chạy và mốc 24 giờ.
 */
export const AWAITING_EXPIRE_MS = 24 * 3600_000;
export const AUTO_CLOSE_REASON = "Tự đóng: chưa báo chuyển khoản sau 24 giờ (khách mở lại vẫn dùng mã cũ, tiền về theo mã vẫn nhận)";

const ms = (v: any) => (v?.toMillis ? v.toMillis() : typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) || 0 : 0);

export const isStaleAwaiting = (x: any, now = Date.now()) => {
  if (x?.status !== "awaiting" || Number(x?.paidAmount) > 0) return false;
  const t = ms(x.updatedAt) || ms(x.createdAt);
  return t > 0 && now - t > AWAITING_EXPIRE_MS;
};

/** Đóng các đơn awaiting quá hạn trong danh sách vừa đọc; trả id các đơn đã đóng. Không ném lỗi. */
export async function closeStaleAwaiting(db: any, docs: any[], now = Date.now()): Promise<Set<string>> {
  const stale = docs.filter((d: any) => isStaleAwaiting(d.data?.() || {}, now));
  const done = new Set<string>();
  for (let i = 0; i < stale.length; i += 400) {
    const part = stale.slice(i, i + 400);
    try {
      const batch = db.batch();
      for (const d of part) batch.update(d.ref, { status: "closed", closedBy: "system", closedAt: FieldValue.serverTimestamp(), closedReason: AUTO_CLOSE_REASON });
      await batch.commit();
      for (const d of part) done.add(d.id);
    } catch (e: any) { console.warn("[expireAwaiting]", e?.message || e); break; }
  }
  return done;
}
