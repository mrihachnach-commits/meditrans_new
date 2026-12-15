---
title: Dịch tài liệu y khoa PDF sang tiếng Việt giữ nguyên bố cục
description: Hướng dẫn từng bước dịch tài liệu y khoa PDF sang tiếng Việt bằng MedTran: bài báo, hướng dẫn điều trị, sách; giữ bảng, chú thích, số liệu như bản gốc.
date: 2026-12-12
keyword: dịch tài liệu y khoa PDF
---

Đọc một bài báo hay một hướng dẫn điều trị dài vài chục trang bằng tiếng Anh tốn nhiều thời gian, nhất là khi tài liệu có nhiều bảng, hình và chú thích. Bài này hướng dẫn cách dịch tài liệu y khoa PDF sang tiếng Việt bằng MedTran mà vẫn giữ được bố cục trang để đọc, in và đối chiếu.

## Chuẩn bị trước khi dịch

- **Tài khoản Google**: MedTran đăng nhập bằng tài khoản Google, không cần tạo mật khẩu riêng.
- **Một key Google Gemini miễn phí**: Level 1 dịch bằng key của chính bạn. Xem bài [Cách lấy API key Google Gemini miễn phí](/bai-viet/lay-api-key-google-gemini-mien-phi/).
- **Tệp PDF**: PDF có lớp chữ (bôi đen chọn được chữ) cho kết quả nhanh và chính xác nhất. PDF ảnh scan vẫn dịch được nhưng chậm hơn vì AI phải đọc chữ trên ảnh.

## Bước 1: Mở tài liệu

Vào [ứng dụng MedTran](/app/), đăng nhập rồi chọn tệp PDF từ máy hoặc từ Google Drive. Tài liệu đồng nghiệp chia sẻ cho bạn mở bằng hộp chọn tệp của Google: bấm chọn đúng tệp là MedTran được phép mở tệp đó.

## Bước 2: Chọn cách dịch

MedTran có ba chế độ cho ba nhu cầu khác nhau:

| Chế độ | Phù hợp khi | Kết quả |
| --- | --- | --- |
| Dịch thường | Cần đọc nhanh, hiểu nội dung | Bản dịch hiện cạnh trang PDF gốc |
| Dịch giữ định dạng | Cần in, trình bày, gửi cho người khác | Trang tiếng Việt đúng vị trí đoạn văn, bảng, chú thích; xuất PDF hoặc Word |
| Tóm tắt | Cần nắm ý chính trước khi đọc kỹ | Bản tóm tắt tiếng Việt theo trang, chương hoặc cả tài liệu |

Với tài liệu dài, hãy tóm tắt trước để biết chương nào quan trọng, sau đó dịch kỹ những chương đó.

## Bước 3: Kiểm tra số liệu và thuật ngữ

Sai một con số trong tài liệu y khoa có thể dẫn tới sai liều, sai ngưỡng chẩn đoán. Sau khi dịch, MedTran đối chiếu số liệu, đơn vị và ký hiệu giữa bản gốc và bản dịch, rồi cảnh báo những chỗ không khớp, ví dụ `≥ 1.5 cm` bị dịch thành `> 1,5 cm`.

Thuật ngữ được chuẩn hoá theo bảng thuật ngữ y khoa Anh–Việt. Nếu chuyên ngành của bạn quen một cách gọi khác, hãy sửa trong bảng thuật ngữ riêng của tài liệu; các trang dịch sau sẽ dùng đúng cách gọi đó.

> Bản dịch do AI tạo có thể sai. Hãy soát lại những đoạn liên quan tới chẩn đoán, liều thuốc và chỉ định trước khi sử dụng. Danh sách soát 5 phút có trong bài [7 lỗi thường gặp khi dùng AI dịch tài liệu y khoa](/bai-viet/kiem-tra-ban-dich-y-khoa-ai-loi-thuong-gap/).

## Bước 4: Lưu và chia sẻ

- **Xuất tệp**: bản dịch giữ định dạng xuất được ra PDF hoặc Word để in hoặc chỉnh sửa tiếp.
- **Lưu online**: Chưa kích hoạt gói Lưu trữ bản dịch được lưu thử 5 trang online; các trang khác lưu trên máy đang dùng. Bật gói Lưu trữ bản dịch để lưu toàn bộ bản dịch vào tài khoản và mở lại trên mọi thiết bị.
- **Chia sẻ**: nhập email đồng nghiệp để họ xem tài liệu và bản dịch; họ có thể lưu một bản sao vào mục "Của tôi".

## Mẹo để bản dịch tốt hơn

1. Dùng PDF gốc từ nhà xuất bản thay vì bản chụp lại, chữ rõ thì dịch chính xác hơn.
2. Dịch theo chương, không dịch cả cuốn sách một lúc, để dễ soát lỗi. Với hướng dẫn điều trị, giữ đúng [mức khuyến cáo và chất lượng bằng chứng](/bai-viet/dich-huong-dan-dieu-tri-muc-khuyen-cao-grade/) ở từng câu.
3. Bổ sung thuật ngữ riêng của chuyên ngành vào bảng thuật ngữ ngay từ những trang đầu.
4. Với bảng nhiều số liệu, mở chế độ xem song song để đối chiếu từng dòng; khi cần in, dùng [dịch giữ nguyên định dạng bảng biểu](/bai-viet/dich-pdf-giu-nguyen-dinh-dang-bang-bieu/).
