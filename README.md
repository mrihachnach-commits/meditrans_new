# MedTran — Dịch thuật tài liệu y khoa bằng AI

Website: https://www.medtran.top · Danh sách việc trước khi phát hành: `PHAT-HANH.md`

Ứng dụng React + Vite dịch PDF Anh → Việt: dịch song song gốc/bản dịch, dịch giữ định dạng (vẽ lại chữ Việt vào đúng khung trên ảnh trang), tóm tắt, tra cứu thuật ngữ, thư viện file trên Google Drive/Firestore, xuất Word/PDF.

## Chạy local

Yêu cầu: Node.js 22 (xem `.nvmrc`), `npm install`, rồi `npm run dev` (server Express + Vite qua `server.ts`, cổng 3000).

## Cấp thành viên (Level 1–5)

Nguồn sự thật duy nhất: `src/services/levels.ts` (web, máy chủ và rules dùng chung quy ước).

| Level | Tên | Quyền |
| --- | --- | --- |
| 1 | Thành viên | Mỗi ngày: dịch thường 100 trang, giữ định dạng 20 trang, tóm tắt 20 trang; dịch 2 luồng cùng lúc; chỉ 1 key Gemini miễn phí (có nút “Hướng dẫn thêm key”); chỉ lưu online bản dịch của 5 trang cho cả tài khoản (trang khác chỉ lưu trên máy; nâng cấp Level 2 để lưu toàn bộ). |
| 2 | Thành viên trung bình | Đủ chức năng, không giới hạn trang; nhiều key Gemini miễn phí, tự đảo key khi hết lượt; tuỳ chỉnh số luồng (tối đa 16); kèm key hệ thống (qua máy chủ). |
| 3 | Thành viên cao cấp | Như Level 2 + key của nhiều hệ thống (OpenRouter, Coarena, ShopAIKey, OpenAI, DeepSeek, Groq, Together…), thêm hàng loạt và tự nhận diện hệ thống; tối đa 32 luồng. |
| 4 | Quản trị phụ | Xem danh sách thành viên, đặt Level 1–3 và thời hạn, khóa/mở khóa thành viên thường, tạo tài khoản thành viên, gửi email đặt lại mật khẩu, xem số key (đã che). Không đụng được key hệ thống, vai trò, xóa tài khoản, đổi mật khẩu, tài khoản quản trị khác. |
| 5 | Quản trị viên | Toàn quyền: kho key hệ thống, xem/sao chép key, đổi vai trò (cấp Level 4), xóa tài khoản, đổi mật khẩu, thêm/xóa key hộ thành viên. Chỉ **quản trị viên chính** mới cấp/thu hồi Level 5. |

Hồ sơ `users/{uid}`: `role` = `user` | `deputy` (Level 4) | `admin` (Level 5); với `user` thì `level` (1–3) + `levelExpiresAt` quyết định cấp.

### Bảo mật key

- Key cá nhân (`apiKeys`): rules chỉ cho **chủ sở hữu** đọc trực tiếp. Quản trị phụ (Level 4) chỉ thấy bản che `••••••••1234`; Quản trị viên (Level 5) bấm biểu tượng mắt/sao chép để lấy key qua `/api/admin/user-keys` (máy chủ kiểm tra quyền mỗi lần, ghi dấu `lastRevealedAt/By`, tự ẩn sau 30 giây). Đã tắt chia sẻ key giữa các tài khoản.
- Key hệ thống (`systemShopAiKeys`): rules chặn **mọi** truy cập trực tiếp từ trình duyệt. Quản lý qua `/api/admin/system-keys` (chỉ Level 5); danh sách luôn che, Quản trị viên bấm xem/sao chép thì máy chủ mới trả key (có ghi dấu). Thành viên dùng key hệ thống qua máy chủ, không bao giờ thấy key.
- Các API quản lý key cần `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` (Admin SDK).

## Nhà cung cấp AI (provider)

Mọi nhà cung cấp tương thích chuẩn OpenAI (`POST {baseUrl}/chat/completions`) đều dùng chung một đường gọi trong `src/services/providers.ts`. Cấu hình ở hai nơi:

**1. Key của người dùng (gọi thẳng từ trình duyệt)**

