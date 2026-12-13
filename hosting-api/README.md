# API bản dịch MedTran (PHP + MySQL)

Hướng dẫn cài đặt: xem `HUONG-DAN-MYSQL.md` ở thư mục gốc dự án.

- `index.php` — toàn bộ API (POST JSON `{action: …}`)
- `lib/health.php` — nhật ký lỗi, Kiểm tra hệ thống (v11.16)
- `lib/docs.php` — tài liệu, thư mục, chia sẻ, cài đặt (v11.15)
- `lib/site.php` — bài viết, trang, bình luận, liên hệ (v11.14)
- `lib/auth.php` — kiểm tra token Firebase, đọc Level/quyền từ Firebase (có bộ đệm)
- `schema.sql` — tạo bảng (nhập bằng phpMyAdmin)
- `config.sample.php` → sao chép thành `config.php` và điền thông tin database
