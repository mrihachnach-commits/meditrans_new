# MedTran v19.2 (19/12/2026): Trạm MB ở nhà

Các tệp thử (mb-test*.php, vcb-test.php) đã cho thấy MB không trả lời máy chủ trên mạng, cả Vercel lẫn hosting ở Hà Nội. v19.2 chuyển việc đăng nhập MB sang **máy Windows ở nhà**. Đối soát, tự duyệt và Telegram giữ nguyên như v19.

## Cách chạy

- Chương trình **Trạm MB ở nhà** (Node.js, dùng lại mã thư viện mbbank của v19) chạy ngầm trên máy Windows. Mỗi 60 giây nó hỏi `https://www.medtran.top/api/bank`. Khi có đơn chờ tiền, nó đăng nhập MB qua mạng nhà, đọc tiền vào và gửi về **chỉ** những giao dịch có mã MT…/MK… hoặc đúng số tiền một đơn đang chờ. MedTran khớp và tự duyệt như v19.
- Trạm gửi về **Vercel** (cùng chỗ với `/api/bank` và Firestore hiện có), không qua api.medtran.top, nên không phải sửa gì ở hosting.
- Trạm **chỉ gọi ra ngoài** qua HTTPS: không mở cổng, không cần IP tĩnh.
- Kết nối bằng **mã trạm** tạo ở Quản trị → Ngân hàng tự động → MB Bank. Mã chỉ hiện một lần; Firestore chỉ giữ dấu băm của mã.
- Tài khoản MB vẫn nhập trên web (mã hoá bằng `BANK_SECRET` như v19). Mỗi lần trạm cần, máy chủ gói lại tài khoản bằng khoá suy ra từ mã trạm (AES-256-GCM) rồi gửi đi. Trạm giải mã trong bộ nhớ, **không ghi chữ rõ** ra đĩa.
- Không có đơn chờ thì trạm không đăng nhập MB. Mỗi lần đọc MB cách nhau ít nhất 60 giây; phiên MB được giữ giữa các lần đọc.
- MB từ chối đăng nhập: MedTran tạm dừng như v19, trạm không thử lại cho tới khi anh bấm Thử lại. Mạng chậm hoặc MB không trả lời: trạm thử lại thưa dần (1, 2, 4… tối đa 15 phút), không tạm dừng.

## Cài trên Windows

- Tải `tram-mb.zip` ngay trên trang Quản trị (mục 3), giải nén, nhấp đúp **cai-dat.bat**, bấm Có, dán mã trạm.
- Tệp cài đặt kiểm tra Node.js (cần bản 20 trở lên) và chép chương trình vào `C:\MedTranTram`. `config.json` chỉ quản trị Windows đọc được.
- Sau đó nó thử kết nối, rồi tạo tác vụ **"MedTran Tram MB"** trong Task Scheduler. Tác vụ chạy bằng tài khoản SYSTEM khi bật máy, kể cả khi chưa đăng nhập Windows, và tự chạy lại nếu dừng.
- Kèm **kiem-tra.bat** (xem trạng thái và nhật ký), **go-cai-dat.bat** (gỡ), **DOC-TRUOC.txt** và **HUONG-DAN-TRAM-MB.txt**.

## Trang Quản trị → Ngân hàng tự động → MB Bank

- Mục mới **3. Chọn ai đăng nhập MB**: *Trạm ở nhà* hoặc *Máy chủ MedTran* (cách của v19).
- Ở chế độ trạm, mục này có các bước cài, đường tải `tram-mb.zip`, các nút Tạo mã trạm / Tạo mã mới / Thu hồi mã, và khung trạng thái trạm:
  - đang chạy trên máy nào;
  - lần liên lạc cuối và lần đọc MB cuối;
  - bản trạm (báo khi trạm chạy bản cũ);
  - lỗi gần nhất.
