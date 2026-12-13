# Gói cước & hạn mức — MedTran

> Nguyên tắc: **bán theo trang cho khách dễ hiểu, tính token ở máy chủ cho khỏi lỗ.**
> Khách thấy "trang chuẩn"; hệ thống trừ token thật do nhà cung cấp trả về. 1 trang chuẩn = 2.500 token (vào + ra).
> Trang giữ định dạng / trang ảnh scan tốn token hơn trang chữ (thường gấp 2–4 lần) — nhờ tính theo token nên không bị lỗ khi khách dịch toàn trang scan.

## 1. Thị trường tham chiếu (khảo sát 12/2026)

| Dịch vụ | Giá | Quy đổi |
| --- | --- | --- |
| Dịch người thật Anh→Việt, văn bản thường | 49.000–70.000đ/trang (~300 từ) | — |
| Dịch y khoa chuyên ngành (người thật) | 60.000–180.000đ/trang | — |
| Bài báo khoa học (người thật) | 150.000–250.000đ/trang | — |
| Google Cloud Translation — dịch tài liệu | 0,08 USD/trang (≈ 2.100đ) | mô hình NMT |
| Google Cloud Translation — dịch văn bản | 20 USD/1 triệu ký tự (sau 500.000 ký tự miễn phí/tháng) | ≈ 280đ/trang 3.000 ký tự |
| DeepL Individual | 7,49€/tháng (trả theo năm) | 300.000 ký tự/tháng + 3 file/tháng |
| DeepL Team | 24,99€/người/tháng (trả theo năm) | 1.000.000 ký tự/người/tháng + 20 file/tháng |

Giá token gốc của các model rẻ phù hợp dịch thuật (để đối chiếu chi phí của bạn):

| Model | Vào (USD/1M token) | Ra (USD/1M token) |
| --- | --- | --- |
| gpt-4.1-nano | 0,10 | 0,40 |
| Gemini 2.5 Flash-Lite | 0,10 | 0,40 |
| gpt-4.1-mini | 0,40 | 1,60 |

**Chi phí thật cho 1 trang chữ** (~500 từ tiếng Anh ≈ 1.200 token vào gồm prompt hệ thống + ~800 token ra tiếng Việt):
- Model rẻ (nano/flash-lite): ≈ 0,00044 USD ≈ **12đ/trang**.
- gpt-4.1-mini: ≈ 0,0018 USD ≈ **47đ/trang**.
- Trang giữ định dạng gọi 2–3 lượt + đọc ảnh: nhân 3–5 lần → **35–235đ/trang** tuỳ model.
- Mua key qua proxy bán lại thường gấp 2–4 lần giá gốc → biên chi phí an toàn nên giả định **≤ 250đ/trang**.

Nguồn: DeepL Pro pricing (deepl.com/en/pro); Google Cloud Translation pricing (cloud.google.com/products/translate/pricing);
OpenAI API pricing (developers.openai.com/api/docs/models/gpt-4.1-mini, gpt-4.1-nano);
Gemini API pricing (aistudio.google.com/docs/pricing); báo giá dịch thuật y khoa VN (pivie.com.vn, dichthuatcongchung.com).

## 2. Cấu trúc cấp độ (Level 1–6) & Bảng giá mặc định (cấu hình động trong Admin → `appConfig/settings`)

| Gói | 1 tháng | 3 tháng | 1 năm | Quyền chính |
| --- | --- | --- | --- | --- |
| **Level 1 · Thành viên** | 0đ | 0đ | 0đ | 1 key Gemini Free, 3 luồng, mặc định 100/20/20 trang/ngày, lưu thử 5 trang |
| **Level 2 · Gói Cơ bản (1 Key)** | **29.000đ** | **79.000đ** | **269.000đ** | 1 key Gemini Free (như Level 1), không giới hạn lượt từ MedTran (phụ thuộc token free Google) |
| **Level 3 · Gói Nâng cao** | **59.000đ** | **159.000đ** | **529.000đ** | Nhiều key Gemini Free, tự đảo key & thêm hàng loạt, tới 6 luồng |
| **Level 4 · Gói Chuyên gia** | 118.000đ | 318.000đ | 1.058.000đ | Giá do Quản trị đặt (mặc định ≈ 2 × Level 3). Bản dịch giữ định dạng không nền mờ (Level 1–3 có nền mờ). Đa hệ thống AI, Proxy Engine, Key hệ thống MedTran, tối đa 64 luồng |
| **Lưu trữ bản dịch (Gói riêng)** | **49.000đ** | **129.000đ** | **449.000đ** | Đồng bộ toàn bộ bản dịch, giữ định dạng & tóm tắt lên tài khoản mọi thiết bị |
| **Level 5 · Quản trị** / **Level 6 · Quản trị chính** | Nội bộ | Nội bộ | Nội bộ | Quản lý tài khoản, cấu hình giá & hạn mức Level 1, hệ thống |

## 2b. Gói token hệ thống cho Level 4 Chuyên gia (`src/services/pricing.ts`)

