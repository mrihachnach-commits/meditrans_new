# Hướng dẫn bật Ngân hàng tự động (MedTran v18)

Tiền về tài khoản với nội dung là mã chuyển khoản (`MT…` hoặc `MK…`) và đủ số tiền thì MedTran tự nâng cấp, báo người dùng và báo Telegram. Có hai nguồn, bật một hoặc cả hai:

- **MB Bank (miễn phí):** máy chủ MedTran đăng nhập internet banking MB bằng tài khoản của anh, chỉ đọc lịch sử tiền vào. Không mất phí giao dịch.
- **SePay:** SePay báo cho MedTran ngay khi có tiền vào. Gói Free có giới hạn số giao dịch mỗi tháng.

Cả hai đang **tắt** sau khi cài. Khi tắt, mọi thứ chạy như cũ: anh duyệt tay trong app hoặc trên Telegram. Hướng dẫn này cũng có ngay trong app: **Quản trị → Ngân hàng tự động**.

## Cách đối soát (chung cho hai nguồn)

- **Đủ hoặc thừa tiền** → tự nâng cấp, báo người dùng, báo Telegram "Đã duyệt … (tự động)".
- **Thiếu tiền** → chưa duyệt, ghi lại số đã nhận và báo Telegram. Khách chuyển bù thì **cộng dồn**, đủ là tự duyệt.
- **Sai mã, thiếu mã, đơn đã xử lý** → không duyệt, báo Telegram để anh xem.
- Mỗi giao dịch chỉ được tính **một lần**, kể cả khi cả MB Bank và SePay cùng thấy.
- Nút Duyệt tay trong app và trên Telegram vẫn dùng được như cũ.

## A. Bật MB Bank

**Bước 1. Đặt tài khoản MB trên Vercel** (chỉ anh làm, không gửi cho ai)
1. Vào Vercel → dự án MedTran → **Settings → Environment Variables**.
2. Thêm (môi trường **Production**):
   - `MBBANK_USERNAME`: tên đăng nhập internet banking MB (thường là số điện thoại).
   - `MBBANK_PASSWORD`: mật khẩu internet banking MB.
   - `MBBANK_ACCOUNT_NO` (không bắt buộc): số tài khoản MB nhận tiền. Để trống thì MedTran dùng số tài khoản ở *Quản trị → Gói & bảng giá*.
3. Vào **Deployments**, bấm **Redeploy** bản mới nhất.

Mật khẩu chỉ nằm trên Vercel. Nó không nằm trong mã nguồn, không lưu trong Firestore và không hiện ở trang quản trị (trang chỉ báo "đã đặt" hay "chưa đặt").

**Bước 2. Bật trong MedTran**
1. Mở **Quản trị → Ngân hàng tự động → MB Bank**. Hai dòng `MBBANK_USERNAME`, `MBBANK_PASSWORD` phải có dấu đã đặt.
2. Giữ **Tự duyệt khi đủ tiền**, bấm **Bật**.
3. Bấm **Kiểm tra ngay**. Thấy dòng "Đã đọc MB: … giao dịch tiền vào mới…" là chạy được.
4. Thử thật: dùng một tài khoản phụ tạo đơn nâng cấp, chuyển đúng số tiền với mã, rồi bấm "Tôi đã chuyển khoản".

Lần bật đầu chỉ xét giao dịch từ lúc bật trở đi (giao dịch cũ không bị duyệt lại).

**Khi nào MedTran đọc MB**
- Không có đơn nào đang chờ tiền thì MedTran **không đăng nhập MB**.
- Khách bấm "Tôi đã chuyển khoản" thì trang của khách nhờ máy chủ đọc MB khoảng 15 giây một lần trong 10 phút. Các lần đọc cách nhau ít nhất 20 giây. Thường khách được nâng cấp sau vài chục giây.
- Anh bấm **Kiểm tra ngay** bất cứ lúc nào.
- Khách chuyển rồi đóng trang ngay thì đơn vẫn chờ. Anh duyệt tay, bấm Kiểm tra ngay, hoặc bật đọc định kỳ (bước 3).

**Bước 3 (không bắt buộc). Đọc định kỳ bằng dịch vụ hẹn giờ miễn phí**
1. Trên Vercel thêm `BANK_CRON_SECRET` = một chuỗi ngẫu nhiên dài, rồi **Redeploy**.
2. Ở cron-job.org (hoặc dịch vụ tương tự), tạo lịch gọi `https://www.medtran.top/api/bank?cron=1` mỗi 5–10 phút, thêm header `Authorization: Bearer <chuỗi BANK_CRON_SECRET>`.
3. Lần gọi nào không có đơn chờ tiền thì MedTran không đăng nhập MB.

