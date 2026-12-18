/**
 * v12.23: thêm quyền 'revenue' (Báo cáo doanh thu) và 'delete' (Được xoá dữ liệu). Nhóm không có 'delete' chỉ thêm và sửa.
 * v12.20: Danh mục quyền của nhóm quản trị. Dùng chung cho máy chủ (lib/admin/perms.ts) và giao diện.
 * Quản trị viên chính (Level 6) luôn có mọi quyền, kể cả các mục "chỉ quản trị viên chính" không nằm trong danh mục.
 * Tài khoản Quản trị (Level 5) chưa gán nhóm = "Toàn quyền" (giữ nguyên như trước v12.20).
 */
export interface PermDef { id: string; label: string; hint: string; area: 'Người dùng' | 'Doanh thu' | 'Nội dung & hỗ trợ' | 'Vận hành' }

export const PERMS: PermDef[] = [
  { id: 'users', area: 'Người dùng', label: 'Tài khoản', hint: 'Xem danh sách, đổi Level, gói Lưu trữ, khoá / mở, mật khẩu, tạo / xoá thành viên' },
  { id: 'userkeys', area: 'Người dùng', label: 'Key người dùng', hint: 'Xem số key, xem / sao chép key của thành viên' },
  { id: 'stats', area: 'Người dùng', label: 'Thống kê dịch', hint: 'Số trang dịch, nhật ký lỗi dịch' },
  { id: 'docs', area: 'Người dùng', label: 'Nhật ký tài liệu & tài liệu người dùng', hint: 'Nhật ký → Tài liệu: ai xem, lưu, chia sẻ tài liệu nào; mở tài liệu, bản dịch của thành viên để hỗ trợ' },
  { id: 'upgrade', area: 'Doanh thu', label: 'Duyệt yêu cầu', hint: 'Yêu cầu → Nâng hạng và Hỗ trợ lấy key: duyệt / từ chối chuyển khoản. Kèm Thêm trang dịch thử' },
  { id: 'settings', area: 'Doanh thu', label: 'Gói, bảng giá, khuyến mãi', hint: 'Giá, giới hạn Level 1, ra mắt & khuyến mãi, mã khuyến mại (tài khoản nhận tiền chỉ Quản trị viên chính đổi)' },
  { id: 'revenue', area: 'Doanh thu', label: 'Báo cáo doanh thu', hint: 'Doanh thu theo ngày / tháng / gói, giao dịch, tiền về chưa khớp, tài khoản trả phí, xuất CSV (chỉ xem)' },
  { id: 'site', area: 'Nội dung & hỗ trợ', label: 'Trang web', hint: 'Bài viết, trang, bình luận, tin nhắn liên hệ' },
  { id: 'seo', area: 'Nội dung & hỗ trợ', label: 'SEO', hint: 'Điểm SEO, cài đặt SEO chung' },
  { id: 'reports', area: 'Nội dung & hỗ trợ', label: 'Báo lỗi trang', hint: 'Ảnh trang dịch lỗi, xuất ZIP' },
  { id: 'inbox', area: 'Nội dung & hỗ trợ', label: 'Hội thoại & góp ý', hint: 'Câu hỏi với trợ lý, góp ý người dùng' },
  { id: 'logs', area: 'Vận hành', label: 'Nhật ký quản trị', hint: 'Nhật ký → Quản trị: ai đã làm gì, lúc nào' },
  { id: 'system', area: 'Vận hành', label: 'Kiểm tra hệ thống', hint: 'Chẩn đoán máy chủ, dọn dữ liệu mồ côi' },
  { id: 'syskeys', area: 'Vận hành', label: 'Key hệ thống', hint: 'Kho key share và Kho key cấp: thêm, sửa, bật / tắt, chia sẻ key, cấp key cho người' },
  { id: 'syskeys_reveal', area: 'Vận hành', label: 'Xem giá trị key share', hint: 'Hiện / sao chép toàn bộ key trong Kho key share (mỗi lần đều ghi dấu)' },
  { id: 'delete', area: 'Vận hành', label: 'Được xoá dữ liệu', hint: 'Xoá tài khoản, key, bình luận, tin nhắn, hội thoại, góp ý, báo lỗi, tài liệu. Không có quyền này thì chỉ thêm và sửa' },
];
export const PERM_IDS = PERMS.map(p => p.id);
/** v14: chỉ không cho chặn Quản trị viên chính hoặc tài khoản ĐANG là Quản trị (xét vai trò hiện tại, không theo danh sách email cũ). '' = được chặn */
export const blockRefusal = (t: { role?: string } | undefined, isPrimary: boolean): string =>
  isPrimary ? 'Không thể chặn Quản trị viên chính.'
  : (t?.role === 'admin' || t?.role === 'deputy') ? 'Tài khoản đang là Quản trị. Hãy đổi vai trò về Thành viên rồi mới chặn.' : '';
export const PERM_LABEL: Record<string, string> = Object.fromEntries(PERMS.map(p => [p.id, p.label]));
/** Việc chỉ quản trị viên chính (Level 6) làm được — không giao cho nhóm */
export const PRIMARY_ONLY = [
  'Tạo / sửa / xoá nhóm quản trị và gán nhóm', 'Cấp / thu hồi quyền Quản trị (Level 5)', 'Ngân hàng tự động (MB Bank, SePay)',
  'Đổi tài khoản nhận tiền (ngân hàng, số tài khoản, mã QR)', 'Cấu hình Trợ lý MedTran', 'Thông báo Telegram', 'Đặt lại toàn bộ hệ thống',
];
export const FULL_ROLE_ID = '';
export const FULL_ROLE_NAME = 'Toàn quyền';
export const cleanPerms = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.map(String).filter(p => PERM_IDS.includes(p)))] : [];

/** v12.23: 4 nhóm mẫu theo yêu cầu. Thứ tự quyền không quan trọng. */
export const ROLE_PRESETS: Array<{ name: string; desc: string; perms: string[] }> = [
  { name: 'Tài khoản & dịch thuật', desc: 'Nâng cấp Level, duyệt Yêu cầu, thống kê và báo lỗi dịch, trả lời góp ý. Không xem key và tài liệu của thành viên, không xoá.', perms: ['users', 'upgrade', 'stats', 'reports', 'inbox'] },
  { name: 'SEO & bài viết', desc: 'Bài viết, trang, bình luận, tin nhắn liên hệ, SEO. Không xoá.', perms: ['site', 'seo'] },
  { name: 'Doanh thu', desc: 'Chỉ xem báo cáo doanh thu, giao dịch và tài khoản trả phí, xuất CSV.', perms: ['revenue'] },
  { name: 'Quản trị chung', desc: 'Mọi chức năng trên và vận hành. Chỉ thêm và sửa, không xoá. Dưới Level 5 Toàn quyền và Level 6.', perms: PERM_IDS.filter(p => p !== 'delete' && p !== 'syskeys_reveal') },
];
