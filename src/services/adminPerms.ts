/**
 * v12.20: Danh mục quyền của nhóm quản trị. Dùng chung cho máy chủ (lib/admin/perms.ts) và giao diện.
 * Quản trị viên chính (Level 6) luôn có mọi quyền, kể cả các mục "chỉ quản trị viên chính" không nằm trong danh mục.
 * Tài khoản Quản trị (Level 5) chưa gán nhóm = "Toàn quyền" (giữ nguyên như trước v12.20).
 */
export interface PermDef { id: string; label: string; hint: string; area: 'Người dùng' | 'Doanh thu' | 'Nội dung & hỗ trợ' | 'Vận hành' }

export const PERMS: PermDef[] = [
  { id: 'users', area: 'Người dùng', label: 'Tài khoản', hint: 'Xem danh sách, đổi Level, gói Lưu trữ, khoá / mở, mật khẩu, tạo / xoá thành viên' },
  { id: 'userkeys', area: 'Người dùng', label: 'Key người dùng', hint: 'Xem số key, xem / sao chép key của thành viên' },
  { id: 'stats', area: 'Người dùng', label: 'Thống kê dịch', hint: 'Số trang dịch, nhật ký lỗi dịch' },
  { id: 'docs', area: 'Người dùng', label: 'Nhật ký tài liệu', hint: 'Ai xem, lưu, chia sẻ, nhận tài liệu nào' },
  { id: 'upgrade', area: 'Doanh thu', label: 'Duyệt nâng hạng', hint: 'Xem và duyệt / từ chối yêu cầu chuyển khoản' },
  { id: 'settings', area: 'Doanh thu', label: 'Gói, bảng giá, khuyến mãi', hint: 'Giá, giới hạn Level 1, tài khoản nhận tiền, ra mắt & khuyến mãi' },
  { id: 'site', area: 'Nội dung & hỗ trợ', label: 'Trang web', hint: 'Bài viết, trang, bình luận, tin nhắn liên hệ' },
  { id: 'seo', area: 'Nội dung & hỗ trợ', label: 'SEO', hint: 'Điểm SEO, cài đặt SEO chung' },
  { id: 'reports', area: 'Nội dung & hỗ trợ', label: 'Báo lỗi trang', hint: 'Ảnh trang dịch lỗi, xuất ZIP' },
  { id: 'inbox', area: 'Nội dung & hỗ trợ', label: 'Hội thoại & góp ý', hint: 'Câu hỏi với trợ lý, góp ý người dùng' },
  { id: 'logs', area: 'Vận hành', label: 'Nhật ký quản trị', hint: 'Ai đã làm gì, lúc nào' },
  { id: 'system', area: 'Vận hành', label: 'Kiểm tra hệ thống', hint: 'Chẩn đoán máy chủ, dọn dữ liệu mồ côi' },
  { id: 'syskeys', area: 'Vận hành', label: 'Key hệ thống', hint: 'Thêm, sửa, bật / tắt, chia sẻ key hệ thống' },
  { id: 'syskeys_reveal', area: 'Vận hành', label: 'Xem giá trị key hệ thống', hint: 'Hiện / sao chép toàn bộ key hệ thống (mỗi lần đều ghi dấu)' },
];
export const PERM_IDS = PERMS.map(p => p.id);
export const PERM_LABEL: Record<string, string> = Object.fromEntries(PERMS.map(p => [p.id, p.label]));
/** Việc chỉ quản trị viên chính (Level 6) làm được — không giao cho nhóm */
export const PRIMARY_ONLY = [
  'Tạo / sửa / xoá nhóm quản trị và gán nhóm', 'Cấp / thu hồi quyền Quản trị (Level 5)', 'Thanh toán tự động (SePay)',
  'Cấu hình Trợ lý MedTran', 'Thông báo Telegram', 'Đặt lại toàn bộ hệ thống',
];
export const FULL_ROLE_ID = '';
export const FULL_ROLE_NAME = 'Toàn quyền';
export const cleanPerms = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.map(String).filter(p => PERM_IDS.includes(p)))] : [];
