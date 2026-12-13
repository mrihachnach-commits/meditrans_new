# Chuyển MedTran từ Vercel sang hosting cPanel (Setup Node.js App)

Sau khi chuyển: trang web, ứng dụng `/app/` và toàn bộ `/api` chạy trên hosting của anh. Không cần Vercel, không cần GitHub.
`api.medtran.top` (PHP + MySQL) giữ nguyên như hiện tại. Firebase (đăng nhập, Level, key) giữ nguyên.

Thời gian: khoảng 45–60 phút, cộng thời gian chờ DNS (thường 5–30 phút).
Trong lúc làm, web cũ trên Vercel vẫn chạy bình thường cho tới bước 6 (đổi DNS).

---

## Bước 0. Chuẩn bị

1. **Gói cài đặt** `medtran-hosting-v….zip` (Claude gửi, hoặc tự tạo bằng `npm run build:hosting` — xem cuối tài liệu).
2. **Biến môi trường đang đặt trên Vercel**: Vercel → dự án → **Settings → Environment Variables**. Bấm vào từng biến để hiện giá trị và chép ra một nơi an toàn (không gửi qua chat):
   - `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (bắt buộc)
   - `TRANSLATION_API_SERVER_SECRET`, `TRANSLATION_API_PURGE_SECRET` (bắt buộc — trùng `server_secret`, `purge_secret` trong cấu hình hosting-api)
   - `VITE_TRANSLATION_API_URL` (thường là `https://api.medtran.top/index.php`)
   - Các biến `SYSTEM_AI_…`, `RATE_LIMIT_SALT` nếu có đặt
   - Không cần chép: `VERCEL_DEPLOY_HOOK_URL` (tự host không dùng nữa)
3. **Địa chỉ IP của hosting**: cPanel → cột phải **General Information → Shared IP Address** (hoặc Dedicated IP).

---

## Bước 1. Tạo ứng dụng Node.js

cPanel → **Setup Node.js App** → **Create Application**:

| Ô | Điền |
|---|---|
| Node.js version | **22** (không có thì chọn **20**) |
| Application mode | **Production** |
| Application root | `medtran-app` |
| Application URL | **thu.medtran.top** ở lần đầu để chạy thử (xem bước 4); khi chạy thật đổi thành **medtran.top** |
| Application startup file | `server.cjs` |

Bấm **Create**. Thư mục `medtran-app` nằm NGOÀI `public_html`, người ngoài không đọc được tệp trong đó.

> Muốn chạy thử trên `thu.medtran.top`, trước đó tạo tên miền phụ: cPanel → **Domains** → **Create A New Domain** → `thu.medtran.top`, và ở iNET thêm bản ghi **A** `thu` → IP hosting (tắt Bảo vệ).

---

## Bước 2. Tải mã lên

1. cPanel → **File Manager** → mở thư mục `medtran-app`.
2. **Upload** tệp `medtran-hosting-v….zip`.
3. Chuột phải tệp zip → **Extract** → giải nén ngay trong `medtran-app`. Các tệp `server.cjs`, `package.json`, thư mục `dist/`… phải nằm TRỰC TIẾP trong `medtran-app` (nếu bị lồng thêm một thư mục `hosting-app/`, chuyển hết ra ngoài).
4. Xoá tệp zip sau khi giải nén.

---

## Bước 3. Biến môi trường

Cách dễ nhất: trong `medtran-app`, đổi tên `.env.mau` thành **`.env`**, bấm **Edit** và điền các giá trị đã chép ở bước 0.

- File Manager ẩn tệp bắt đầu bằng dấu chấm: bấm **Settings** (góc phải trên) → tích **Show Hidden Files (dotfiles)**.
- `FIREBASE_PRIVATE_KEY` viết trên **một dòng**, trong dấu ngoặc kép, các xuống dòng thay bằng `\n` — đúng như cách Vercel hiển thị.
- Bắt buộc giữ hai dòng `NODE_ENV=production` và `SELF_HOSTED=1`.

(Cách khác: nhập từng biến ở **Setup Node.js App → ứng dụng → Environment variables**. Biến nhập ở đây được ưu tiên hơn tệp `.env`.)

---

## Bước 4. Cài thư viện và chạy

1. **Setup Node.js App** → bấm biểu tượng bút chì ở ứng dụng `medtran-app`.
2. Bấm **Run NPM Install** (cài 4 thư viện: express, firebase-admin, @google/genai, marked — mất 1–3 phút).
3. Bấm **Restart**.
4. Chạy thử (nếu đang dùng `thu.medtran.top`):
   - Firebase Console → **Authentication → Settings → Authorized domains** → **Add domain** `thu.medtran.top`.
   - Cấu hình hosting-api (`medtran-config.php`): thêm `https://thu.medtran.top` vào `allowed_origins`.
   - Mở `https://thu.medtran.top` (trang giới thiệu), `https://thu.medtran.top/app/` → đăng nhập, mở PDF, dịch thử 1 trang, xuất PDF giữ định dạng, mở Quản trị → **Hệ thống → Kiểm tra hệ thống**.
   - Lỗi: xem tệp `medtran-app/stderr.log` (hoặc **Setup Node.js App → Open logs** nếu có).

