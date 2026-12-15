# Hướng dẫn bật thanh toán tự động bằng SePay (MedTran v12.7)

Mã nguồn đã có sẵn và **đang tắt**. Khi chưa bật, MedTran duyệt nâng cấp bằng tay như cũ (trong app hoặc bấm Duyệt trên Telegram). Hướng dẫn này cũng có ngay trong app: **Quản trị → Doanh thu → Thanh toán tự động**.

## Cách hoạt động

1. Người dùng chọn gói trong app. MedTran cấp một **mã chuyển khoản** riêng dạng `MT` + 6 ký tự (ví dụ `MTK7Q2XP`). QR đã điền sẵn số tiền và mã.
2. Tiền về tài khoản ngân hàng. SePay phát hiện giao dịch và gọi `https://www.medtran.top/api/site?pay=sepay`.
3. MedTran kiểm tra khoá API, tìm yêu cầu có mã đó, so số tiền:
   - **đủ hoặc thừa** → tự nâng cấp, gửi thông báo cho người dùng, ghi nhật ký;
   - **thiếu tiền** → chưa duyệt, báo Telegram kèm nút Duyệt/Từ chối. Nếu người dùng chuyển bù, số tiền được **cộng dồn** và tự duyệt khi đủ;
   - **không có mã / sai mã / yêu cầu đã xử lý** → không làm gì, báo Telegram để anh xem.
4. Mỗi giao dịch SePay chỉ được xử lý **một lần** (SePay gửi lại cũng không duyệt hai lần).

## Các bước bật (làm một lần)

**Bước 1. Tạo tài khoản SePay và liên kết ngân hàng**
- Đăng ký tại https://my.sepay.vn và chọn gói. Gói Free có hạn mức giao dịch mỗi tháng; xem bảng giá trên sepay.vn.
- **Ngân hàng → Thêm tài khoản**: chọn tài khoản nhận tiền nâng cấp. Số tài khoản này phải **trùng** với số tài khoản ở *Quản trị → Gói & bảng giá*.

**Bước 2. Khai báo cấu trúc mã thanh toán**
- *Cấu hình chung → Cấu trúc mã thanh toán*: tiền tố `MT`, phần sau **6 ký tự**, gồm chữ và số.

**Bước 3. Tạo khoá API ở MedTran**
- *Quản trị → Thanh toán tự động → Tạo khoá API*. Bấm biểu tượng sao chép.
- Khoá chỉ lưu trên máy chủ, chỉ Quản trị viên chính xem được. Nếu nghi lộ khoá, bấm **Tạo khoá mới** rồi dán lại vào SePay.

**Bước 4. Thêm webhook trong SePay**
- *Tích hợp Webhook → Thêm webhook*:
  - Gọi đến URL: `https://www.medtran.top/api/site?pay=sepay`
  - Loại giao dịch: **Có tiền vào**
  - Tài khoản: tài khoản nhận tiền nâng cấp
  - Bật **Chỉ gửi khi có mã thanh toán**
  - Kiểu chứng thực: **API Key**, dán khoá ở bước 3
  - Content type: `application/json`; bật **gửi lại khi lỗi**
- Bấm **Gửi thử**. Ở bảng *Giao dịch gần đây* trong MedTran sẽ hiện giao dịch thử với kết quả "Không khớp mã", nghĩa là đã kết nối thông.

**Bước 5. Bật ở MedTran**
- Nhập số tài khoản nhận (không bắt buộc; nếu nhập, MedTran chỉ nhận giao dịch của tài khoản này) và giữ **Tự duyệt khi đủ tiền**. Bấm **Lưu**, rồi bấm **Bật**.
- Kiểm tra bằng ô **Thử khớp mã**: dán một mã MT… của yêu cầu đang chờ và số tiền. Ô này chỉ phân tích, không duyệt.
- Thử thật: tự tạo một yêu cầu nâng cấp bằng tài khoản phụ rồi chuyển đúng số tiền.

## Tắt / tạm dừng
- Bấm **Tắt**. Lúc tắt, giao dịch vẫn được ghi lại và báo Telegram nhưng **không tự duyệt**.
- Muốn SePay chỉ báo tiền về mà anh vẫn tự duyệt: bỏ chọn **Tự duyệt khi đủ tiền**.

## Bảo mật
- Thông tin ngân hàng, khoá API và nhật ký giao dịch nằm trong `payConfig` / `payEvents`. Quy tắc Firestore chặn mọi truy cập từ trình duyệt; chỉ máy chủ đọc/ghi được.
- Nhật ký chỉ lưu 4 số cuối tài khoản. Khoá API không bao giờ ghi vào *Nhật ký quản trị*.
- Lời gọi sai khoá bị từ chối (401) và không ghi gì.

> Lưu ý pháp lý: các quy định mới về tài khoản dùng cho hoạt động kinh doanh (Thông tư 25/2025/TT-NHNN, Nghị định 68/2026/NĐ-CP) có thể ảnh hưởng tới việc dùng tài khoản cá nhân để thu tiền. Anh nên hỏi ngân hàng hoặc người tư vấn trước khi bật. Đây không phải tư vấn pháp lý.
