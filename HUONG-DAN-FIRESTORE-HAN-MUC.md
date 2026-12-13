# Bảo vệ hạn mức Firestore (v11.18)

Gói Spark (miễn phí) của Firebase có **20.000 lượt ghi / 50.000 lượt đọc mỗi ngày dùng chung cho cả web**. Trước v11.18,
một tài khoản đã đăng nhập có thể viết vòng lặp ghi vào nhánh của chính mình và làm cả web hết hạn mức tới 14–15 giờ chiều
hôm sau. v11.18 đóng lỗ này bằng 3 lớp:

## 1. Rules: đóng các nhánh đã chuyển sang MySQL (BẮT BUỘC)

`firestore.rules` có công tắc `legacyWritesOpen()` = `false`: trình duyệt **không còn tạo/sửa** được
`documents`, `pages`, `layoutPages`, `summaries`, `folders`, `settings`, `cloudQuota`, `dailyUsage`
(vẫn đọc và xoá được dữ liệu cũ; Quản trị viên và máy chủ không bị ảnh hưởng).

**Cách đưa rules lên** — sau khi deploy v11.18, kiểm tra:
1. Firebase Console → **Firestore Database** → chọn database `ai-studio-274cca7a-…` (không phải `(default)`) → tab **Rules**.
2. Tìm chữ `legacyWritesOpen`. Có → AI Studio đã tự đưa lên, xong.
3. Không có → mở tệp `firestore.rules` trong bộ code, chép **toàn bộ**, dán đè vào ô Rules → **Publish**.

> Chỉ làm bước này khi web đã chạy bằng MySQL (`VITE_TRANSLATION_API_URL` đã đặt trên Vercel). Nếu sau này quay lại lưu
> trên Firestore, đổi `return false;` thành `return true;` trong `legacyWritesOpen()` rồi Publish.
>
> Bản xem trước trong AI Studio (không có MySQL) sẽ không lưu được tài liệu/bản dịch lên tài khoản nữa — bình thường.

## 2. Firebase App Check (khuyên dùng)

App Check chỉ cho phép yêu cầu đến từ đúng web MedTran dùng Firestore → chặn script gọi thẳng Firestore bằng cấu hình
công khai. Code đã sẵn; bật như sau:

1. Google Cloud Console (dự án `gen-lang-client-0499211734`) → **Security → reCAPTCHA** → **Create key**:
   loại **Website**, tên miền `www.medtran.top`, `medtran.top`. Sao chép **Key ID**.
2. Firebase Console → **App Check** → **Apps** → chọn ứng dụng web → **reCAPTCHA Enterprise** → dán Key ID → Save.
3. Vercel → Environment Variables: `VITE_APPCHECK_RECAPTCHA_KEY` = Key ID (loại **Config**, không phải Secret) → Redeploy.
4. Đợi 2–3 ngày, xem Firebase Console → App Check → **Cloud Firestore**: phần lớn yêu cầu là "Verified".
5. Bấm **Enforce** cho Cloud Firestore.

Lưu ý khi đã Enforce:
- API hosting (MySQL) đã tự chuyển tiếp mã App Check của trình duyệt khi đọc Firestore — cần tải lên hosting bản PHP v11.18 trước.
- Bản xem trước AI Studio và `localhost` sẽ bị chặn trừ khi thêm *debug token* (Firebase Console → App Check → Manage debug tokens).
- Máy chủ Vercel dùng Admin SDK nên không bị ảnh hưởng.

## 3. Gói Blaze + cảnh báo ngân sách (khuyên dùng khi có người dùng trả phí)

Rules và App Check không chặn được 100% một người dùng thật cố tình phá (họ có thể dùng chính web MedTran). Lớp an toàn cuối:
- Firebase Console → nâng cấp **Blaze** (vẫn miễn phí trong hạn mức trên; vượt mới tính tiền, khoảng vài xu Mỹ / 100.000 lượt).
- Google Cloud Console → **Billing → Budgets & alerts** → tạo ngân sách 5 USD/tháng, nhận email ở 50 % / 90 % / 100 %.
Khi đó dù bị phá, web không ngừng hoạt động và chi phí bị giới hạn bởi cảnh báo.

## Theo dõi
Trang quản trị → **Kiểm tra hệ thống**: số lần hết hạn mức trong 24 giờ, đọc thử Firestore, nút mở trang lượt dùng.
