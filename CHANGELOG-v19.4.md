# MedTran v19.4 (19/12/2026): lưu ảnh QR, giao diện điện thoại, 4 bot Telegram, tin "Tiền về"

## 1. Lưu ảnh QR ở bước chuyển khoản

- Dưới mã QR (đơn nâng cấp MT… và đơn lấy key MK…) có nút **Lưu ảnh QR**.
- Ảnh tải về là một tấm gọn: tiêu đề "MedTran · Chuyển khoản", mã QR, số tiền, **Nội dung: mã chuyển khoản**, gói và thời hạn. Tên tệp `MedTran-QR-<mã>.png`.
- iPhone/iPad (Safari): bấm nút mở bảng chia sẻ, chọn **Lưu hình ảnh** để vào Ảnh. Máy tính và Android: tải tệp về thẳng. Máy không hỗ trợ cả hai: mở ảnh ở thẻ mới để nhấn giữ và lưu.
- Ảnh QR lấy qua máy chủ MedTran (`/api/site?qr=1`), chỉ nhận số tiền hợp lệ và mã đúng dạng, chỉ lấy ảnh từ img.vietqr.io theo tài khoản đã cấu hình. Không có số tài khoản nào nằm trong mã trình duyệt.

## 2. Giao diện điện thoại (375–430px), máy tính bảng, máy tính

- **Đầu trang Quản trị**: tiêu đề một dòng, phụ đề ẩn trên điện thoại, nút Tổng quan chỉ còn biểu tượng, các thẻ con chia đều không tràn.
- **Quản lý tài khoản** (thẻ người dùng làm lại trên điện thoại):
  - hàng 1: ảnh đại diện, tên, email, nhãn Level;
  - hàng 2: chip hạn dùng (bấm để gia hạn), số key, lưu trữ, trang/tháng;
  - hàng 3: vai trò, Level −/+, Lịch sử và menu **…** (gửi email đổi mật khẩu, đổi mật khẩu trực tiếp, chặn/bỏ chặn, xoá, ngày tạo).
  - Bộ lọc gọn một hàng: tìm kiếm, lọc lưu trữ, làm mới, thêm người dùng. Hàng Level L1–L4 kéo ngang.
  - Máy tính bảng và máy tính giữ bảng như cũ.
- **Cài đặt → Tài khoản**: tên, nút Quản trị và Đăng xuất nằm một hàng; tên dài tự cắt; dưới 400px nút Đăng xuất chỉ còn biểu tượng.
- Ô mã khuyến mại ở cửa sổ nâng cấp không còn xuống dòng lệch.
- Báo cáo doanh thu: máy chủ trả thiếu mục thì báo "Báo cáo doanh thu chưa đầy đủ, bạn bấm Làm mới", không còn sập cả trang Quản trị.

## 3. Đổi tên

- "Ra mắt & khuyến mại" → **"Thông báo & khuyến mại"**.

## 4. Tin "Tiền về" cho mọi giao dịch

- Mỗi khoản tiền vào (SePay hoặc MB qua trạm) có một tin **💰 Tiền về**: số tiền, nguồn (MB, ngân hàng qua SePay, tên trạm), nội dung chuyển khoản, giờ, mã đơn khớp và kết quả (đã duyệt / chờ duyệt tay / không khớp đơn nào / đã xử lý trước đó / lỗi).
- Giao dịch **không khớp đơn** vẫn được báo nếu nội dung có mã MT…/MK… hoặc số tiền trùng một đơn đang chờ. Chuyển khoản cá nhân vào MB không có mã và không trùng tiền đơn nào thì không báo, để giữ riêng tư.
- Không bao giờ hiện đủ số tài khoản hay mã trạm.

## 5. Thứ tự tin

- Đơn lấy key cuối cùng trong kho: tin **Đã duyệt** đi trước, tin **Kho key cấp đã hết key trống** đi sau.

## 6. Bốn bot Telegram

| Bot | Nhận tin |
|---|---|
| **MeT Tiền về** | từng khoản tiền vào và kết quả khớp đơn |
| **MeT Duyệt đơn** | đơn nâng cấp, đơn lấy key, kết quả duyệt, dùng thử; có nút Duyệt / Từ chối |
| **MeT Hệ thống** | trạm MB, kho key, báo cáo ngày; lệnh /tram |
| **MeT Chuyên môn** | tài khoản mới, xoá tài khoản, dịch thuật và các việc còn lại |

- Mỗi bot có **nhiều người nhận** (người hoặc nhóm). Thêm người: họ nhắn /start kèm mã liên kết, quản trị bấm **Chấp nhận**. Ô **Được duyệt** quyết định ai bấm được Duyệt / Từ chối.
- Một người duyệt xong thì tin ở mọi người nhận khác được sửa thành "Đã duyệt bởi …", bỏ nút, không duyệt trùng.
- Bot nào chưa có mã hoặc chưa có người nhận: tin của nó vẫn đi qua **bot chính** như trước. Xoá mã bot → tin quay về bot chính.
- Mã bot dán ở **Quản trị → Thông báo Telegram**, máy chủ mã hoá bằng BANK_SECRET, không bao giờ gửi lại trình duyệt, không ghi nhật ký. Mỗi bot có webhook và mã bí mật riêng.
- Nút **Đặt tên hiển thị** đặt tên MeT…, mô tả cho bot; chỉ chạy khi quản trị bấm. Nút **Gửi tin thử** gửi tới mọi người nhận.
- Hướng dẫn tạo bot qua @BotFather nằm ngay trong trang (và trong tệp HUONG-DAN-BOT-TELEGRAM.md).

## Kiểm thử

- Máy chủ: 46 nhóm (thêm 9 nhóm cho 4 bot, Tiền về, quyền duyệt, thứ tự tin, dự phòng bot chính).
- Giao diện: 21 nhóm. Dấu trang bản dịch: 7 nhóm. tsc và build sạch.
- Chụp ảnh 390 / 768 / 1280 cho mọi màn Quản trị, Cài đặt, nâng cấp: không tràn chữ, không lỗi trang.

## Cập nhật

- Thay mã nguồn, đẩy lên GitHub, Vercel tự build. Không cần cập nhật máy trạm (bản trạm không đổi).
- Biến môi trường mới: không. Bot riêng cần **BANK_SECRET** (đã có nếu dùng MB qua web).
