# Sửa 3 lỗi MedTran v12.22.1

Tệp này chỉ để anh đọc, không cần đưa vào dự án.
Đã thử trên một bản sao: `tsc --noEmit` và `npm run build` đều chạy qua.

## Lỗi 1. Hạn mức ngày Level 1 theo giờ Việt Nam, có đếm ở máy chủ

**Thay nguyên tệp** (lấy trong thư mục `tep-thay-the/`):
- `src/services/usageTracker.ts`: ngày và giờ reset tính theo giờ Việt Nam (UTC+7), không theo giờ trên máy.
- `api/ai/gemini.ts`: máy chủ đếm trang Level 1 trước khi gọi Gemini, và không còn trả tên model về trình duyệt.
- `lib/quota/level1Pages.ts`: **tệp mới**, tạo thư mục `lib/quota/` nếu chưa có.

**Sửa 3 chỗ trong `src/services/geminiService.ts`:**

1. Tìm hàm `trialHeaders` (khoảng dòng 201). Ngay sau dấu `}` đóng hàm đó, dán thêm:

```ts
/** v12.22.2: mã trang gửi kèm lượt gọi key Gemini riêng (máy chủ đếm hạn mức trang/ngày của Level 1) */
function pageIdHeader(signal?: AbortSignal): Record<string, string> {
  const id = trialPageIdOfSignal(signal);
  return id ? { 'X-MT-Page': id } : {};
}
```

2. Có **2 chỗ** gọi `fetch('/api/ai/gemini'` (khoảng dòng 847 và 949). Ở cả hai chỗ, thêm dòng `...pageIdHeader(signal),` vào ngay dưới dòng `'x-gemini-api-key': key.trim(),`.

3. Cũng ở 2 chỗ đó, trong `body: JSON.stringify({`, thêm dòng `kind: opts.kind,` vào ngay dưới dòng `imageBase64: opts.imageBase64,`.

Cách đếm ở máy chủ:
- Mỗi trang tính 1 lần cho mỗi loại (dịch thường, giữ định dạng, tóm tắt) trong ngày giờ Việt Nam. Dịch lại cùng trang không tính thêm.
- Hết hạn mức thì máy chủ trả lỗi 409 với câu báo tiếng Việt. Em chọn 409 để trình duyệt không xoay key và gọi lại liên tục.
- Lượt gọi bị lỗi hoặc bị huỷ ở trang mới thì trang đó được trả lại.
- Dữ liệu lưu ở Firestore, collection `dailyPageUsage`. Luật Firestore hiện có đã chặn trình duyệt, nên không cần sửa rules.
- Máy chủ chỉ ghi Firestore khi gặp trang mới, và nhớ những trang đã tính, để tiết kiệm lượt đọc và ghi của gói Spark.
- Nếu Firestore lỗi, máy chủ vẫn cho dịch, còn bộ đếm ở trình duyệt chặn như cũ.
- Muốn tắt phần đếm ở máy chủ: trên Vercel, đặt biến môi trường `L1_SERVER_QUOTA=0`.

## Lỗi 2. SePay cộng tiền hai lần

**Thay nguyên tệp** `lib/pay/sepay.ts`.

Mỗi mã giao dịch SePay giờ chỉ được cộng tiền một lần (lưu trong trường `payTxIds` của yêu cầu nâng cấp). Kết quả "đủ tiền / thiếu tiền" được tính lại theo tổng tiền thật sự đã ghi nhận trong transaction, nên hai giao dịch về cùng lúc không còn đọc lệch nhau.

## Lỗi 3. Tên model ở tooltip

Trong `src/components/LayoutTranslatePanel.tsx` (khoảng dòng 1253), tìm:

```
title={`Model ${rv.model} · ${new Date(rv.at).toLocaleString('vi-VN')}`}
```

thay bằng:

```
title={`Kiểm duyệt lúc ${new Date(rv.at).toLocaleString('vi-VN')}`}
```

## Sau khi dán

- Chạy build trong AI Studio, rồi đẩy lên GitHub như mọi lần.
- Nên thử bằng một tài khoản Level 1: dịch vài trang, rồi vào Firestore xem `dailyPageUsage` có tạo tài liệu `<uid>_<ngày>` không.
- Tệp `sua-3-loi.diff` có toàn bộ thay đổi dạng so sánh từng dòng, nếu anh muốn đối chiếu.