- Trang tự tải lại trong lúc chờ trạm kết nối lần đầu hoặc chờ kết quả **Kiểm tra ngay**.
- Kiểm tra ngay ở chế độ trạm: nhờ trạm đọc MB ngay ở lần hỏi kế tiếp (khoảng 1 phút).
- Thẻ MB ở Tổng quan chuyển đỏ "Trạm ở nhà mất kết nối: đang duyệt tay" khi trạm im lặng.
- Khi MB không trả lời máy chủ, trang không còn khuyên đổi vùng Vercel mà gợi ý trạm ở nhà.

## Mất kết nối thì sao

- Trạm im lặng quá 3,5 phút: màn chuyển khoản của khách tự hiện lại nút **Tôi đã chuyển khoản** (duyệt tay qua Telegram như cũ). Telegram báo anh **một lần** "⚠️ Trạm MB ở nhà mất kết nối".
- Trạm liên lạc lại: Telegram báo "✅ … đã kết nối lại"; khách mở màn chuyển khoản từ lúc đó lại được tự kiểm tra như thường.
- Nếu anh đã đặt dịch vụ hẹn giờ gọi địa chỉ cron: ở chế độ trạm, lần gọi đó không đăng nhập MB mà dùng để canh trạm (báo Telegram khi trạm im lặng, kể cả lúc không có khách nào mở trang).

## Kiểm thử (MB giả, như các bản trước)

- 26/26 nhóm kiểm thử máy chủ đạt, trong đó có 8 nhóm mới chạy **đúng chương trình trạm đã đóng gói** (`tram.mjs`) với MB giả:
  - đăng nhập với captcha đọc bằng model;
  - chỉ gửi giao dịch liên quan; tự duyệt;
  - chu kỳ 60 giây; không gửi lại giao dịch cũ;
  - Kiểm tra ngay;
  - MB từ chối đăng nhập thì tạm dừng, bấm Thử lại thì chạy tiếp;
  - MB không trả lời thì đợi rồi thử lại;
  - thư mục trạm không chứa mật khẩu, tên đăng nhập hay mã trạm;
  - mất kết nối: Telegram báo một lần, khách thấy nút cũ;
  - thu hồi mã thì trạm bị từ chối.
- 18/18 nhóm kiểm thử giao diện đạt (thêm 4 nhóm cho phần trạm). Kiểm thử đã bắt và sửa một lỗi làm trang Tổng quan lỗi khi trạm mất kết nối.
- `tsc` và `npm run build` đạt; bản giải nén từ zip cũng dựng được.

**Chưa thử được (cần anh thử ở nhà):**
- Đăng nhập MB thật từ mạng nhà.
- Chạy trên Windows thật: tệp .bat/PowerShell, Task Scheduler, tài khoản SYSTEM, Node.js trên Windows.
- Máy ngủ rồi thức dậy, hoặc khởi động lại sau Windows Update.
- Phần mềm diệt virus hoặc tường lửa trên máy anh.

## Tệp đổi

- Mới:
  - `lib/pay/mbbank/station.ts`, `lib/pay/mbbank/stationWrap.ts`, `lib/pay/codeScan.ts`;
  - `station/` (mã trạm, tệp cài Windows, `build.mjs`);
  - `public/tram-mb.zip`;
  - `HUONG-DAN-TRAM-MB.md`.
- Sửa:
  - `api/bank.ts`, `lib/pay/bankAdmin.ts`, `lib/pay/bankCore.ts`;
  - `lib/pay/mbbank/poll.ts`, `client.ts`, `ocr.ts`;
  - `src/components/admin/BankAutoManager.tsx`;
  - hướng dẫn sử dụng trong app (`content/trang/huong-dan.md`, trợ lý);
  - `HUONG-DAN-NGAN-HANG-TU-DONG.md`, `.gitignore`;
  - `package.json`: lệnh `npm run build:tram` dựng lại `tram-mb.zip`; phiên bản 19.2.0.
- Không thêm biến môi trường, không đổi `vercel.json`, không đổi Firestore rules (trạng thái trạm nằm trong `payConfig`, vốn chỉ máy chủ đọc).
