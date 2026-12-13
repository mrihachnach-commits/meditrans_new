# Chuyển bản dịch MedTran sang MySQL (hosting có phpMyAdmin)

Từ v11.13, MedTran có thể lưu bản dịch trên **MySQL của hosting** thay cho Firestore, để không còn bị giới hạn
50.000 lượt đọc / 20.000 lượt ghi mỗi ngày của Firebase miễn phí.

## Cái gì chuyển, cái gì giữ

| Chuyển sang MySQL | Giữ ở Firebase |
|---|---|
| Bản dịch từng trang, bản dịch giữ định dạng, tóm tắt | Đăng nhập Google |
| Suất lưu online Level 1, số trang Level 1 đã dùng mỗi ngày | Hồ sơ tài khoản, Level, hạn dùng, khoá tài khoản |
| Bài viết, trang Nâng cấp/Liên hệ, tác giả, bình luận, tin liên hệ (v11.14) | **Kho key cá nhân và key hệ thống** (không đưa key lên hosting) |
| Danh sách tài liệu, thư mục, chia sẻ, cấu hình máy dịch (v11.15) | Hạn mức key hệ thống, nhật ký quản trị |

Bình luận và tin liên hệ do khách (cả bot) gửi không còn tốn lượt Firebase.

Mở một tài liệu 300 trang: trước tốn 300 lượt đọc Firestore, nay **1 truy vấn MySQL** (+ tối đa 1–2 lượt đọc Firebase
để kiểm tra quyền, có bộ đệm 5 phút).

**Chưa cấu hình gì thì web vẫn dùng Firestore như cũ** — có thể triển khai mã mới trước, bật MySQL sau.

## Yêu cầu hosting

- PHP **8.1 trở lên**, có `pdo_mysql`, `curl`, `openssl`, `mbstring` (hosting cPanel thông thường đều có).
- MySQL 5.7+/8 hoặc MariaDB 10.3+, có phpMyAdmin.
- Cho phép PHP gọi ra ngoài qua HTTPS (để lấy khoá xác thực của Google và hỏi quyền từ Firebase).
- Tên miền con có **SSL** (HTTPS).

## Các bước

### 1. Tạo tên miền con `api.medtran.top`
- Trong cPanel → **Domains / Subdomains**: tạo `api.medtran.top`, ghi nhớ thư mục gốc (ví dụ `public_html/api`).
- Ở nơi quản lý DNS của `medtran.top` (Vercel → Domains → DNS Records, nếu nameserver ở Vercel): thêm bản ghi
  **A** tên `api` trỏ tới **địa chỉ IP của hosting** (xem trong cPanel, mục "Shared IP Address").
