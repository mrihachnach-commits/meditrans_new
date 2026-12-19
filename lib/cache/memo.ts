/**
 * v19.7: bộ nhớ đệm ngắn hạn trong máy chủ (mỗi phiên bản hàm Vercel giữ riêng, mất khi hàm "nguội").
 *
 * Firestore gói Spark chỉ cho 50.000 lượt đọc mỗi ngày. Những tài liệu cấu hình ít khi đổi (bật/tắt MB, SePay, tài khoản
 * MB đã mã hoá, danh sách key hệ thống…) trước đây bị đọc lại ở MỌI lần gọi: trạm hỏi việc mỗi 30 giây, trang khách
 * hỏi mỗi 20 giây, mỗi trang dịch một lần. Giữ kết quả vài chục giây trong bộ nhớ là đủ bớt phần lớn lượt đọc.
 *
 * - Hai lời gọi cùng lúc dùng chung một lần đọc.
 * - Lỗi không được giữ lại (lần sau đọc lại).
 * - Máy chủ tự ghi thay đổi thì gọi forget() để máy này thấy ngay; máy chủ khác thấy sau tối đa ttl.
 * - Khi chạy với Firestore giả lập (kiểm thử) thì tắt, trừ khi kiểm thử tự bật bằng setMemoEnabled(true).
 */
type Entry = { at: number; v?: any; p?: Promise<any> };
const store = new Map<string, Entry>();
let enabled = !process.env.FIRESTORE_EMULATOR_HOST;

export function setMemoEnabled(on: boolean) { enabled = on; store.clear(); }
export const memoEnabled = () => enabled;

export async function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  if (!enabled) return fn();
  const now = Date.now();
  const e = store.get(key);
  if (e && "v" in e && now - e.at < ttlMs) return e.v as T;
  if (e?.p) return e.p as Promise<T>;
  const p = fn().then(v => { store.set(key, { at: Date.now(), v }); return v; }, err => { store.delete(key); throw err; });
  store.set(key, { ...(e && "v" in e ? { v: e.v, at: e.at } : { at: 0 }), p });
  return p;
}

/** Bỏ các mục có tên bắt đầu bằng prefix (không truyền → bỏ hết) */
export function forget(prefix = "") {
  for (const k of [...store.keys()]) if (k.startsWith(prefix)) store.delete(k);
}