| Gói | Giá/tháng | Hạn mức token/tháng | ≈ Trang chuẩn/tháng | Giá/trang chuẩn | Dành cho |
| --- | --- | --- | --- | --- | --- |
| **Free (Key riêng)** | 0đ | — (không dùng key hệ thống) | tự trả nhà cung cấp | 0đ | Người dùng tự nhập API key của mình (BYOK) |
| **Starter** | **99.000đ** | 500.000 | 200 | 495đ | Sinh viên, bác sĩ dịch lẻ vài tài liệu/tuần |
| **Pro** | **249.000đ** | 2.500.000 | 1.000 | 249đ | Dịch thường xuyên, biên dịch bán chuyên, học thuật |
| **Team** | **649.000đ** | 7.500.000 | 3.000 | 216đ | Nhóm dịch / phòng khám / công ty dịch thuật |
| **Lẻ theo trang** (khi hết hạn mức) | 2.000đ/trang | quy đổi 2.500 token/trang | — | 2.000đ | Khách không muốn thuê bao |

Vì sao giá này "vừa thị trường": rẻ hơn 4–10 lần Google Document Translation (2.100đ/trang), rẻ hơn 10–20 lần DeepL tính theo file, và rẻ hơn **200–700 lần** dịch người thật — trong khi chi phí token của bạn chỉ ~12–250đ/trang. Biên lời gộp vẫn ~50–90% tuỳ model/proxy bạn dùng. Mức 99k/249k/649k cũng là mốc tâm lý quen thuộc ở VN (dưới 100k / dưới 250k / dưới 650k).

## 3. Cách hệ thống đang thực thi (không cần viết thêm code để mở bán giai đoạn 1)

- **Đơn vị trừ hạn mức: token thật** từ phản hồi của nhà cung cấp (`usage`), đặt chỗ bằng ước tính trước khi gọi — nhiều yêu cầu song song không lọt qua hạn mức. Xem `api/_aiQuota.ts` (cửa sổ ngày + tháng) và `api/ai/chat.ts`.
- **Hạn mức tháng mặc định theo gói**: Free = chỉ key riêng; Starter 500k; Pro 2,5M; Team 7,5M token/tháng. Tài khoản cũ chưa có `planId` được suy từ Level (Level 2 → Starter, Level 3/admin → không giới hạn) nên không ai bị khóa đột ngột.
- **Giới hạn an toàn/ngày** (chống lạm dụng trong 1 ngày) vẫn giữ: mặc định 5.000.000 token/ngày/người, đặt bằng `SYSTEM_AI_DAILY_TOKENS`.
- **Người dùng xem hạn mức** ở Cài đặt → thẻ "Gói …" (đã dùng bao nhiêu token, còn ~bao nhiêu trang chuẩn). Hết hạn mức tháng, máy chủ trả lỗi rõ ràng hướng dẫn nâng cấp hoặc chờ sang tháng.
- **Quản trị viên đặt gói/hạn mức** ở Trang Quản trị → Tài khoản: chọn gói (đặt Level ≥2 tự động cho gói trả phí) và/hoặc nhập số token/tháng ghi đè cho từng người (0 = không giới hạn, trống = theo gói).

### Mở bán giai đoạn 1 (thủ công, chạy ngay hôm nay)
1. Nhận chuyển khoản, nhập số tiền tương ứng gói Starter/Pro/Team.
2. Trang Quản trị → Tài khoản → chọn gói cho khách (hệ thống tự nâng Level 2 nếu cần) + đặt ngày hết hạn bằng nút Gia hạn (+30/90/365 ngày) — hết hạn hệ thống tự hạ về Free (key riêng).
3. Khách hết hạn mức tháng hoặc hết hạn gói: thu tiền gia hạn/nâng gói, chọn lại gói ở bước 2.

### Giai đoạn 2 (khi có nhiều khách)
- Nối cổng thanh toán (VNPay/MoMo/SePay chuyển khoản tự động đối soát) → webhook tự đặt `planId` + `levelExpiresAt`.
- Bán lẻ theo trang: cộng `monthlyTokenLimit` tạm theo số trang đã mua × 2.500 (ghi chú trong hồ sơ khách), hoặc tách trường "số dư token lẻ" khi cần.

## 4. Lưu ý vận hành

- Đừng để hạn mức tháng của 1 tài khoản vượt tổng hạn mức ngày (`SYSTEM_AI_DAILY_TOKENS`) mà không chủ đích: Team 7,5M/tháng ≈ 250k/ngày trung bình nên mặc định 5M/ngày vẫn đủ rộng.
- Theo dõi chi phí: `aiUsage/{uid}` trong Firestore có `monthTokens`, `monthInputTokens`, `monthOutputTokens` — đối chiếu với hoá đơn nhà cung cấp hàng tháng để tinh chỉnh giá.
- Trang scan/ảnh tốn token hơn hẳn trang chữ; nếu phần lớn khách dịch scan giữ định dạng, cân nhắc nâng giá Pro/Team lên ~20% sau 1–2 tháng vận hành (đã có số liệu `monthTokens` để quyết định).
