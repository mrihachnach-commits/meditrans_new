# Danh sách việc trước khi phát hành MedTran (www.medtran.top)

Phần mã nguồn đã sẵn sàng; các bước dưới đây phải làm trên bảng điều khiển của Vercel / Firebase / Google Cloud (không làm được từ mã).
Đánh dấu [x] khi xong.

## A. Bắt buộc — làm trước khi mở cho người dùng

### Tên miền & Vercel
- [ ] Vercel → Project → Settings → Domains: thêm `www.medtran.top` (chính) và `medtran.top` (tự chuyển về `www.medtran.top` — đã cấu hình trong `vercel.json`). Nếu trong Vercel đang đặt chuyển hướng ngược lại (`www` → bản không `www`) thì bỏ đi để không bị vòng lặp chuyển hướng. Tên miền cũ `meditran.click` / `www.meditran.click` (nếu còn giữ) cũng tự chuyển về `www.medtran.top`.
- [ ] Trỏ DNS tại nơi mua tên miền theo hướng dẫn Vercel (A `76.76.21.21` cho tên miền gốc, CNAME `cname.vercel-dns.com` cho `www`, hoặc theo giá trị Vercel hiển thị).
- [ ] Environment Variables (Production): `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `SYSTEM_AI_HTTP_REFERER=https://www.medtran.top`, cùng các biến hạn mức trong `.env.example`.
- [ ] Đổi tên dự án Vercel nếu muốn (địa chỉ cũ `medi-trans-ai.vercel.app` đã tự chuyển về `www.medtran.top`).

### Firebase / Google Cloud
- [ ] Firebase Console → Authentication → Settings → **Authorized domains**: thêm `www.medtran.top` và `medtran.top` (thiếu bước này đăng nhập Google sẽ báo lỗi `auth/unauthorized-domain`).
- [ ] Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client (web): thêm **Authorized JavaScript origins** `https://www.medtran.top`.
- [ ] **OAuth consent screen**: tên ứng dụng `MedTran`, logo (`public/icon-512.png`), trang chủ `https://www.medtran.top`, chính sách `https://www.medtran.top/privacy.html`, điều khoản `https://www.medtran.top/terms.html`, authorized domain `medtran.top`, email hỗ trợ. Chuyển trạng thái từ *Testing* sang *In production*.
- [ ] **Xác minh quyền Google Drive (quan trọng)**: web đang xin quyền `drive.file` (không nhạy cảm) và `drive.readonly` (thuộc nhóm *restricted* của Google). Ứng dụng công khai dùng quyền restricted phải qua xác minh của Google (có thể kèm đánh giá bảo mật bên thứ ba); chưa xác minh thì người dùng thấy cảnh báo "Google chưa xác minh ứng dụng này" và có giới hạn số người dùng. `drive.readonly` hiện cần cho việc người nhận mở/lưu tài liệu được chia sẻ. Hai lựa chọn: (1) nộp xác minh; (2) bỏ `drive.readonly` và chuyển chia sẻ tệp sang Google Picker — cần sửa mã thêm.
- [ ] **Giới hạn API key Firebase**: Google Cloud → Credentials → Browser key → Application restrictions = HTTP referrers `https://www.medtran.top/*`, `https://medtran.top/*` (+ địa chỉ thử nghiệm nếu cần); API restrictions = chỉ các API Firebase đang dùng.
- [ ] **Deploy Firestore rules**: `npx firebase-tools deploy --only firestore:rules` (rules mới chứa toàn bộ phân quyền Level 1–5 và bảo vệ key).
- [ ] Chạy `npm run test:rules` với Firebase Emulator — phải pass hết.
- [ ] Chuyển Firebase sang gói **Blaze** + đặt **cảnh báo ngân sách** (Google Cloud Billing → Budgets & alerts). Gói miễn phí chỉ có 50.000 lượt đọc / 20.000 lượt ghi Firestore mỗi ngày — không đủ khi có nhiều người dùng.