**Khi MB từ chối đăng nhập** (sai mật khẩu, tài khoản bị khoá…): MedTran **dừng ngay**, không thử lại để tránh khoá tài khoản, báo Telegram và hiện khung "Đang tạm dừng" ở thẻ MB Bank. Sửa mật khẩu trên Vercel, Redeploy, rồi bấm **Thử lại**.

**Lưu ý trước khi bật MB Bank**
- Đây là mã nguồn mở không chính thức (dựa trên thư viện `mbbank`, giấy phép MIT), không phải dịch vụ của MB. MB đổi trang đăng nhập thì có thể ngừng chạy cho tới khi được cập nhật; lúc đó MedTran báo Telegram và anh duyệt tay như cũ.
- Điều khoản internet banking của MB có thể không cho phép phần mềm tự đăng nhập.
- Khi có khách chờ tiền, máy chủ đăng nhập MB nhiều lần trong ngày. App MB có thể báo đăng nhập mới, hoặc đăng xuất phiên internet banking khác của anh trên trình duyệt.
- Phần này **chỉ đọc**, không có chức năng chuyển tiền.
- Riêng tư: chỉ giao dịch có mã `MT…`/`MK…` hoặc đúng số tiền một đơn đang chờ mới được ghi nhật ký và báo Telegram. Giao dịch khác của anh bỏ qua, không lưu.
- Để nhận dạng mã captcha khi đăng nhập, máy chủ tải một mô hình nhận dạng nhỏ (gói `mb_capcha_ocr` trên PyPI, đã kiểm tra mã băm) trong lần chạy đầu.

## B. Bật SePay

1. Đăng ký tại my.sepay.vn. **Ngân hàng → Thêm tài khoản**: chọn đúng tài khoản nhận tiền nâng cấp.
2. **Cấu hình chung → Cấu trúc mã thanh toán**: thêm tiền tố `MT`, phần sau **6 ký tự** chữ và số.
3. Khoá API, chọn một trong hai:
   - Khuyên dùng: đặt `SEPAY_API_KEY` = chuỗi ngẫu nhiên dài trên Vercel, Redeploy.
   - Hoặc: **Quản trị → Ngân hàng tự động → SePay → Tạo khoá API**. Khoá chỉ hiện **một lần**, chép ngay.
4. SePay → **Tích hợp Webhook → Thêm webhook**:
   - Gọi đến URL: `https://www.medtran.top/api/site?pay=sepay`
   - Sự kiện **Có tiền vào**, tài khoản nhận tiền nâng cấp
   - Bật **Chỉ gửi khi có mã thanh toán**
   - Kiểu chứng thực **API Key**, dán khoá ở bước 3
   - Content type `application/json`, bật gửi lại khi lỗi
5. Bấm **Gửi thử** trong SePay. Ở **Tổng quan** hiện giao dịch thử với kết quả "Không khớp mã" là đã thông.
6. Ở thẻ SePay: nhập số tài khoản nhận (không bắt buộc), giữ **Tự duyệt**, bấm **Lưu**, rồi **Bật**.

## Tắt, tạm dừng

- **Quản trị → Ngân hàng tự động → Tổng quan**: mỗi nguồn có nút **Bật/Tắt** riêng.
- Muốn chỉ được báo tiền về mà anh vẫn tự bấm Duyệt: bỏ chọn **Tự duyệt khi đủ tiền**.
- Muốn gỡ hẳn MB Bank: tắt trong app, rồi xoá `MBBANK_USERNAME`, `MBBANK_PASSWORD` trên Vercel và Redeploy.

## Bảo mật

- Cấu hình và nhật ký nằm trong `payConfig` / `payEvents`; quy tắc Firestore hiện có đã chặn mọi truy cập từ trình duyệt, nên **không cần sửa firestore.rules**.
- Trang quản trị chỉ hiện 4 số cuối tài khoản, không bao giờ hiện tên đăng nhập, mật khẩu hay khoá.
- Chỉ Quản trị viên chính mở được thẻ này.

> Lưu ý pháp lý: các quy định mới về tài khoản dùng cho hoạt động kinh doanh có thể ảnh hưởng tới việc dùng tài khoản cá nhân để thu tiền. Anh nên hỏi ngân hàng hoặc người tư vấn. Đây không phải tư vấn pháp lý.