---

## Bước 5. Gắn tên miền chính

1. **Setup Node.js App** → sửa ứng dụng → **Application URL** đổi thành **medtran.top** → **Save** → **Restart**.
2. cPanel → **Domains**: đảm bảo `medtran.top` có `www.medtran.top` (thường có sẵn). Bật **Force HTTPS Redirect** cho `medtran.top`.
3. Máy chủ tự chuyển `medtran.top` → `https://www.medtran.top` như trên Vercel.

---

## Bước 6. Đổi DNS ở iNET (lúc này web mới thay web cũ)

iNET → quản lý tên miền `medtran.top` → **Quản lý DNS**:

| Bản ghi | Loại | Giá trị |
|---|---|---|
| `@` | **A** | IP hosting (bước 0) |
| `www` | **A** | IP hosting (xoá bản ghi CNAME `www` → `cname.vercel-dns.com` cũ nếu có) |
| `api` | A | giữ nguyên |

Tắt **Bảo vệ** (proxy) cho `@` và `www` như đã làm với `api`. Chờ 5–30 phút.

Sau đó: cPanel → **SSL/TLS Status** → chọn `medtran.top`, `www.medtran.top` → **Run AutoSSL** (cấp chứng chỉ HTTPS miễn phí; cần DNS đã trỏ về hosting).

Kiểm tra: `https://www.medtran.top`, `https://medtran.top` (phải tự chuyển về www), `https://www.medtran.top/app/`.

---

## Bước 7. Việc sau khi chạy thật

1. **Quản trị → Trang web → Bài viết → "Cập nhật lên web"**: dựng lại bài viết, trang Nâng cấp/Liên hệ từ MySQL **ngay trên hosting** (vài giây, không cần Vercel).
2. **Quản trị → Hệ thống → Kiểm tra hệ thống**: không còn mục đỏ.
3. Xoá `https://thu.medtran.top` khỏi Authorized domains và `allowed_origins` nếu không dùng nữa.
4. **Vercel**: giữ nguyên dự án 1–2 tuần để quay lại nhanh nếu cần (chỉ cần trỏ DNS về Vercel). Sau đó vào Vercel → **Settings → Domains** gỡ `medtran.top` và xoá dự án.

---

## Cập nhật phiên bản mới (không cần GitHub)

1. Trong AI Studio sửa xong → **Download** bộ mã (zip).
2. Tạo gói hosting — chọn một cách:
   - Gửi zip đó cho Claude để nhận lại `medtran-hosting-v….zip`; hoặc
   - Trên máy tính có cài Node.js 22: giải nén → mở Terminal tại thư mục đó → `npm install` → `npm run build:hosting` → nén thư mục `hosting-app` thành zip.
3. File Manager → `medtran-app` → Upload zip → **Extract** (chọn ghi đè). **Không xoá tệp `.env`.**
4. Nếu bản mới có thêm thư viện (Claude sẽ báo): **Run NPM Install**.
5. **Restart** ứng dụng. Xong — web dùng bản mới ngay.

Mỗi lần cập nhật nên giữ lại zip bản trước; lỗi thì tải lại zip cũ, Extract, Restart.

---

## Gặp sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| Trang báo lỗi 503 / "Incomplete response" | Xem `stderr.log`. Thường do thiếu `Run NPM Install` hoặc sai `Application startup file` (phải là `server.cjs`). |
| Trang Quản trị báo thiếu Firebase Admin | Kiểm tra `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` trong `.env` (khoá một dòng, có `\n`), rồi Restart. |
| Không lưu được bản dịch lên tài khoản | `allowed_origins` trong cấu hình hosting-api phải có `https://www.medtran.top`; kiểm tra `TRANSLATION_API_SERVER_SECRET`. |
| Đăng nhập Google báo "unauthorized domain" | Firebase → Authentication → Authorized domains: thêm tên miền đang dùng. |
| Vòng lặp chuyển hướng | Không đặt `FORCE_HTTPS=1`; để cPanel lo Force HTTPS Redirect. |
| Dịch chậm khi nhiều người dùng | Gói hosting dùng chung giới hạn CPU/RAM/số kết nối; xem cPanel → **Resource Usage**, nâng gói nếu thường xuyên chạm trần. |
| Bài mới không lên web | Bấm "Cập nhật lên web"; báo lỗi thì xem nội dung lỗi (thường thiếu `TRANSLATION_API_SERVER_SECRET`). |
