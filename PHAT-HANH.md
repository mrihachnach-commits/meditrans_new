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
- [ ] **Quyền Google (v11.8)**: web chỉ còn xin `openid`, `email`, `profile` và `https://www.googleapis.com/auth/drive.file` (không nhạy cảm). Đã **bỏ `drive.readonly`** (nhóm *restricted*, phải qua đánh giá bảo mật CASA). Trong **Google Auth Platform → Data access**, xoá `drive.readonly` nếu đã khai báo, chỉ để lại `drive.file`. Sau đó chỉ cần **xác minh thương hiệu (Branding verification)** — không cần CASA.
- [ ] **Bật Google Picker API**: Google Cloud (project `gen-lang-client-0499211734`) → APIs & Services → Library → **Google Picker API** → Enable. Picker dùng chính API key Firebase (`apiKey`) và số dự án (`messagingSenderId` = `597685123179`) làm App ID.
- [ ] **API key cho Picker**: nếu Browser key có *API restrictions*, thêm **Google Picker API** (và giữ Google Drive API) vào danh sách được phép; *HTTP referrers* phải có `https://www.medtran.top/*`.
- [ ] **Xác minh thương hiệu**: Google Search Console → xác minh quyền sở hữu tên miền `medtran.top` bằng **cùng tài khoản** `hoanghiep1296@gmail.com` (bản ghi TXT tại nhà cung cấp DNS); trang chủ phải nêu rõ tên MedTran và liên kết tới `/privacy.html`; chính sách riêng tư đã có đoạn *Limited Use* (mục 2a). Bấm **Verify branding** rồi **Publish app**.
- [ ] Kiểm thử chia sẻ: tài khoản B nhận tài liệu → bấm mở → hộp Google Picker hiện ra với đúng tệp → bấm chọn → tệp mở được. Mở lại lần sau không phải chọn lại (quyền `drive.file` đã cấp cho tệp đó).
- [ ] **Giới hạn API key Firebase**: Google Cloud → Credentials → Browser key → Application restrictions = HTTP referrers `https://www.medtran.top/*`, `https://medtran.top/*` (+ địa chỉ thử nghiệm nếu cần); API restrictions = chỉ các API Firebase đang dùng.
- [ ] **Deploy Firestore rules**: `npx firebase-tools deploy --only firestore:rules` (rules mới chứa toàn bộ phân quyền Level 1–5 và bảo vệ key).
- [ ] Chạy `npm run test:rules` với Firebase Emulator — phải pass hết (hoặc dùng mẫu GitHub Actions trong `docs/github-ci.yml.example`).
- [ ] **v11.8 — hạn Level**: sau khi deploy rules, Quản trị viên mở trang Quản lý tài khoản một lần để web tự chuyển hạn Level dạng chuỗi cũ sang Timestamp. Trước bước này thành viên Level 2–3 có hạn dạng chuỗi sẽ bị rules coi như hết hạn khi lưu bản dịch online.
- [ ] **v11.8 — hạn mức key hệ thống fail-closed**: nếu Firestore lỗi, máy chủ trả 503 thay vì cho dùng key hệ thống không giới hạn. Chỉ đặt biến môi trường `AI_QUOTA_FAIL_OPEN=1` khi cần tạm thời nới (không khuyến nghị).
- [ ] Chuyển Firebase sang gói **Blaze** + đặt **cảnh báo ngân sách** (Google Cloud Billing → Budgets & alerts). Gói miễn phí chỉ có 50.000 lượt đọc / 20.000 lượt ghi Firestore mỗi ngày — không đủ khi có nhiều người dùng.

### SEO (v11.10)
- [ ] Google Search Console (thuộc tính `medtran.top` đã xác minh) → **Sitemaps** → gửi `https://www.medtran.top/sitemap.xml`.
- [ ] URL Inspection → kiểm tra `https://www.medtran.top/` và từng bài viết → **Request indexing**.
- [ ] (Tuỳ chọn) Google Auth Platform → Branding → đổi *Application home page* sang `https://www.medtran.top/` (trang mới đã có mô tả + liên kết chính sách); `gioi-thieu.html` vẫn giữ nên không bắt buộc đổi.
- [ ] Thêm bài mới: tạo `content/bai-viet/<slug>.md` (title, description, date) rồi đẩy lên — Vercel build tự dựng trang, sitemap, RSS.
- [ ] Bookmark cũ của người dùng: ứng dụng nay ở `/app/`.

### Kiểm tra SEO sau khi triển khai (v11.12)
- [ ] Search Console → Sitemaps → gửi lại `sitemap.xml`; URL Inspection → Request indexing cho trang chủ, `/bai-viet/`, `/nang-cap/`, `/lien-he/`.
- [ ] Rich Results Test (search.google.com/test/rich-results) cho 1 bài viết: phải nhận BlogPosting, BreadcrumbList.
- [ ] PageSpeed Insights cho trang chủ và 1 bài viết (di động).
- [ ] Bing Webmaster Tools: thêm site, gửi sitemap (Copilot/ChatGPT tìm kiếm dựa một phần vào chỉ mục Bing).

### Quản trị nội dung web (v11.11)
- [ ] Vercel → Project → Settings → Git → **Deploy Hooks** → tạo hook (nhánh `main`) → sao chép URL.
- [ ] Vercel → Settings → Environment Variables → thêm `VERCEL_DEPLOY_HOOK_URL` = URL vừa tạo → Redeploy. Từ đó nút "Cập nhật lên web" trong Trang quản trị hoạt động.
- [ ] Biến `FIREBASE_CLIENT_EMAIL` và `FIREBASE_PRIVATE_KEY` phải bật cho môi trường **Production** (cả lúc build) để bài viết / trang / bình luận từ Firestore được dựng vào trang tĩnh.
- [ ] **v11.14 — MySQL:** khi đã đặt `VITE_TRANSLATION_API_URL` + `TRANSLATION_API_PURGE_SECRET`, bài viết / trang / bình luận / liên hệ lưu trên hosting (xem `HUONG-DAN-MYSQL.md`). Nhập lại `hosting-api/schema.sql`, tải `hosting-api/lib/site.php` + `index.php` mới lên hosting, rồi bấm **Chép dữ liệu cũ từ Firebase** trong Trang quản trị.
- [ ] (Tuỳ chọn) Firestore → TTL policies → collection `rateLimits`, trường `expireAt` để tự xoá bộ đếm chống spam.
- [ ] Thêm tác giả thật (ví dụ bác sĩ thẩm định nội dung chuyên môn) trong tab Tác giả, gán vào bài viết y khoa.

### Kiểm thử thủ công (tài khoản thật)
- [ ] Level 1: thêm được 1 key, key thứ 2 bị chặn; hết 100/20/20 trang thì bị chặn; dịch 2 luồng.
- [ ] Level 2: nhiều key Gemini, key `sk-...` bị từ chối; key hệ thống dùng được; tuỳ chỉnh luồng ≤ 16.
- [ ] Level 3: thêm hàng loạt key nhiều hệ thống, dịch thử với mỗi hệ thống.
- [ ] Level 4: xem danh sách, đổi Level 1–3, khoá/mở; KHÔNG thấy kho key hệ thống, KHÔNG xoá/đổi mật khẩu/đổi vai trò.
- [ ] Level 5: kho key hệ thống (thêm, bật/tắt, thử, xem/sao chép), đổi vai trò, xoá tài khoản, đổi mật khẩu.
- [ ] Chia sẻ tài liệu → người nhận mở được (qua hộp chọn Google Picker ở lần đầu) và lưu bản sao vào "Của tôi".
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
