# Tạo 4 bot Telegram cho MedTran (5 phút mỗi bot)

Không tạo bot nào thì MedTran vẫn gửi mọi tin qua bot chính như trước. Tạo bot nào thì tin loại đó chuyển sang bot đó.

| Tên hiển thị | Username gợi ý | Nhận tin |
|---|---|---|
| MeT Tiền về | MedTranTienVeBot | tiền vào, kết quả khớp đơn |
| MeT Duyệt đơn | MedTranDuyetDonBot | đơn chờ duyệt, nút Duyệt / Từ chối; xin thêm trang dịch thử, nút +5/+10/+20/+50, Số khác, Từ chối |
| MeT Hệ thống | MedTranHeThongBot | trạm MB, kho key, báo cáo ngày, /tram |
| MeT Chuyên môn | MedTranChuyenMonBot | tài khoản, dịch thuật, việc khác |

1. Mở Telegram, tìm **@BotFather** (có dấu tích xanh), bấm **Start**.
2. Gõ `/newbot`. Khi được hỏi tên, gõ tên hiển thị, ví dụ **MeT Tiền về**.
3. Khi được hỏi username, gõ tên không dấu kết thúc bằng **bot**, ví dụ **MedTranTienVeBot**. Nếu báo trùng, thêm số: MedTranTienVe2Bot.
4. BotFather gửi lại một mã dạng `123456789:AA…`. Mở MedTran → **Quản trị → Thông báo Telegram → 4 bot riêng theo việc**, mở bot tương ứng, dán vào ô **Mã bot**, bấm **Lưu**. Mã này như mật khẩu: không gửi cho ai, kể cả qua tin nhắn.
5. Làm lại cho 3 bot còn lại.
6. Thêm người nhận: mỗi người bấm liên kết bot và nhắn **/start** kèm mã liên kết hiện trong trang; với nhóm, thêm bot vào nhóm rồi nhắn mã trong nhóm. Bấm **Chấp nhận** trong trang. Ai được bấm Duyệt / Từ chối thì đánh dấu ô **Được duyệt**.
7. Bấm **Gửi tin thử**. Muốn tên và mô tả bot theo mẫu MeT thì bấm **Đặt tên hiển thị**.

Máy chủ cần biến **BANK_SECRET** (ít nhất 24 ký tự) ở Vercel để mã hoá mã bot. Nếu thiếu, trang sẽ báo khi bấm Lưu.
