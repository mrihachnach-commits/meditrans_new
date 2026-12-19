import { memo, forget } from "../cache/memo.js";

/**
 * v19.7: danh sách key hệ thống đang bật, đọc qua bộ nhớ đệm.
 * Trước đây MỖI trang dịch (api/ai/chat) và MỖI lần trình duyệt hỏi trạng thái kho key (api/ai/status: lúc mở web,
 * mỗi 5 phút, mỗi lần quay lại thẻ) đều đọc lại toàn bộ key đang bật → K lượt đọc mỗi lần (K = số key).
 *
 * Cách làm: một tài liệu nhỏ appConfig/systemKeysVer ghi "số phiên bản" mỗi khi quản trị sửa key.
 * Máy chủ đọc số phiên bản tối đa 1 lần/phút (1 lượt đọc); chỉ khi số đổi mới đọc lại cả danh sách key.
 * → Quản trị thêm / bật / tắt / sửa key: máy chủ đó thấy ngay, máy chủ khác chậm nhất 60 giây.
 * Danh sách chỉ nằm trong bộ nhớ máy chủ, không trả về trình duyệt.
 */
export const SYSTEM_KEYS_TTL_MS = 60_000;       // hỏi số phiên bản
const SYSTEM_KEYS_LIST_TTL_MS = 30 * 60_000;    // giữ danh sách tối đa 30 phút dù số phiên bản không đổi

const verRef = (db: any) => db.collection("appConfig").doc("systemKeysVer");

export async function activeSystemKeys(db: any): Promise<any[]> {
  const ver = await memo("keys:ver", SYSTEM_KEYS_TTL_MS, async () => {
    const s = await verRef(db).get().catch(() => null);
    return Number(s?.exists ? s.data()?.v : 0) || 0;
  });
  return memo(`keys:list:${ver}`, SYSTEM_KEYS_LIST_TTL_MS, async () => {
    forget("keys:list:"); // bỏ danh sách của số phiên bản cũ
    const snap = await db.collection("systemShopAiKeys").where("isActive", "==", true).get();
    return snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
  });
}
export const forgetSystemKeys = () => forget("keys:");
/** Gọi sau mỗi lần quản trị sửa key: máy chủ khác đọc lại danh sách ở lần hỏi số phiên bản kế tiếp */
export async function bumpSystemKeysVersion(db: any) {
  forgetSystemKeys();
  await verRef(db).set({ v: Date.now() }).catch(() => {});
}
