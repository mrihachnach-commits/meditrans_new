# MedTran v19.5 (19/12/2026): bỏ ô trắng vuông quanh logo ở tab trình duyệt

- Nguyên nhân: các trang gắn thẻ `apple-touch-icon` trỏ tới ảnh 180×180 **nền trắng**. Chrome trên máy tính bảng (và một số điện thoại) lấy ảnh này làm biểu tượng tab vì nó lớn nhất, nên logo nằm trong một ô trắng vuông.
- Sửa: bỏ thẻ đó khỏi mọi trang (ứng dụng, trang chủ, bài viết, hướng dẫn, chính sách…), thay bằng biểu tượng 192×192 **nền trong suốt**. Favicon 48/96/SVG vốn đã trong suốt, giữ nguyên.
- iPhone/iPad: Safari vẫn tự tìm `/apple-touch-icon.png` ở gốc trang khi "Thêm vào Màn hình chính", nên biểu tượng ngoài màn hình chính không đổi (ô vuông bo góc có nền trắng, như ứng dụng iOS khác).
- Cài lên màn hình chính Android: vẫn dùng biểu tượng maskable trong site.webmanifest như cũ.
- Đổi số phiên bản biểu tượng `?v=3` → `?v=4` để trình duyệt tải lại.

## Sau khi cập nhật

Chrome giữ biểu tượng cũ khá lâu. Nếu tab vẫn còn ô trắng: đóng tab MedTran, mở lại www.medtran.top/app/. Nếu vẫn chưa đổi, vào Cài đặt Chrome → Quyền riêng tư → Xoá dữ liệu duyệt web → chọn "Hình ảnh và tệp được lưu trong bộ nhớ đệm".