### Kiểm thử thủ công (tài khoản thật)
- [ ] Level 1: thêm được 1 key, key thứ 2 bị chặn; hết 100/20/20 trang thì bị chặn; dịch 2 luồng.
- [ ] Level 2: nhiều key Gemini, key `sk-...` bị từ chối; key hệ thống dùng được; tuỳ chỉnh luồng ≤ 16.
- [ ] Level 3: thêm hàng loạt key nhiều hệ thống, dịch thử với mỗi hệ thống.
- [ ] Level 4: xem danh sách, đổi Level 1–3, khoá/mở; KHÔNG thấy kho key hệ thống, KHÔNG xoá/đổi mật khẩu/đổi vai trò.
- [ ] Level 5: kho key hệ thống (thêm, bật/tắt, thử, xem/sao chép), đổi vai trò, xoá tài khoản, đổi mật khẩu.
- [ ] Chia sẻ tài liệu → người nhận mở được và lưu bản sao vào "Của tôi".
- [ ] Đăng nhập trên Safari iPhone và Chrome Android.

## B. Pháp lý (Việt Nam) — nên hỏi luật sư trước khi thu phí

- **Bảo vệ dữ liệu cá nhân**: Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 (hiệu lực 01/01/2026) và Nghị định 356/2025/NĐ-CP hướng dẫn. Các điểm cần rà: cơ chế xin sự đồng ý khi đăng ký, kênh tiếp nhận yêu cầu truy cập/xoá dữ liệu, quy trình báo cáo sự cố rò rỉ (72 giờ), hồ sơ đánh giá tác động xử lý dữ liệu và chuyển dữ liệu ra nước ngoài (dữ liệu nằm trên máy chủ Google/Vercel ngoài Việt Nam), người/bộ phận phụ trách bảo vệ dữ liệu. Chính sách riêng tư đã cập nhật căn cứ luật mới nhưng chưa thay cho tư vấn pháp lý.
- **Thương mại điện tử** (khi bán gói Level 2/3): Luật Thương mại điện tử số 122/2025/QH15 và Nghị định 248/2026/NĐ-CP (hiệu lực 01/07/2026). Kiểm tra nghĩa vụ thông báo website bán hàng với Bộ Công Thương (online.gov.vn), thông tin người bán/doanh nghiệp, bảng giá, chính sách hoàn tiền & giải quyết khiếu nại phải hiển thị công khai trên website.
- **Kinh doanh & thuế**: đăng ký kinh doanh, hoá đơn điện tử khi thu tiền.
- Email liên hệ trong chính sách hiện là Gmail cá nhân — nên tạo `hotro@medtran.top`.
- Đổi tên miền: cài đặt, bộ đệm bản dịch và khoá lưu trong trình duyệt gắn với từng tên miền nên người dùng cũ khi vào `www.medtran.top` sẽ thấy trình duyệt "trống" (dữ liệu đã lưu trên đám mây Firebase vẫn còn; thư mục Drive "MediTran" cũ tự đổi tên thành "MedTran" ở lần đăng nhập kế tiếp).

## C. Nên làm sớm sau phát hành

- **Firebase App Check** (reCAPTCHA Enterprise) để chặn gọi Firestore/API từ script ngoài web.
- **Giám sát lỗi**: Vercel Analytics/Logs hoặc Sentry; theo dõi lỗi 5xx của `/api/ai/chat`.
- **Sao lưu Firestore**: bật Point-in-time recovery hoặc lịch xuất dữ liệu định kỳ.
- **Cập nhật thư viện**: `pdfjs-dist` 3.11 có lỗ hổng CVE-2024-4367 — đã giảm thiểu (tắt eval + CSP không cho eval) nhưng nên nâng lên bản mới khi có thời gian kiểm thử; các cảnh báo `canvas`/`tar`/`glob` chỉ là phụ thuộc lúc cài đặt, không chạy trên trình duyệt.
- Cổng thanh toán tự động (hiện gia hạn Level thủ công sau khi xác nhận thanh toán).
