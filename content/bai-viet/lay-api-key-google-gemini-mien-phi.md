---
title: Cách lấy API key Google Gemini miễn phí để dịch tài liệu
description: Hướng dẫn tạo API key Google Gemini miễn phí trong Google AI Studio, thêm key vào MedTran và giữ key an toàn khi dịch tài liệu y khoa.
date: 2026-12-11
keyword: API key Google Gemini
---

MedTran dùng mô hình AI Gemini của Google để dịch. Ở Level 1, bạn dịch bằng API key Google Gemini của chính mình. Google cho phép tạo key miễn phí với hạn mức sử dụng mỗi ngày, đủ cho nhu cầu đọc tài liệu cá nhân.

## API key là gì

API key là một chuỗi ký tự dài, thường bắt đầu bằng `AIza`, cho phép ứng dụng gọi mô hình Gemini thay mặt bạn. Lượt dùng được tính vào hạn mức của tài khoản Google tạo ra key đó.

## Tạo key trong Google AI Studio

1. Mở [Google AI Studio](https://aistudio.google.com/) và đăng nhập bằng tài khoản Google.
2. Chọn mục **Get API key** (Lấy API key).
3. Bấm **Create API key** (Tạo API key). Nếu được hỏi, chọn một dự án Google Cloud có sẵn hoặc để AI Studio tạo dự án mới.
4. Sao chép chuỗi key vừa tạo.

Giao diện Google AI Studio có thể thay đổi theo thời gian; tên nút có thể khác đôi chút nhưng các bước vẫn tương tự.

## Thêm key vào MedTran

1. Mở [ứng dụng MedTran](/app/) và đăng nhập.
2. Vào **Kho API Key**, dán key vừa sao chép rồi lưu.
3. MedTran sẽ kiểm tra key. Key hợp lệ được đánh dấu đang hoạt động và dùng ngay cho lần dịch tiếp theo.

Trong ứng dụng có nút hướng dẫn thêm key nếu bạn cần xem lại các bước.

## Hạn mức miễn phí

Key miễn phí có giới hạn số yêu cầu mỗi phút và mỗi ngày do Google quy định, và giới hạn này có thể thay đổi. Khi hết lượt, Gemini tạm từ chối yêu cầu; bạn chờ một lúc hoặc dịch tiếp vào ngày hôm sau. Để tiết kiệm lượt, chỉ dịch những phần cần đọc kỹ: phần Tóm tắt, Kết quả, Bàn luận và các bảng (xem cách [đọc nhanh bài báo theo cấu trúc IMRaD](/bai-viet/doc-nhanh-bai-bao-y-khoa-cau-truc-imrad/)).

Level 2 bỏ giới hạn số trang mỗi ngày từ MedTran (vẫn dùng 1 key Gemini như Level 1); Level 3 cho phép thêm nhiều key Gemini và tự đổi sang key khác khi một key hết lượt; Level 4 Chuyên gia bổ sung đa hệ thống AI và key hệ thống.

## Giữ key an toàn

- Không gửi key qua tin nhắn, email hay đăng lên mạng; ai có key đều dùng được hạn mức của bạn.
- Trong MedTran, key của bạn chỉ hiện 4 ký tự cuối với người khác.
- Nếu nghi key bị lộ, xoá key đó trong Google AI Studio, tạo key mới rồi thay trong Kho API Key.

## Có key rồi, dịch tài liệu đầu tiên thế nào?

Key đã sẵn sàng thì bạn mở một tệp PDF và bấm dịch. Bài [quy trình 5 bước dịch bài báo y khoa tiếng Anh sang tiếng Việt](/bai-viet/dich-bai-bao-y-khoa-tieng-anh-sang-tieng-viet/) hướng dẫn chọn phần cần dịch, chốt thuật ngữ và đối chiếu số liệu. Trước khi dùng bản dịch cho công việc, hãy soát theo [7 lỗi thường gặp khi dùng AI dịch tài liệu y khoa](/bai-viet/kiem-tra-ban-dich-y-khoa-ai-loi-thuong-gap/).
