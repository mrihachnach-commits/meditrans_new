# MedTran v19.7 (19/12/2026): giảm lượt đọc Firestore để phục vụ 300 người dùng trên gói miễn phí

Gói Spark của Firebase cho **50.000 lượt đọc** và **20.000 lượt ghi** mỗi ngày. Hạn mức đặt lại lúc nửa đêm giờ Thái Bình Dương, tức khoảng **15:00 giờ Việt Nam**.

## Chỗ đọc nhiều nhất (trước v19.7)

Ước tính theo mã nguồn, chưa phải số đo. Giả định: 10 key hệ thống đang bật, trạm MB chạy cả ngày, khoảng 10 đơn "chưa báo chuyển khoản" tồn lại.

| # | Chỗ đọc | Vì sao nhiều | Ước tính |
|---|---|---|---|
| 1 | Máy trạm MB | Mỗi 30 giây đọc lại cấu hình (khoảng 5 tài liệu) và **mọi** đơn chờ tiền; đơn "chưa báo chuyển khoản" không bao giờ tự đóng nên danh sách cứ dài ra | ~2.000/giờ, cả ngày đêm |
| 2 | Tổng quan kinh doanh (để mở) | Làm mới 30 giây; biểu đồ 30 ngày tính lại 5 phút/lần, đọc mọi đơn 30 ngày và thành viên mới | ~4.000–11.000/giờ khi mở (khớp mốc đọc lúc 23h trên biểu đồ Firebase) |
| 3 | Kiểm tra kho key (mỗi người đang mở web) | Lúc mở web, mỗi 5 phút, mỗi lần quay lại thẻ: đọc lại **toàn bộ** key hệ thống | ~12 lượt × 6 lần mỗi lượt vào web |
| 4 | Mỗi trang dịch bằng key hệ thống | Đọc hồ sơ + toàn bộ key + key hỗ trợ | ~12 lượt/trang |
| 5 | Danh sách tài khoản (quản trị) | Mỗi lần mở, sau mỗi lần duyệt / khoá / đổi quyền đều đọc lại **mọi** tài khoản | 300 lượt/lần |

## Đã sửa

- **Máy trạm**: cấu hình MB, tài khoản nhận tiền và mật khẩu mã hoá giữ trong bộ nhớ máy chủ 1–5 phút. Khi biết chắc không có đơn chờ, trạm không đọc danh sách đơn trong 5 phút; có đơn mới, khách báo chuyển khoản hoặc khách mở trang chờ thì trạm đọc lại ngay ở lần hỏi kế tiếp. Trạm chỉ ghi "còn sống" tối đa 1 lần/90 giây (trước: mỗi lần hỏi).
- **Đơn "chưa báo chuyển khoản" quá 24 giờ tự đóng** (không xoá). Khách mở lại cùng gói và thời hạn vẫn dùng đúng mã cũ; tiền chuyển theo mã cũ vẫn được nhận. Khách mở lại đơn cũ hơn 1 giờ thì đơn được làm mới để trạm theo dõi (trước đây đơn mở quá 3 giờ trạm bỏ qua).
- **Tổng quan kinh doanh**: làm mới **60 giây** (trước 30), số hôm nay dùng chung 45 giây giữa các lần mở, biểu đồ 30 ngày tính lại **30 phút/lần**, số trang dịch tháng đệm 1 phút (tháng trước 1 giờ).
- **Key hệ thống**: máy chủ giữ danh sách key trong bộ nhớ và chỉ hỏi một "số phiên bản" tối đa 1 lần/phút (1 lượt đọc). Quản trị thêm, bật, tắt, sửa key thì số phiên bản đổi; mọi máy chủ dùng key mới **chậm nhất 60 giây**.
- **Trang dịch**: hồ sơ và key hỗ trợ của người dùng đệm 60 giây. Người vừa được cấp quyền mà chưa có key thì máy chủ đọc lại ngay, không phải chờ.
- **Kiểm tra kho key ở trình duyệt**: mỗi 10 phút (trước 5), quay lại thẻ chỉ hỏi lại khi lần trước đã quá 2 phút.
- **Danh sách tài khoản (quản trị)**: mở lại trong 5 phút dùng danh sách đã có; duyệt, khoá, đổi quyền, xoá chỉ đọc lại **đúng tài khoản đó**; nút Làm mới vẫn đọc lại toàn bộ.
- Trang Doanh thu, Thống kê dịch, Key hệ thống: danh sách tài khoản đệm 2 phút.
- Chuông thông báo: tải 15 tin gần nhất (trước 30).
- Thống kê dịch gửi gom 60 giây hoặc 40 trang một lần (trước 20 giây / 15 trang); đóng thẻ vẫn gửi phần còn lại.
- Trang chuyển khoản của khách (hỏi mỗi 20 giây): cấu hình đọc qua bộ nhớ đệm.

## Ước tính mỗi ngày ở 300 người dùng

Giả định: mỗi người vào web 3 lần, dịch 20 trang/ngày bằng key hệ thống; 10 key hệ thống; 1 trạm chính và 1 trạm dự phòng chạy cả ngày; Tổng quan để mở khoảng 4 giờ/ngày; khoảng 10 lượt thanh toán/ngày.

| Phần | Đọc trước | Đọc sau |
|---|---|---|
| Mở web (hồ sơ, cài đặt, chuông, key riêng) | ~22.000 | ~12.000 |
| Kiểm tra kho key | ~65.000 | ~7.000 |
| Dịch bằng key hệ thống | ~72.000 | ~2.000 |
| Máy trạm (chính và dự phòng) | ~53.000 | ~5.000 |
| Tổng quan kinh doanh | ~41.000 | ~8.000 |
| Các trang quản trị khác | ~8.000 | ~2.500 |
| Trang chuyển khoản của khách | ~600 | ~500 |
| **Tổng** | **~260.000** | **~37.000** (hạn mức 50.000) |

Lượt ghi sau v19.7: khoảng 7.000–8.000 mỗi ngày (trước ~12.000; hạn mức 20.000). Trạm ghi ít hơn khoảng 2.600 lượt/ngày.

Còn khoảng một phần tư hạn mức để dự phòng. Trên khoảng 400 người dùng hoạt động mỗi ngày, phần "mở web" (chủ yếu chuông thông báo) sẽ là phần nên chuyển sang MySQL tiếp theo.

## Kiểm thử

Máy chủ 50 nhóm (thêm 1 nhóm: bộ nhớ đệm, số phiên bản key, tự đóng đơn treo, trạm bỏ qua khi biết chắc không có đơn), giao diện 21, dấu trang 7; tsc và build sạch.

## Cập nhật

Thay mã nguồn, đẩy lên GitHub. Không có biến môi trường mới, không đổi quy tắc Firestore, không cần cập nhật máy trạm.
