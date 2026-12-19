---
title: Hướng dẫn sử dụng MedTran
description: Hướng dẫn dùng MedTran có ảnh thật: thêm key Gemini, mở PDF, dịch song song, giữ định dạng, tóm tắt, thuật ngữ, xuất Word và PDF.
---

MedTran dịch tài liệu y khoa PDF từ tiếng Anh sang tiếng Việt. Trang này đi qua từng tính năng theo đúng thứ tự bạn sẽ dùng, kèm ảnh chụp màn hình thật của ứng dụng. Nội dung viết cho tài khoản **Level 1 (miễn phí)** và **Level 2 (Gói Cơ bản)**. Dùng điện thoại? Xem ngay [mục 13. Dùng trên điện thoại](#13-dung-tren-dien-thoai).


## Level 1 và Level 2 khác nhau thế nào

| | Level 1 · Thành viên | Level 2 · Gói Cơ bản |
| --- | --- | --- |
| Giá | Miễn phí, [dùng thử ngay](/app/) | Nâng cấp trong ứng dụng sau khi dùng thử ([bảng giá](/nang-cap/)) |
| Dịch thường mỗi ngày | 100 trang (mặc định) | Không giới hạn |
| Dịch giữ định dạng mỗi ngày | 20 trang | Không giới hạn |
| Tóm tắt mỗi ngày | 20 trang | Không giới hạn |
| Key Google Gemini | 1 key miễn phí | 1 key miễn phí |
| Số luồng dịch | Tối đa 3 | Tối đa 3 |
| Lưu bản dịch online | Dùng thử 5 trang | Dùng thử 5 trang |
| Bản dịch giữ định dạng | Có dấu bản quyền MedTran | Có dấu bản quyền MedTran |

Hạn mức của Level 1 đặt lại lúc **00:00** mỗi ngày. Với Level 2, MedTran không giới hạn số trang, nhưng tốc độ và sản lượng thực tế phụ thuộc hạn mức miễn phí Google cấp cho key Gemini của bạn.

## 1. Đăng nhập

Vào [www.medtran.top/app/](/app/) và bấm **Đăng nhập với Google (Gmail)**. Lần đầu đăng nhập, tài khoản được tạo tự động ở Level 1. Không cần mật khẩu riêng.

![Màn hình đăng nhập MedTran với nút Đăng nhập với Google](/huong-dan/anh/01-dang-nhap.webp "Màn hình đăng nhập. Bấm nút xanh để đăng nhập bằng Gmail.")

## 2. Thêm key Google Gemini miễn phí

MedTran dùng **key Google Gemini của chính bạn** để dịch. Key miễn phí, lấy tại Google AI Studio, xem từng bước trong bài [Lấy API key Google Gemini miễn phí](/bai-viet/lay-api-key-google-gemini-mien-phi/).

1. Bấm biểu tượng **chìa khoá** trên thanh trên cùng để mở **Quản lý API Keys**.
2. Bấm **Thêm Key mới**, đặt tên gợi nhớ (ví dụ "Gemini Free 1") và dán key bắt đầu bằng `AIza…`.
3. Bấm **Dịch thử 1 đoạn** để kiểm tra, rồi **Lưu vào Vault**.

![Hộp thoại Quản lý API Keys đang mở ô thêm key mới](/huong-dan/anh/02-them-key.webp?v=12165 "Ô thêm key mới: tên gợi nhớ, dán key, dịch thử rồi lưu.")

Khi key đã lưu, thẻ key hiện nhãn **Hoạt động** và **Ưu tiên**. Ô xanh phía trên cho biết hạn mức còn lại trong ngày.

![Danh sách key với một key Gemini Free đang hoạt động](/huong-dan/anh/03-key-san-sang.webp?v=12165 "Key đã sẵn sàng. Level 1 và Level 2 dùng được 1 key Gemini miễn phí.")

> **Mẹo:** key chỉ hiện 4 ký tự cuối, được lưu trong tài khoản của bạn và không bao giờ hiển thị cho người khác. Muốn đổi key, xoá key cũ rồi thêm key mới. Nếu dán lại một key đã có, MedTran báo **Trùng key** và không lưu thêm.

### Dịch thử miễn phí và xin thêm trang

Khi chưa thêm key, tài khoản mới được **dịch thử một số trang miễn phí** (mặc định 5 trang) để xem MedTran làm việc thế nào. Số trang còn lại hiện trong **Quản lý API Keys**.

Dùng hết trang dịch thử mà chưa cài được key, bạn có thể xin thêm trang cho **riêng tài khoản của mình**:

1. Bấm **Xin thêm trang dịch thử** trong cửa sổ báo hết lượt, trong **Quản lý API Keys**, hoặc trong menu tài khoản (bấm ảnh đại diện).
2. Chọn lý do, ghi chú thêm nếu cần, rồi bấm **Gửi yêu cầu**.
3. Quản trị viên duyệt số trang thêm hoặc từ chối. Kết quả hiện ở **chuông thông báo**; được duyệt thì dịch tiếp như bình thường.

Mỗi tài khoản chỉ có một yêu cầu đang chờ. Cách dùng lâu dài vẫn là thêm key Gemini miễn phí của bạn như các bước ở trên.

## 3. Quản lý tài liệu

Sau khi đăng nhập, bạn vào màn hình **Quản lý tài liệu**. Từ đây có thể:

- **Mở PDF để dịch** (nút xanh ở góc phải): mở tệp trên máy và dịch ngay. Tệp **không tải lên** web hay Google Drive, không cần cấp quyền gì thêm. Phù hợp khi bạn chỉ muốn dịch thử.
- **Lưu lên Drive**: lưu PDF vào thư mục "MedTran" trên Google Drive của bạn để mở lại trên máy khác và chia sẻ cho đồng nghiệp. **Chỉ lần đầu** bấm nút này, MedTran mới hỏi quyền Google Drive (quyền hẹp nhất: chỉ thấy tệp do MedTran tạo hoặc bạn tự chọn).
- **Mở từ Drive**: mở tài liệu đã lưu trên Google Drive.
- **Tạo thư mục** để sắp xếp tài liệu theo chuyên đề.
- **Tìm kiếm** theo tên, **sắp xếp** theo tên, thời gian hoặc dung lượng.
- Tài liệu đồng nghiệp gửi cho bạn hiện trong thẻ **Được chia sẻ** (có số đếm màu đỏ) và được hỏi ngay khi bạn mở ứng dụng.

![Màn hình Quản lý tài liệu với thư mục và tệp PDF](/huong-dan/anh/04-quan-ly-tai-lieu.webp?v=12165 "Quản lý tài liệu: thư mục màu vàng, tệp PDF màu xanh.")

Bấm nút **⋮** ở góc mỗi tệp để mở menu: **Dịch toàn bộ**, **Chia sẻ**, **Di chuyển**, **Đổi tên**, **Xoá**.

![Menu thao tác của một tệp PDF](/huong-dan/anh/05-menu-tai-lieu.webp "Menu của một tệp: dịch toàn bộ ngay từ ngoài, chia sẻ, di chuyển, đổi tên, xoá.")

**Chia sẻ** gửi tài liệu cho đồng nghiệp qua email tài khoản MedTran của họ. Lần mở MedTran tiếp theo, người nhận được hỏi **Nhận** hay **Từ chối**. Bấm **Nhận**, Google hiện cửa sổ chọn tệp: bấm **Chọn** một lần để cho phép MedTran mở tệp của người gửi. MedTran tạo bản sao (kèm toàn bộ bản dịch) trong thư mục MedTran trên Google Drive của người nhận và đưa vào mục **Của tôi**. Thẻ **Được chia sẻ** chỉ giữ những tài liệu chưa trả lời; đã nhận hoặc đã từ chối thì tự ẩn. Kết quả chia sẻ, nhận hay từ chối (thành công hoặc lỗi) đều được báo trong chuông **Thông báo** cho cả người chia sẻ lẫn người nhận.

![Hộp thoại chia sẻ tài liệu qua email](/huong-dan/anh/06-chia-se.webp "Chia sẻ tài liệu: nhập email người nhận rồi bấm Chia sẻ ngay.")

## 4. Mở tài liệu và bảng dịch

Bấm vào một tệp (hoặc **Mở PDF để dịch**) để mở. PDF gốc hiện bên trái với thanh lật trang, phóng to, thu nhỏ và vừa khít chiều rộng. Trên máy tính, **bảng dịch** tự mở bên phải; biểu tượng **文A** trên thanh trên cùng dùng để ẩn / hiện bảng dịch.

![Tài liệu PDF đang mở, bảng dịch bên phải với hàng 4 chế độ](/huong-dan/anh/07-mo-pdf.webp?v=12165 "PDF gốc bên trái, bảng dịch bên phải. Hàng chế độ: Dịch thường, Giữ định dạng, Dịch toàn bộ, Tóm tắt.")

Đầu bảng dịch là **hàng chế độ**, xếp theo thứ tự:

1. **Dịch thường** (xanh coban): dịch từng trang, đọc dễ, tải Word.
2. **Giữ định dạng** (xanh mòng két): dịch đè lên đúng bố cục trang gốc, xuất PDF.
3. **Dịch toàn bộ**: mở bảng chọn cách dịch cả tài liệu (xem mục 5).
4. **Tóm tắt** (hổ phách): tóm tắt một trang, một khoảng trang hoặc cả tài liệu.

### Dấu trang (Bookmark) cho PDF

Bấm nút **Dấu trang** (biểu tượng dải ruy băng, cạnh nút tải PDF trên thanh trên trang PDF) để mở bảng dấu trang. Trên điện thoại, bảng mở từ dưới lên.

- **Đánh dấu trang đang xem**: đặt tên nếu muốn (để trống thì tên là "Trang N"), rồi bấm **Đánh dấu trang N**. Trang đã có dấu trang thì nút trên thanh đổi thành dấu tích.
- Bấm một dấu trang để nhảy tới trang đó. Bút chì để đổi tên, thùng rác để xoá.
- Thẻ **Mục lục trong PDF** hiện mục lục tác giả đã tạo sẵn trong tệp (nếu có), bấm để nhảy trang.
- **Tải PDF kèm dấu trang**: tải về tệp PDF có ghi dấu trang của bạn (và giữ mục lục có sẵn). Mở bằng Adobe, Foxit, Chrome hay Google Drive đều thấy ở mục Bookmarks, mang sang máy khác vẫn còn.

Dấu trang lưu trên trình duyệt bạn đang dùng, theo từng tài liệu, và không gửi lên máy chủ. Đổi máy hoặc xoá dữ liệu trình duyệt thì dùng **Tải PDF kèm dấu trang** để giữ lại.

## 5. Dịch từng trang hoặc dịch toàn bộ

- **Dịch trang này**: chỉ dịch trang đang xem (nút xanh giữa bảng dịch khi trang chưa có bản dịch).
- **Dịch toàn bộ** (mục thứ 3 trên hàng chế độ): mở bảng chọn cách dịch cả tệp. Ô xanh lá hiện hạn mức còn lại hôm nay của Level 1. Trong lúc dịch, mục này hiện tiến độ (ví dụ "Đang dịch 40%").
  - **Dịch toàn bộ (Cơ bản)**: nhanh, tiết kiệm. Đủ dùng cho hầu hết tài liệu.
  - **Dịch chuyên sâu**: chất lượng cao hơn, chậm hơn.
  - **Dịch toàn bộ giữ định dạng**: xem mục 7.
- Ô **Tự lập bảng thuật ngữ riêng cho tài liệu** giúp cùng một thuật ngữ được dịch giống nhau ở mọi trang.

![Bảng chọn Dịch toàn bộ tài liệu với ba chế độ và hạn mức Level 1](/huong-dan/anh/08-dich-toan-bo.webp?v=12165 "Dịch toàn bộ: chọn chế độ, xem hạn mức còn lại.")

Nút **Auto** bật **tự dịch khi lật trang**: sang trang nào, trang đó được dịch sẵn.

## 6. Đọc bản dịch song song

Bản dịch hiện ngay khi AI trả về, ngay cạnh trang gốc. Số liệu, thuật ngữ quan trọng được in đậm, bảng biểu được dựng lại thành bảng.

![Trang gốc tiếng Anh bên trái và bản dịch tiếng Việt bên phải](/huong-dan/anh/09-ban-dich-song-song.webp?v=12165 "Đọc song song: trang gốc bên trái, bản dịch bên phải.")

![Bảng TI-RADS trong bản dịch được dựng lại thành bảng tiếng Việt](/huong-dan/anh/09b-bang-trang-2.webp?v=12165 "Bảng trong tài liệu gốc được dịch thành bảng thật, dễ sao chép.")

Bấm nút **Aa** để đổi phông và cỡ chữ bản dịch. Bấm **Tải Word** để tải toàn bộ bản dịch dạng `.docx`, giữ tiêu đề, danh sách và bảng.

**Thấy trang dịch chưa ổn?** Ở cuối bản dịch của mỗi trang (cả Dịch thường và Giữ định dạng) có nút **Báo lỗi trang**. Chọn loại lỗi (sai nghĩa, thiếu chữ, vỡ bố cục, sai thuật ngữ…), ghi thêm vài chữ nếu muốn, rồi bấm **Gửi báo lỗi**. MedTran gửi ảnh trang gốc và ảnh bản dịch cho quản trị để sửa. Chỉ gửi trang **không có thông tin nhận dạng người bệnh**.

## 7. Dịch giữ định dạng và xuất PDF

Thẻ **Giữ định dạng** viết bản dịch tiếng Việt đè lên đúng vị trí chữ trên trang gốc: tiêu đề, cột, bảng, hình ảnh giữ nguyên. Phù hợp khi cần bản dịch trông giống tài liệu gốc.

1. Bấm **Giữ định dạng** trên hàng chế độ.
2. Bấm **Dịch tr.N** (trang đang xem) hoặc **Dịch toàn bộ → Dịch toàn bộ giữ định dạng**.
3. Bấm nút **xuất PDF** để tải tất cả các trang đã dịch về máy.

**Dấu trang trong bản dịch:** tệp PDF gốc có sẵn mục lục (Bookmarks) thì tệp PDF bản dịch tải về cũng có mục lục đó, giữ nguyên cấp chương, mục, tiểu mục và trỏ đúng trang trong bản dịch. Tên các mục được dịch sang tiếng Việt (mục nào chưa dịch được thì giữ tên gốc). Chỉ dịch một khoảng trang thì bản dịch chỉ giữ các mục nằm trong khoảng đó. Dấu trang bạn tự đặt cho tài liệu cũng được ghi kèm, không trùng lặp với mục lục có sẵn.

![Trang dịch giữ định dạng có dấu bản quyền MedTran](/huong-dan/anh/10-giu-dinh-dang.webp?v=12165 "Dịch giữ định dạng: bố cục giống hệt trang gốc. Logo mờ ở giữa trang là dấu bản quyền.")

> **Dấu bản quyền:** với Level 1, 2 và 3, mỗi trang giữ định dạng có logo MedTran rất mờ ở giữa trang (nằm dưới chữ, không che số liệu) và dòng chân trang “Bản dịch tạo bằng MedTran · www.medtran.top · Chỉ dùng cho mục đích cá nhân”. Bản dịch chỉ dùng cho học tập, nghiên cứu cá nhân; không in ấn hay bán lại khi chưa có phép của chủ sở hữu tài liệu gốc.

Các nút **Bố cục** và **Kiểm duyệt** dùng để chỉnh vị trí khung chữ và nhờ AI rà soát lại bản dịch của trang. Trang có chữ nằm trong hình (biểu đồ, ảnh chụp, sơ đồ): bấm **Chữ trong hình** trên thanh công cụ để MedTran đọc và dịch cả chữ trong hình của trang đó. Trên điện thoại, nút này nằm trong menu **⋯**.

## 8. Tóm tắt tài liệu

Bấm **Tóm tắt** (mục cuối trên hàng chế độ) và chọn một trong ba cách: **tóm tắt trang hiện tại**, **tóm tắt khoảng trang tuỳ chọn** hoặc **tóm tắt toàn bộ tài liệu**. Tóm tắt dựa trên các trang đã dịch, nên hãy dịch trước. Bản tóm tắt dùng cùng bảng thuật ngữ với bản dịch và chỉ nêu những gì có trong trang.

![Bản tóm tắt tiếng Việt có ý chính và bảng](/huong-dan/anh/11b-tom-tat.webp?v=12165 "Bản tóm tắt: chủ đề, ý chính, bảng số liệu quan trọng và kết luận.")

## 9. Thuật ngữ

Vào **Cài đặt → Thuật ngữ** để xem và sửa **bảng thuật ngữ** dùng cho mọi tài liệu. Đầu bảng hiện số thuật ngữ đang có. Cách ghi mỗi dòng:

- `tiếng Anh = tiếng Việt`: **bắt buộc**. AI phải dùng đúng cách dịch này; nếu AI để nguyên tiếng Anh, MedTran tự thay.
- `tiếng Anh ~ tiếng Việt`: **theo ngữ cảnh**, cho từ nhiều nghĩa. AI chỉ dùng khi đúng nghĩa.
- Thêm `| tránh: cách dịch 1; cách dịch 2` để cấm những cách dịch không muốn dùng. Thêm `| lĩnh vực: …` hoặc `| nguồn: …` để ghi chú cho mình (không gửi cho AI).
- Chỉ cần ghi một dạng: MedTran tự nhận số nhiều (nodule, nodules), gạch nối (fine-needle, fine needle) và chính tả Anh, Mỹ (tumour, tumor).

Bấm **Cách ghi thuật ngữ** để xem lại hướng dẫn này ngay trong ứng dụng. Gõ vào **ô tìm** để tìm một thuật ngữ, bấm kết quả để nhảy tới dòng đó. Thêm nhanh bằng hai ô **Tiếng Anh**, **Tiếng Việt** và nút **Thêm**; dòng mới hiện ở cuối kèm chữ **Chưa lưu**, nhớ bấm **Lưu bảng thuật ngữ**. Nút **Kiểm tra** báo dòng trùng hoặc ghi sai cú pháp. **Nhập tệp** nhận bảng CSV, TSV hoặc TBX (2 cột tiếng Anh, tiếng Việt); **Xuất** tải bảng về máy dạng CSV, TSV hoặc TBX để mở bằng Excel hay chia sẻ cho đồng nghiệp.

![Thẻ Thuật ngữ trong Cài đặt với bảng thuật ngữ Anh – Việt](/huong-dan/anh/13-thuat-ngu.webp "Bảng thuật ngữ: tìm, thêm, kiểm tra, nhập và xuất; sửa xong bấm Lưu bảng thuật ngữ.")

Hai nút **Khôi phục mặc định** và **Xoá bộ nhớ dịch** nằm riêng bên phải và luôn hỏi lại trước khi làm. Khôi phục mặc định xoá các thuật ngữ bạn tự thêm và không lấy lại được, nên hãy **Xuất** một bản trước. Thuật ngữ mặc định bạn đã xoá sẽ không tự quay lại.

Phía dưới là **thuật ngữ riêng của tài liệu đang mở**, do MedTran tự lập khi dịch toàn bộ.

## 10. Cài đặt

Bấm biểu tượng **bánh răng** để mở Cài đặt. Cài đặt có bốn thẻ (thêm thẻ **Tài liệu đang mở** khi bạn đang mở một PDF). Trên điện thoại, các thẻ xếp thành một hàng, biểu tượng ở trên và tên thẻ ở dưới:

- **Dịch**: chế độ dịch mặc định, tự động dịch trang kế tiếp, **số luồng dịch cùng lúc** (Level 1 và 2 tối đa 3; chọn **Tự động** nếu key hay báo hết lượt) và key đang dùng.
- **Thuật ngữ**: xem mục 9.
- **Hiển thị**: cỡ chữ và kiểu dấu thanh của bản dịch.
- **Tài khoản**: Level hiện tại, hạn mức còn lại hôm nay, lưu trữ online và nút **Đăng xuất**.

![Thẻ Dịch trong Cài đặt: chế độ dịch, số luồng, key](/huong-dan/anh/12-cai-dat-dich.webp?v=12165 "Cài đặt → Dịch.")

![Thẻ Tài khoản: Level, hạn mức hôm nay và lưu trữ online](/huong-dan/anh/15-tai-khoan.webp "Cài đặt → Tài khoản: hạn mức dịch thường, giữ định dạng, tóm tắt còn lại.")

## 11. Lưu bản dịch online và Google Drive

Bản dịch luôn được lưu trên máy bạn. Tệp mở bằng **Mở PDF để dịch** có nhãn **Chưa lưu** ở góc trái thanh trên trang PDF. Để mở lại ở máy khác, bấm **Lưu lên Drive** ngay cạnh nhãn đó và chọn thư mục. Tài khoản chưa mua gói Lưu trữ được **lưu thử 5 trang bản dịch online**.

![Hộp thoại Lưu lên Google Drive: chọn thư mục](/huong-dan/anh/19-luu-dam-may.webp?v=12165 "Lưu lên Drive: chọn thư mục lưu tài liệu.")

Đăng nhập **không** xin quyền Google Drive. MedTran chỉ hỏi khi bạn bấm **Lưu lên Drive**, **Mở từ Drive** hoặc chia sẻ tài liệu đã lưu. Tệp nằm trong thư mục "MedTran" trên Drive của chính bạn. Đang mở một tệp chưa lưu, bấm **Lưu lên Drive** ở thanh trên trang PDF (cạnh nhãn **Chưa lưu**).

![Hộp thoại Google Drive với nút Kết nối và cấp quyền](/huong-dan/anh/18-google-drive.webp?v=12165 "Kết nối Google Drive một lần, sau đó mở PDF trực tiếp từ Drive.")

## 12. Thông báo

Biểu tượng **chuông** trên thanh trên cùng hiện số thông báo chưa đọc từ MedTran: chương trình ưu đãi, thời gian chạy thử, tính năng mới, và kết quả yêu cầu của bạn (nâng cấp, xin thêm trang dịch thử).

Thông báo chung gửi tới mọi tài khoản; tài khoản mới tạo cũng thấy các thông báo chung còn hiệu lực đã gửi trước đó. Một số thông báo chỉ gửi riêng cho bạn hoặc cho nhóm của bạn (ví dụ người dùng Level 2), mục này nằm ở phần **Của bạn**. Thông báo đã hết hạn hoặc đã được MedTran gỡ sẽ tự biến mất khỏi chuông, nên ưu đãi bạn thấy luôn là ưu đãi còn áp dụng. Mỗi tài khoản đánh dấu đã đọc riêng, kể cả khi dùng chung một máy.

![Cửa sổ Thông báo với hai thông báo mới](/huong-dan/anh/17-thong-bao.webp "Cửa sổ Thông báo. Bấm Đã hiểu để đánh dấu đã đọc.")

## 13. Dùng trên điện thoại

MedTran chạy ngay trên trình duyệt điện thoại (Chrome, Safari), không cần cài ứng dụng. Các bước giống trên máy tính, chỉ khác vị trí nút. Nên xoay dọc màn hình và dùng Wi-Fi khi dịch tài liệu dài.

### Đăng nhập và thêm key

1. Mở [www.medtran.top/app/](/app/), bấm **Đăng nhập với Google (Gmail)**.
2. Bấm **ảnh đại diện** ở góc phải trên → **Quản lý API Key**.
3. Bấm **Thêm Key mới**, dán key Gemini bắt đầu bằng `AIza…`, bấm **Dịch thử 1 đoạn** rồi lưu.

![Màn hình đăng nhập MedTran trên điện thoại](/huong-dan/anh/28-dt-dang-nhap.webp "Đăng nhập") ![Bảng tài khoản trên điện thoại với mục Quản lý API Key](/huong-dan/anh/29-dt-menu-tai-khoan.webp "Ảnh đại diện → Quản lý API Key") ![Hộp Quản lý API Keys trên điện thoại](/huong-dan/anh/30-dt-them-key.webp?v=12165 "Thêm Key mới")

> **Mẹo:** lấy key ngay trên điện thoại tại Google AI Studio, bấm giữ để sao chép rồi dán vào MedTran. Xem bài [Lấy API key Google Gemini miễn phí](/bai-viet/lay-api-key-google-gemini-mien-phi/).

### Mở tài liệu PDF

Ở màn hình **Quản lý tài liệu**, hàng nút phía trên có:

- Nút xanh **Mở PDF để dịch**: mở PDF có sẵn trong điện thoại và dịch ngay, không tải lên đâu cả.
- Nút **Lưu lên Drive**: lưu PDF vào Google Drive của bạn để mở lại trên máy khác (lần đầu sẽ hỏi quyền Drive).
- Nút **ổ đĩa** cạnh đó: mở PDF đã lưu trên Google Drive.

![Quản lý tài liệu trên điện thoại](/huong-dan/anh/22-dt-tai-lieu.webp?v=12165 "Nút xanh Mở PDF để dịch, bên dưới là Lưu lên Drive và mở từ Drive") ![Tài liệu PDF vừa mở trên điện thoại](/huong-dan/anh/23-dt-mo-pdf.webp?v=12165 "PDF vừa mở")

### Dịch trên điện thoại

Thanh dưới cùng là nơi điều khiển chính:

- **PDF / Đôi / Dịch**: xem chỉ trang gốc, gốc phía trên và bản dịch phía dưới, hoặc chỉ bản dịch.
- **‹ 1/3 ›**: lật trang.
- **Toàn bộ** (ngôi sao): **Dịch toàn bộ**, chọn **Dịch toàn bộ (Cơ bản)** cho cả tệp. Khi đang dịch, chữ dưới nút đổi thành tiến độ.
- **Trang này** (mũi tên tròn): làm việc của chế độ đang chọn cho trang đang xem: dịch thường hoặc dịch giữ định dạng. Ở chế độ Tóm tắt, nút ghi **Tóm tắt**. Màu nút đổi theo chế độ.

Ở chế độ **Đôi** hoặc **Dịch**, đầu khung bản dịch có **hàng chế độ** chỉ một dòng: **Dịch thường · Giữ định dạng · Dịch toàn bộ · Tóm tắt**. Nút **thanh trượt** ở cuối hàng mở thêm các nút của chế độ đang chọn (dịch chuyên sâu, tải Word, cỡ chữ, tự dịch khi lật trang, xuất PDF…); bấm lại để ẩn, nhường chỗ cho bản dịch.

![Bảng Dịch toàn bộ trên điện thoại](/huong-dan/anh/24-dt-dich-toan-bo.webp?v=12165 "Toàn bộ hoặc Dịch toàn bộ: chọn cách dịch cả tệp") ![Chế độ Đôi trên điện thoại](/huong-dan/anh/26-dt-song-song.webp?v=12165 "Chế độ Đôi: gốc trên, bản dịch dưới") ![Bản dịch toàn màn hình trên điện thoại](/huong-dan/anh/25-dt-ban-dich.webp?v=12165 "Chế độ Dịch: chỉ bản dịch")

### Dịch giữ định dạng và tải PDF trên điện thoại

1. Ở thanh dưới, chọn **Đôi** (hoặc **Dịch**).
2. Trên hàng chế độ, bấm **Giữ định dạng**.
3. Bấm **Trang này** ở thanh dưới (hoặc **Toàn bộ → Dịch toàn bộ giữ định dạng** cho cả tệp).
4. Bấm nút **thanh trượt** ở cuối hàng chế độ, rồi bấm nút xanh lá **PDF** để tải bản dịch giữ bố cục về máy.

![Chế độ Giữ định dạng trên điện thoại với nút Dịch trang này](/huong-dan/anh/31-dt-giu-dinh-dang.webp?v=12165 "Giữ định dạng → Dịch trang này") ![Trang dịch giữ định dạng trên điện thoại](/huong-dan/anh/32-dt-giu-dinh-dang-xong.webp?v=12165 "Trang đã dịch, giữ bố cục") ![Nút thanh trượt và nút PDF trên điện thoại](/huong-dan/anh/33-dt-xuat-pdf.webp?v=12165 "Bấm nút thanh trượt, rồi bấm PDF")

### Tài khoản và đăng xuất

Bấm **ảnh đại diện** (hoặc biểu tượng **người** khi đang mở tài liệu) để xem hạn mức hôm nay. Khi đang mở tài liệu, bảng tài khoản có nút **Nâng cấp & Lưu trữ** ở trên cùng (Level 1 đến 4), rồi chia nhóm: **Công cụ** (API Key, Xin thêm trang dịch thử khi chưa có key, Google Drive, Cài đặt), **Hỗ trợ** (Thông báo, Hỏi MedTran, Hướng dẫn sử dụng, Góp ý), và **Đăng xuất** ở cuối. Khi đăng xuất, bản dịch lưu tạm trên máy được xoá để bảo vệ dữ liệu.

![Bảng Tài khoản trên điện thoại](/huong-dan/anh/27-dt-tai-khoan.webp?v=12165 "Tài khoản")

## 14. Nâng cấp lên Level 2

Khi hết hạn mức Level 1 hoặc cần dịch nhiều, bấm ảnh đại diện → **Nâng cấp & Lưu trữ**. Khi bạn dùng hết hạn mức trong ngày, cửa sổ này cũng tự mở. Gói cao hơn gói bạn đang dùng được chọn sẵn; nếu chọn lại đúng gói đang dùng, nút đổi thành **Gửi yêu cầu gia hạn**. Chọn gói và thời hạn (3 tháng, 6 tháng, 12 tháng; lần mua đầu tiên được chọn thêm **1 tháng dùng thử**, mỗi tài khoản một lần), rồi chuyển khoản theo mã QR và nội dung hiện bên phải. Chuyển xong **không cần bấm gì**: khi Ngân hàng tự động đang bật, cửa sổ hiện **MedTran đang tự kiểm tra tiền về** và kích hoạt ngay khi tiền về đủ và đúng mã, thường trong khoảng nửa phút; cửa sổ tự đổi sang "đã kích hoạt" ngay khi đơn được duyệt. Cứ để cửa sổ mở trong lúc chờ (tối đa 30 phút; hết thời gian thì bấm **Kiểm tra lại**). Đã chuyển mà chưa thấy kích hoạt, bấm **Báo quản trị viên duyệt** để quản trị viên kiểm tra và kích hoạt, thường trong ngày. Khi Ngân hàng tự động đang tắt hoặc tạm ngưng (ví dụ trong lúc bảo trì), cửa sổ hiện nút **Tôi đã chuyển khoản** như trước (có thể bấm "+ Thêm ghi chú" trước nếu cần); bấm xong bạn nhận thông báo "Đã gửi yêu cầu nâng cấp, đang chờ duyệt" ở biểu tượng **chuông** và quản trị viên kích hoạt. Khi xong, chuông tự mở thông báo **Nâng cấp thành công** kèm ngày hết hạn, Level mới áp dụng ngay. Chuyển thiếu thì chuyển bù phần còn lại với cùng nội dung, MedTran cộng dồn hai lần chuyển. Khi MedTran đang chạy thử chưa nhận chuyển khoản, nút là **Gửi yêu cầu nâng cấp**, không cần chuyển tiền. Mở cửa sổ mà chưa chuyển khoản thì sau 24 giờ đơn tạm đóng; mở lại cùng gói và thời hạn vẫn dùng đúng mã cũ, và tiền chuyển theo mã cũ vẫn được nhận.

![Cửa sổ Nâng cấp tài khoản với các gói và mã QR minh hoạ](/huong-dan/anh/21-nang-cap.webp "Cửa sổ Nâng cấp. Mã QR và số tài khoản trong ảnh chỉ để minh hoạ; số thật hiện trong ứng dụng.")

**Chuyển khoản ngay trên điện thoại đang dùng MedTran?** Bấm **Lưu ảnh QR** dưới mã QR. Trên iPhone, bảng chia sẻ mở ra: chọn **Lưu hình ảnh**; trên Android hoặc máy tính, ảnh được tải về máy. Ảnh có sẵn mã QR, số tiền và mã chuyển khoản. Mở ứng dụng ngân hàng, chọn quét mã QR, rồi chọn ảnh vừa lưu trong thư viện. Nếu bảng chia sẻ không mở, nhấn giữ ảnh QR rồi chọn **Lưu vào Ảnh**.

Sau khi lên Level 2, ô trong **Quản lý API Keys** đổi thành "không giới hạn lượt dịch mỗi ngày".

### Mã khuyến mại

Nếu có mã khuyến mại, nhập vào ô **Mã khuyến mại** ngay dưới danh sách gói trong cửa sổ Nâng cấp rồi bấm **Áp dụng**. Có hai loại mã. **Mã giảm giá** giảm theo % cho các gói ghi trong mã: giá trên thẻ gói, số tiền và mã QR đổi theo ngay, bạn chuyển khoản và bấm **Tôi đã chuyển khoản** như bình thường. Mã giảm giá không cộng thêm vào khuyến mãi ra mắt; gói nào đang có mức giảm cao hơn thì giữ mức cao hơn. **Mã nhận quà** cấp ngay khi bấm Áp dụng (ví dụ Level 2 trong 30 ngày, gói Lưu trữ, hoặc 1 key hỗ trợ), chuông báo kết quả. Mỗi mã có số lượt và ngày kết thúc; mỗi tài khoản dùng mỗi mã một lần. Mã hết lượt, hết hạn hoặc tạm dừng thì ô báo lý do.

### Gói Hỗ trợ lấy key

Nếu thấy tự lấy key khó quá, mở **Quản lý API Keys** (biểu tượng chìa khoá) và bấm nút **Hỗ trợ lấy key** ngay dưới tiêu đề Kho lưu trữ Key. Gói mua một lần, thanh toán riêng với các gói Level: màn hình mua riêng, mã chuyển khoản riêng bắt đầu bằng **MK**, và không đổi Level bạn đang dùng. Chuyển khoản theo mã QR rồi bấm **Tôi đã chuyển khoản**. Khi quản trị viên xác nhận, chuông báo **Đã cấp key hỗ trợ** và Kho API Key có thêm dòng **Key hỗ trợ (đã mua)**. Bạn không cần dán key: key chạy qua máy chủ MedTran và dùng được ở mọi Level. Key do MedTran cấp từ nhà cung cấp AI khác Google; lượt dùng của key do nhà cung cấp đó quy định. Mua lại để được thêm key. Nếu quản trị viên thu hồi key (ví dụ khi hoàn tiền), chuông báo **Key hỗ trợ đã bị thu hồi** kèm lý do nếu có, và dòng Key hỗ trợ biến mất khỏi Kho API Key.

![Quản lý API Keys của tài khoản Level 2](/huong-dan/anh/20-level2-key.webp?v=12165 "Level 2: không giới hạn lượt dịch, vẫn 1 key Gemini.")

## Câu hỏi thường gặp

**Báo "Không tìm thấy API Key khả dụng"?** Bạn chưa thêm key hoặc key bị Google khoá. Mở Quản lý API Keys, bấm Dịch thử; nếu lỗi, tạo key mới trên Google AI Studio.

**Hết trang dịch thử mà chưa cài được key?** Bấm **Xin thêm trang dịch thử** (trong Quản lý API Keys hoặc menu tài khoản), chọn lý do rồi gửi. Kết quả hiện ở chuông thông báo.

**Nhập mã khuyến mại ở đâu?** Ảnh đại diện → **Nâng cấp & Lưu trữ**, ô **Mã khuyến mại** dưới danh sách gói. Mã giảm giá đổi số tiền cần chuyển; mã nhận quà cấp ngay.

**Không tự tạo được key Gemini?** Mở Quản lý API Keys, bấm **Hỗ trợ lấy key** để mua gói (thanh toán riêng, mã chuyển khoản MK…); quản trị viên xác nhận xong, key được cấp sẵn trong Kho API Key.

**Dịch chậm hoặc báo key hết lượt?** Key miễn phí của Google có giới hạn số yêu cầu mỗi phút. Vào Cài đặt → Dịch, chọn số luồng **Tự động** hoặc **1**, rồi dịch tiếp.

**PDF là ảnh scan có dịch được không?** Có. MedTran tự đọc chữ trên ảnh trang, nhưng chậm hơn trang có lớp chữ.

**Bản dịch có chính xác tuyệt đối không?** Không. Bản dịch do AI tạo, chỉ để tham khảo. Hãy đối chiếu bản gốc với liều thuốc, chỉ định và số liệu quan trọng.

**Đăng nhập báo "Tài khoản này đã bị quản trị viên xoá"?** Tài khoản của bạn tạm bị khoá đăng nhập, nhưng tài liệu, bản dịch, key và Level vẫn được giữ nguyên. Gửi tin nhắn qua trang [Liên hệ](/lien-he/) nếu bạn nghĩ đây là nhầm lẫn; quản trị viên có thể khôi phục tài khoản như cũ.

**Đăng nhập báo "Tài khoản này đã bị quản trị viên xoá vĩnh viễn"?** Email của bạn đang bị chặn vì tài khoản đã bị xoá hẳn trước đây. Gửi tin nhắn qua trang [Liên hệ](/lien-he/); quản trị viên có thể bỏ chặn để bạn đăng nhập lại như tài khoản mới, nhưng tài liệu và bản dịch cũ không lấy lại được.

**Bản dịch có bị người khác xem không?** Không. Tài liệu và bản dịch chỉ chủ tài khoản xem được, trừ khi bạn chủ động chia sẻ. Xem [Chính sách riêng tư](/privacy.html).

Cần hỗ trợ thêm? Gửi tin nhắn qua trang [Liên hệ](/lien-he/).
