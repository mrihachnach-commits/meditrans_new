# MedTran v19.6 (19/12/2026): duyệt xin thêm trang dịch thử ngay trên Telegram

Tin **🧪 Xin thêm trang dịch thử** (ở bot MeT Duyệt đơn, hoặc bot chính nếu chưa tách bot) giờ có nút ngay trong tin:

| Nút | Làm gì |
|---|---|
| **+5 trang, +10, +20, +50** | hiện bước **Xác nhận thêm N trang** / **Huỷ** (tránh bấm nhầm) |
| **✏️ Số khác** | bot gửi tin "Nhập số trang"; bạn **trả lời tin đó** bằng một số (1–100), bot hiện bước xác nhận |
| **❌ Từ chối** | chọn một trong 3 lý do có sẵn (giống trang quản trị); người dùng thấy lý do ở chuông thông báo |

- Chỉ người nhận được đánh dấu **Được duyệt** mới thấy và bấm được nút. Trong nhóm, chỉ người đã nhắn /start mới bấm được. Ô "Số khác" chỉ nhận trả lời của **chính người đã bấm**, trong 15 phút.
- Một lần cấp tối đa **100 trang**; tổng trang thêm cho một tài khoản tối đa **500** (như trên web). Nút vượt giới hạn tự ẩn.
- Duyệt xong: cộng trang cho riêng tài khoản đó, báo người dùng ở chuông, ghi lịch sử tài khoản và nhật ký quản trị (ghi "Telegram: tên người bấm"), sửa tin ở **mọi người nhận** thành "Đã thêm N trang" hoặc "Đã từ chối", bỏ nút, kèm tên người bấm và giờ.
- Bấm hai lần, hai người bấm cùng lúc, hay bấm nút trên tin của lần xin cũ: không cộng thêm, bot báo "đã được xử lý" hoặc "thuộc một lần xin trước đó".
- Duyệt trên trang quản trị (web) cũng sửa các tin Telegram đó, bỏ nút.

Bản này gồm cả v19.4 (lưu ảnh QR, giao diện điện thoại, 4 bot MeT) và v19.5 (bỏ ô trắng quanh logo ở tab).

## Kiểm thử

Máy chủ 49 nhóm (thêm 3 nhóm cho xin thêm trang trên Telegram), giao diện 21, dấu trang 7; tsc và build sạch.

## Cập nhật

Thay mã nguồn, đẩy lên GitHub. Không có biến môi trường mới, không cần cập nhật máy trạm. Nếu dùng bot riêng, có thể bấm **Đặt tên hiển thị** ở MeT Duyệt đơn một lần để mô tả bot ghi thêm phần xin trang.