- cPanel → **SSL/TLS Status** (hoặc Let's Encrypt): cấp SSL cho `api.medtran.top`.

### 2. Tạo database
- cPanel → **MySQL Databases**: tạo database (ví dụ `abc_medtran`), tạo user với mật khẩu mạnh, **Add User To Database**
  với quyền **ALL PRIVILEGES**.
- Mở **phpMyAdmin** → chọn database vừa tạo → tab **Nhập (Import)** → chọn tệp `hosting-api/schema.sql` → **Thực hiện**.
  Sẽ có 17 bảng `mt_…`. (Đã nhập schema bản cũ rồi thì nhập lại `schema.sql` — chỉ tạo thêm bảng mới, không mất dữ liệu.)

### 3. Tải API lên hosting
- Tải **toàn bộ nội dung** thư mục `hosting-api/` (gồm `index.php`, `lib/`, `cache/`, `.htaccess`, `config.sample.php`)
  vào thư mục gốc của `api.medtran.top` (File Manager → Upload, hoặc FTP). Tệp `.htaccess` là tệp ẩn: bật "Show Hidden Files".
- Trong File Manager: sao chép `config.sample.php` thành **`config.php`** rồi sửa:
  - `db_name`, `db_user`, `db_pass`: thông tin bước 2.
  - `purge_secret`: một chuỗi ngẫu nhiên **≥ 32 ký tự** (ví dụ tạo tại 1password.com/password-generator). Giữ kín.
- Thư mục `cache/` cần quyền ghi (755 hoặc 775).

### 4. Kiểm tra
Mở `https://api.medtran.top/index.php` bằng trình duyệt → phải thấy `{"ok":true,"db":true}`.
- Thấy lỗi "Chưa có config.php" → làm lại bước 3.
- Lỗi 500 → xem cPanel → **Errors** / `error_log`; thường do sai mật khẩu database hoặc PHP < 8.1 (đổi ở **Select PHP Version**).

### 5. Bật trên Vercel
Vercel → Project → Settings → **Environment Variables** (môi trường Production):

| Tên | Giá trị |
|---|---|
| `VITE_TRANSLATION_API_URL` | `https://api.medtran.top/index.php` |
| `TRANSLATION_API_PURGE_SECRET` | đúng chuỗi `purge_secret` ở bước 3 |

Rồi **Redeploy** (biến `VITE_` chỉ có hiệu lực sau khi build lại).

### 6. Thử
- Đăng nhập, mở một PDF, dịch vài trang → phpMyAdmin → bảng `mt_pages` có dòng mới.
- Tải lại trang → bản dịch hiện lại. Mở trên máy khác → vẫn có.
- Firebase Console → Firestore → Usage: lượt đọc/ghi giảm hẳn khi dịch.

### 7. Nhập 3 bài viết mẫu (v11.14.1)
phpMyAdmin → chọn database → **Nhập** → chọn `hosting-api/bai-viet-mau.sql` → **Thực hiện**. Sau đó Trang quản trị → Trang web &
Bài viết → **Cập nhật lên web** (hoặc Redeploy trên Vercel). Không cần tải tệp .sql này lên hosting.

### 8. (Tuỳ chọn) Chép bài viết, bình luận cũ từ Firebase sang MySQL (v11.14)
Trang quản trị → **Trang web & Bài viết** → nút **Chép dữ liệu cũ từ Firebase** (chỉ Quản trị viên Level 5, chỉ hiện khi đã bật MySQL).
Chép bài viết, trang Nâng cấp/Liên hệ, tác giả, bình luận, tin nhắn liên hệ. Không ghi đè mục đã có trên MySQL, bấm lại nhiều lần
vẫn an toàn. Sau đó bấm **Cập nhật lên web**.

**Lưu ý khi build:** khi đã bật MySQL, mỗi lần Vercel build sẽ đọc bài viết từ hosting. Nếu hosting không phản hồi, build **dừng lại**
và Vercel giữ nguyên bản web đang chạy (không đăng trang thiếu bài). Cần build gấp khi hosting hỏng: thêm biến `SKIP_DB_POSTS=1`
(chỉ dùng bài trong thư mục `content/`), build xong thì xoá biến.

## Cập nhật lên v11.18

1. Tải `hosting-api-v11.18.zip` → giải nén đè trong thư mục API (có thêm `lib/aiquota.php`, `lib/limits.php`).
2. phpMyAdmin → Nhập lại `schema.sql` (thêm `mt_ai_usage`, `mt_storage` — tổng 17 bảng; không mất dữ liệu).
3. **Tách khoá máy chủ (khuyên dùng):** tạo chuỗi ngẫu nhiên thứ hai ≥ 40 ký tự (khác `purge_secret`):
   - cấu hình hosting: `'server_secret' => 'chuỗi-mới',`
   - Vercel: biến `TRANSLATION_API_SERVER_SECRET` (Secret) = cùng chuỗi → Redeploy.
   `purge_secret` / `TRANSLATION_API_PURGE_SECRET` giữ nguyên, chỉ dùng cho xoá dữ liệu.
   Đặt `server_secret` ở hosting thì PHẢI đặt biến trên Vercel (nếu không, build báo 403).
4. **Chuyển cấu hình ra ngoài thư mục web (khuyên dùng):** File Manager → đổi tên `config.php` thành `medtran-config.php`
   và **di chuyển lên thư mục cha** của thư mục API (ví dụ API ở `/home/abc/api.medtran.top/` → tệp ở
   `/home/abc/medtran-config.php`). API tự tìm ở đó trước. Mở `https://api.medtran.top/index.php` thấy `"db":true` là được.
5. Trong cấu hình hosting: **xoá** hai dòng `http://localhost:3000`, `http://localhost:5173` khỏi `allowed_origins`;
   thêm (tuỳ chỉnh được):
   ```php
   'storage_quota_mb'  => [1 => 50, 2 => 500, 3 => 2000, 4 => 0, 5 => 0],  // MB mỗi tài khoản theo Level, 0 = không giới hạn
   'writes_per_minute' => 120,
   ```
   (không thêm thì dùng đúng các giá trị này).
6. Trang quản trị → Kiểm tra hệ thống → mục MySQL không còn cảnh báo cấu hình.

## Bảo mật (đã có sẵn trong API)
- Mỗi yêu cầu phải kèm token đăng nhập Firebase; API kiểm tra chữ ký bằng khoá công khai của Google.
- Chỉ chủ tài liệu (hoặc Quản trị viên Level 5) được ghi/xoá; người được chia sẻ chỉ đọc — quyền chia sẻ do Firebase quyết định.
- Level 1 vẫn chỉ lưu online 5 trang; tài khoản bị khoá không gọi được API.
- Câu lệnh SQL dùng tham số (chống SQL injection); chỉ nhận yêu cầu từ `medtran.top`; `config.php`, `lib/`, `cache/` bị chặn truy cập từ web.
- Đặt lại hệ thống / xoá tài khoản: máy chủ Vercel gọi API bằng `purge_secret` để xoá bản dịch trên MySQL. Bài viết, trang, bình luận, tin liên hệ **không** bị xoá.
- Dữ liệu trang web chỉ máy chủ Vercel đọc/ghi được (bằng `purge_secret`); trình duyệt không gọi thẳng. Quyền Level 4/5 vẫn do Vercel kiểm tra như trước.
- `purge_secret` giờ dùng cho cả dữ liệu trang web — giữ kín, không đổi tên.

## Sao lưu
cPanel → **Backup** → tải bản sao database định kỳ (hoặc phpMyAdmin → Xuất). Firebase không còn giữ bản dịch nên
hosting là nơi duy nhất có dữ liệu này.

## Lưu ý
- Bản dịch cũ đang nằm trên Firestore **không tự chuyển** sang MySQL (sau Đặt lại hệ thống thì gần như không còn).
- Khi hosting không truy cập được, web báo "chưa tải được bản dịch đã lưu"; bản dịch trên máy người dùng vẫn dùng được.
- Muốn quay lại Firestore: xoá biến `VITE_TRANSLATION_API_URL` trên Vercel và Redeploy.

## Cập nhật lên v11.20

1. Tải `hosting-api-v11.20.zip` lên thư mục API trên hosting (ghi đè; không có `config.php`, cấu hình của anh giữ nguyên).
2. phpMyAdmin → chọn database → tab **SQL** → dán nội dung `nang-cap-v11.20.sql` → **Go** (một lần; chạy lại không sao).
3. Tuỳ chọn, thêm vào cấu hình: `'storage_package_mb' => 2000,` (MB cho tài khoản đã mua gói Lưu trữ; 0 = không giới hạn).
4. Trang Quản trị → Kiểm tra hệ thống: không còn cảnh báo "chưa nâng cấp v11.20".
