# Kiểm thử API PHP (hosting-api)

Chạy trên máy phát triển, với một database MySQL/MariaDB **riêng, trống** (kiểm thử xoá dữ liệu các bảng `mt_*`):

```bash
MT_DB_NAME=mtapi MT_DB_USER=mt MT_DB_PASS=mtpass bash tests/hosting-api/run.sh
```

- `t.php`: bản dịch — đăng nhập (token giả, sai chữ ký, sai aud, hết hạn), nguồn lạ, tài khoản khoá, Level 1 (5 trang), chia sẻ, quản trị viên, SQL injection, kích thước, purge.
- `t2.php`: tài liệu, thư mục, chia sẻ, thu hồi, email chưa xác minh, Level 4/5, cài đặt máy dịch.
- `t3.php`: nhật ký lỗi, Kiểm tra hệ thống, sửa dữ liệu lệch.
- `fsstub.php`: Firestore giả (hồ sơ/Level người dùng). Token ký bằng khoá thử tự sinh trong `.run/`.

Kiểm thử phía Node (hạn mức key hệ thống): `npm test`.