- Cài đặt → API Base URL: dùng nút preset (ShopAIKey, OpenRouter, Coarena, OpenAI, DeepSeek, Groq, Together) hoặc nhập bất kỳ Base URL tương thích OpenAI nào (Cohere, Mistral, xAI, proxy riêng...).
- Tên model ở các ô Model: gõ tự do. Với OpenRouter dùng dạng `vendor/model` (vd. `openai/gpt-4.1-mini`, `google/gemini-2.5-flash-lite`, `anthropic/claude-sonnet-4.5`). Với Coarena dùng id model của họ (vd. `gpt-6-luna`, `claude-sonnet-5-5`, `gemini-3-8-flash`, `deepseek-v4-1-flash-1017` — danh sách tại https://coarena.ai/docs). OpenRouter được tự động kèm header `HTTP-Referer` + `X-Title`.
- Key nhập ở mục API Key như bình thường (mọi key không bắt đầu bằng `AIzaSy` đều đi qua đường OpenAI-compatible ở trên; key Google `AIzaSy...` gọi thẳng Gemini SDK).

**2. Key hệ thống (Level 2 dùng qua máy chủ `/api/ai/chat`)**

- Trang quản trị (Level 5) → kho key hệ thống: chọn nhà cung cấp (ShopAIKey/OpenRouter/Coarena/OpenAI/Tuỳ chỉnh) và Base URL riêng cho từng key (để trống = mặc định máy chủ). Mỗi key có thể thuộc một nhà cung cấp khác nhau.
- Máy chủ tự thêm header OpenRouter khi gọi nhà cung cấp này.

## Biến môi trường máy chủ (Vercel)

| Biến | Ý nghĩa |
| --- | --- |
| `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Service account để xác thực token Firebase phía máy chủ (bắt buộc cho key hệ thống + trang quản trị) |
| `SYSTEM_AI_BASE_URL` | Base URL mặc định cho key hệ thống thiếu Base URL riêng (mặc định `https://api.shopaikey.com/v1`) |
| `SYSTEM_AI_DEFAULT_MODEL` | Model mặc định khi model yêu cầu không nằm trong danh sách cho phép (mặc định `gpt-4.1-mini`) |
| `SYSTEM_AI_ALLOWED_MODELS` | Danh sách model được phép bổ sung (phân cách dấu phẩy). Model dạng `vendor/model` của OpenRouter được so khớp theo phần cuối sau dấu `/` |
| `SYSTEM_AI_RATE_PER_MIN` | Giới hạn yêu cầu/phút/người dùng (mặc định 120) |
| `SYSTEM_AI_MAX_CONCURRENT` | Yêu cầu đồng thời tối đa/người dùng (mặc định 6) |
| `SYSTEM_AI_DAILY_TOKENS` | Token/ngày/người dùng (mặc định 5.000.000; 0 = không giới hạn) |
| `SYSTEM_AI_HTTP_REFERER` | HTTP-Referer gửi OpenRouter khi dùng key hệ thống (mặc định lấy Origin của request) |

Cấu hình web Firebase nằm trong `firebase-applet-config.json` (đã có sẵn của dự án AI Studio). Khi đổi domain, thêm domain vào Firebase Auth → Authorized domains.

## Deploy

```bash
npm run build        # vite build + đóng gói server (dist/server.cjs) cho chạy tự host
```

Trên Vercel: framework Vite mặc định, `api/` dùng dạng serverless functions (`vercel.json` đã cấu hình header bảo mật, rewrite SPA và thời lượng cho `/api/ai/chat`). Chú ý: file trong `public/` (gồm `privacy.html`, `terms.html`, `robots.txt`) được phục vụ trực tiếp, không qua SPA rewrite.

Deploy Firestore rules (bắt buộc khi sửa `firestore.rules`):

```bash
npx firebase-tools deploy --only firestore:rules
```

`firebase.json` trong repo chỉ khai báo rules; database có tên riêng xem `firestoreDatabaseId` trong `firebase-applet-config.json`.

## Kiểm thử

```bash
npm run lint          # eslint + tsc --noEmit (thư mục tests/layout-regression đã loại khỏi tsconfig vì là script thử nghiệm dùng đường dẫn máy cũ)
npm run test:rules    # kiểm thử firestore.rules bằng mocha (cần Firebase Emulator đang chạy)
```

## Lưu ý vận hành

- Build production cần nhiều RAM (>1GB heap khi đóng gói). Trên máy yếu đặt `NODE_OPTIONS=--max-old-space-size=2048`.
- Thêm key hệ thống đầu tiên trong trang quản trị trước khi mở cho Level 2, nếu không API trả 503 "chưa có API Key khả dụng".
- Tài liệu thay đổi tính năng nằm ở `THAY-DOI.md`; đặc tả bảo mật ở `security_spec.md`.
