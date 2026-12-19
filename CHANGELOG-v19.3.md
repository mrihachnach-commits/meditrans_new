# MedTran v19.3 (19/12/2026): trạm dự phòng, nhanh hơn, sửa nhấp nháy, tổng quan kinh doanh, dấu trang trong bản dịch

## 1. Máy trạm dự phòng (nhiều máy, mỗi lúc một máy đọc MB)

- Mỗi máy trạm có **mã riêng** và **tên** (đặt khi tạo, đổi tên được sau). Tối đa 5 máy. Thu hồi từng máy riêng.
- **Chỉ một máy đăng nhập MB mỗi lúc.** MedTran giữ "lượt đọc" (lease 3 phút) cho một máy; các máy khác chỉ báo về MedTran ("Chờ sẵn"), không đụng tới MB. Không có chuyện hai máy cùng đăng nhập MB.
- Máy đang đọc **im lặng quá 3 phút**, hoặc đọc MB **lỗi mạng liền 3 lần** trong khi máy khác vẫn chạy (máy lỗi nhường 15 phút): máy chờ nhận việc ở lần hỏi kế tiếp. Telegram báo "🔁 Trạm dự phòng nhận việc: … thay …". Máy cũ quay lại thì chỉ chờ.
- Trang **Quản trị → Ngân hàng tự động → MB Bank**, mục 3:
  - luôn hiện **"X/Y máy trạm đang liên lạc"** (cả ở thẻ Tổng quan);
  - danh sách từng máy: tên, nhãn **Đang đọc MB / Chờ sẵn / Mất kết nối / Tạm dừng / Chưa kết nối**, lần liên lạc cuối, lần đọc MB cuối, bản chương trình, tên máy Windows, lỗi gần nhất;
  - nút mỗi máy: **Đổi tên**, **Giao đọc MB**, **Tạm dừng / Chạy lại**, **Thu hồi**;
  - ô tên + nút **Tạo mã trạm / Thêm máy trạm**.
- Tin Telegram "mất kết nối" chỉ gửi khi **không còn máy nào** liên lạc; "đã kết nối lại" và "nhận việc" ghi tên máy.
- Máy chủ chỉ lưu dấu băm của từng mã. Trạng thái gửi về trình duyệt và Telegram chỉ có 4 ký tự cuối của mã.

## 2. Lệnh /tram trên Telegram

- Gõ **/tram** (hoặc /trạm) trong nhóm/cuộc trò chuyện Telegram đã kết nối với MedTran. Chỉ trả lời **đúng cuộc trò chuyện đó** và **người có quyền duyệt đơn**; nơi khác, người khác: bot im lặng.
- Bot trả lời "📡 Trạm MB ở nhà: X/Y máy đang liên lạc", mỗi máy một dòng (🟢 đang đọc MB / 🟡 chờ sẵn / 🔴 mất kết nối / ⏸ tạm dừng, lần liên lạc cuối, bản, lỗi), kèm nút **Giao đọc MB**, **Tạm dừng**, **Chạy lại** từng máy, **Làm mới**, và đường mở trang Quản trị. Mỗi lần bấm được ghi vào nhật ký quản trị. Không bao giờ hiện mã trạm.

## 3. Nhịp đọc MB: chỉ đọc khi có đơn

| Tình huống | Trạm làm gì |
|---|---|
| Không có đơn nào chờ tiền | **Không đụng tới MB.** Máy đang giữ lượt báo về MedTran 30 giây/lần; máy chờ 60 giây/lần. Trạng thái "đang liên lạc" dựa trên các lần báo này, không dựa trên MB. |
| Có khách đang ở màn chuyển khoản, hoặc đơn vừa tạo/cập nhật trong 10 phút | Đọc MB **20 giây/lần** |
| Chỉ còn đơn cũ hơn (khách đã đóng trang) | Đọc MB **3 phút/lần** (đơn đã báo chuyển khoản trong 24 giờ, đơn vừa lấy mã trong 3 giờ) |
| Quản trị bấm **Kiểm tra ngay** | Đọc một lần ở lần báo kế tiếp |
| MB lỗi mạng | Đợi lâu dần 1, 2, 4… tối đa 15 phút (như v19.2) |
| MB từ chối mật khẩu | Dừng hẳn, chờ bấm Thử lại (như v19.2) |

- Trạm **giữ phiên MB** giữa các lần đọc; hết đơn chờ 15 phút thì bỏ phiên (mỗi lần đăng nhập MB có thể gửi email báo đăng nhập).
- So với v19.2 (đọc 60 giây/lần mỗi khi có đơn chờ, kể cả đơn cũ tới 7 ngày): lúc có khách chờ đọc dày hơn (20 giây), nhưng phần lớn thời gian (không có đơn, hoặc chỉ đơn cũ) đọc ít hơn hẳn.

## 4. Nhanh hơn: từ hơn 2 phút xuống khoảng nửa phút

- **Trước (v19.2):** trạm đọc MB tối đa 60 giây/lần, rồi cửa sổ Nâng cấp của khách 60 giây mới hỏi lại máy chủ một lần → chậm nhất khoảng 60 + 60 giây + thời gian đọc MB, tức **hơn 2 phút** (đúng như anh thấy).
- **Sau (v19.3):**
  - trạm đọc MB 20 giây/lần khi có khách chờ (cửa sổ khách báo cho máy chủ "khách đang chờ");
  - cửa sổ khách **nghe trực tiếp đơn** (Firestore), đơn được duyệt là cửa sổ đổi ngay, không chờ lượt hỏi;
  - cửa sổ khách hỏi máy chủ ngay lần đầu, rồi theo nhịp máy chủ gợi ý (20 giây khi dùng trạm hoặc SePay, 60 giây khi máy chủ tự đọc MB).
- **Đo (kiểm thử tự động, MB giả, đồng hồ giả theo đúng nhịp của trạm), 8 lần:** tiền vào → đơn duyệt sau **3 đến 17 giây**. Chưa tính thời gian MB thật trả lời (vài giây; lần đầu đăng nhập kèm captcha lâu hơn). Ước tính thực tế: thường **10–30 giây**.
- Nếu quy tắc Firestore không cho khách đọc đơn của chính mình, cửa sổ tự quay về hỏi máy chủ 20 giây/lần (vẫn nhanh hơn trước).

## 5. Sửa lỗi nhấp nháy khi đăng nhập Quản trị

- **Nguyên nhân:** App truyền cho bảng Quản trị một hàm lấy mã đăng nhập viết kiểu "tạo mới mỗi lần vẽ". Các thẻ Quản trị (Ngân hàng tự động, Doanh thu, Telegram…) tải lại dữ liệu mỗi khi hàm đó đổi. Nên mỗi lần App vẽ lại (thông báo, đồng hồ, dữ liệu mới), mọi thẻ đang mở tải lại. Nếu một lần tải bị lỗi, thông báo lỗi lại làm App vẽ lại → tải lại → lỗi → vòng lặp không dứt: trang nháy liên tục.
- Mô phỏng trước khi sửa: khoảng 120 lần vẽ lại và 115 lần gọi máy chủ mỗi giây. Sau khi sửa: 1 lần gọi khi mở thẻ, không lặp, kể cả khi máy chủ lỗi.
- **Chỉ tài khoản Quản trị** bị (lỗi nằm ở bảng Quản trị). Tài khoản thường **không bị**, đã thử mô phỏng.
- Sửa: hàm lấy mã đăng nhập và hàm tải lại danh sách người dùng giữ cố định suốt phiên (`src/App.tsx`).

## 6. Nhãn nguồn tiền đúng (MB Bank / SePay)

- Mọi màn đơn hàng (Yêu cầu nâng cấp, Doanh thu, Telegram) trước đây ghi "SePay ghi nhận tiền về" cho cả tiền về qua MB. Nay ghi đúng **"MB Bank ghi nhận tiền về"** / **"SePay ghi nhận tiền về"**, cột nguồn trong bảng doanh thu và tệp CSV ghi "MB Bank".
- Đơn cũ cũng hiện đúng: nguồn đã được lưu đúng từ trước, chỉ phần hiển thị bị sai.

## 7. Chữ tiếng Việt vỡ trong cửa sổ .bat

- Cửa sổ cmd của Windows (bảng mã, phông chữ cũ) hay vỡ chữ có dấu. Từ v19.3, **mọi chữ in ra cửa sổ** (cài đặt, kiểm tra, gỡ, và chữ của chương trình trạm) **viết không dấu**, chắc chắn đọc được trên mọi máy.
- `nhat-ky.txt` vẫn ghi **đủ dấu** (UTF-8). `kiem-tra.bat` in 15 dòng nhật ký cuối dạng bỏ dấu.
- `DOC-TRUOC.txt`, `HUONG-DAN-TRAM-MB.txt` vẫn có dấu, mở bằng Notepad.

## 8. Chính sách của MB với việc đọc giao dịch tự động (tìm hiểu 19/12/2026)

- **Điều khoản dịch vụ MB điện tử** (bản đăng trên online.mbbank.com.vn) không có câu nào cấm đích danh phần mềm hay công cụ tự đọc giao dịch. Nhưng có các điều liên quan:
  - khách hàng phải làm theo hướng dẫn sử dụng của MB (2.1.2) và các quy định của MB (5.2.2);
  - tự quản lý, giữ kín tên truy cập, mật khẩu, thiết bị xác thực (5.2.5, 7.1) và chịu trách nhiệm nếu để lộ hoặc để người khác dùng (5.2.9);
  - **MB có quyền khoá, tạm dừng, chấm dứt dịch vụ** khi khách không tuân thủ điều khoản/quy định, hoặc khi có rủi ro, giả mạo, gian lận (9.1);
  - sai đăng nhập 5 lần thì MB khoá truy cập (6.1.3).
- MB có **Open API chính thức** (đẩy biến động số dư qua đối tác như GPM Pay), cho cả tài khoản cá nhân, đăng ký bằng CCCD và mã OTP. Bài giới thiệu của chính đối tác nói cách đăng nhập tự động không chính thức "dễ bị khoá phiên, vi phạm điều khoản" (đây là lời của bên bán dịch vụ).
- **Kết luận:** thư viện `mbbank` là cách không chính thức, nằm trong vùng xám: không bị cấm đích danh, nhưng MB có quyền khoá phiên, khoá đăng nhập hoặc chặn địa chỉ mạng bất cứ lúc nào, và không có cam kết nào. Mật khẩu chỉ nằm trên máy chủ của anh (mã hoá) và trạm của anh, không đưa cho bên thứ ba.
- **Đã điều chỉnh để giảm rủi ro:** chỉ đọc khi có đơn chờ; 20 giây/lần chỉ khi có khách đang chờ, còn lại 3 phút/lần; giữ phiên thay vì đăng nhập lại; đợi lâu dần khi lỗi; dừng hẳn khi MB từ chối mật khẩu (không chạm mốc 5 lần sai); chỉ một máy đăng nhập mỗi lúc; đọc qua mạng gia đình như người dùng thường. **Không** dùng proxy/VPN đổi địa chỉ để vượt chặn.
- Nếu muốn chắc chắn lâu dài: cân nhắc Open API chính thức của MB qua đối tác (có thể mất phí), hoặc giữ SePay làm đường dự phòng.

Nguồn:
- [Điều kiện, điều khoản sử dụng dịch vụ MB điện tử](https://online.mbbank.com.vn/assets/doc/eMB_Terms_and_Conditions.pdf)
- [API MB Bank: giải pháp MB Open API chính thức từ GPM Pay (Viblo)](https://viblo.asia/p/api-mb-bank-giai-phap-mb-open-api-chinh-thuc-tu-gpm-pay-G24B8m6GLz3)
- [Thư viện mbbank (không chính thức)](https://github.com/CookieGMVN/mbbank)

## 9. Trang Tổng quan kinh doanh

- Đường dẫn riêng: **https://www.medtran.top/app/tong-quan**. Chỉ tài khoản quản trị chính, hoặc phó quản trị có đủ quyền Doanh thu, Thống kê và Thành viên mới xem được. Máy chủ kiểm tra quyền ở mỗi lần lấy số, nên người khác có đường dẫn cũng chỉ thấy màn hình "không có quyền". Trang không được máy tìm kiếm lập chỉ mục. Trong cửa sổ Quản trị có nút **Tổng quan kinh doanh** ở góc trên, mở trang này trong thẻ mới.
- Một màn hình duy nhất, không cuộn, hợp để treo trên máy tính bảng hoặc màn hình máy tính (có nút toàn màn hình). Điện thoại vẫn xem được, các ô xếp gọn lại và ẩn bớt phần phụ.
- Hàng số chính (hôm nay): doanh thu, số người trả tiền, thành viên mới (kèm tổng thành viên và số người còn hạn trả phí), trang dịch thành công, trang dịch lỗi (kèm tỉ lệ lỗi 7 và 30 ngày), số người dịch.
- Hai biểu đồ 30 ngày: doanh thu, trang dịch (thành công và lỗi). Rê chuột hoặc chạm vào cột để xem số từng ngày.
- Ba khung: đơn đang chờ (chờ duyệt tay, chờ tiền về, vài đơn mới nhất với email đã che bớt), máy trạm MB (bao nhiêu máy liên lạc, máy nào đang đọc), dịch theo loại và lỗi trong tháng theo lý do.
- Tự làm mới mỗi 30 giây, chỉ thay số, không tải lại cả trang nên không nhấp nháy. Thẻ trình duyệt bị ẩn thì tạm dừng, mở lại là lấy số ngay. Mất mạng thì giữ số cũ và báo nhỏ "Đang thử kết nối lại".
- Tiết kiệm lượt đọc Firestore: số liệu 30 ngày tính lại tối đa 5 phút một lần và lưu sẵn, số trong ngày dùng phép đếm của Firestore. Tổng trang dịch theo tháng được cộng dồn vào một tài liệu riêng ở mỗi lần dịch; lần đầu mở trang, máy chủ cộng lại tháng này và tháng trước từ số liệu cũ một lần, nên lần mở đầu tiên có thể chậm vài giây.

## 10. Bản dịch PDF giữ dấu trang của tệp gốc

- Tệp PDF gốc có mục lục (Bookmarks) thì tệp PDF bản dịch giữ định dạng tải về cũng có mục lục đó, giữ cấp cha/con (chương, mục, tiểu mục) và trỏ đúng trang trong bản dịch.
- Tên mục được dịch sang tiếng Việt bằng Gemini, theo lô; tiêu đề thông dụng (Abstract, Introduction, References…) dịch ngay trên máy. Mục đã là tiếng Việt hoặc chỉ là số thì giữ nguyên. Dịch tên lỗi hoặc chưa có key thì vẫn có dấu trang với tên gốc, không làm hỏng việc tải PDF. Tài liệu trên 30 mục thì hiện thông báo đang dịch tên dấu trang.
- Bản dịch khác số trang bản gốc (chỉ dịch một khoảng trang, hoặc có trang lỗi bị bỏ): mỗi mục trỏ trang đầu tiên còn lại trong đúng phần của nó; mục không còn trang nào trong bản dịch thì bỏ, trừ khi còn mục con.
- Dấu trang bạn tự đặt cho tài liệu được ghi kèm ở đầu, đổi sang số trang mới, không trùng với mục lục có sẵn (cùng trang, cùng tên thì chỉ giữ một).
- Thông báo tải xong cho biết bản dịch có bao nhiêu dấu trang.

## 11. Cập nhật từ v19.2

- **Máy chủ:** triển khai v19.3 lên Vercel như thường lệ. Không thêm biến môi trường.
- **Trạm đang cài:** vẫn chạy với máy chủ v19.3 (đã thử bằng đúng chương trình v19.2), mã cũ vẫn dùng được, trên web hiện tên "Máy 1" (đổi tên được). Hồ sơ trạm tự chuyển sang kiểu nhiều máy ở lần liên lạc đầu.
- Nên cập nhật trạm để có nhịp 20 giây và chữ không vỡ: tải `tram-mb.zip` mới ở mục 3, giải nén, chạy `cai-dat.bat`, đến dòng dán mã thì **nhấn Enter** để giữ mã cũ.
- Thêm máy dự phòng: xem HUONG-DAN-TRAM-MB.md, mục "Thêm máy dự phòng".

## Kiểm thử

- Máy chủ + chương trình trạm (Firestore giả lập, MB giả): **37 nhóm đạt**, trong đó có: hai máy chỉ một máy đăng nhập MB; không có đơn thì không gọi MB; nhịp 20 giây / 3 phút; máy chính im lặng thì máy chờ nhận việc và Telegram báo; giao đọc MB, tạm dừng, đổi tên, thu hồi từng máy; /tram chỉ trả lời đúng nhóm và người có quyền, không lộ mã; tối đa 5 máy; hồ sơ trạm kiểu v19.2 tự chuyển; chương trình trạm v19.2 thật vẫn chạy với máy chủ mới; đo thời gian duyệt; Tổng quan kinh doanh (chặn người thường và phó quản trị thiếu quyền, đối chiếu doanh thu, người trả tiền, thành viên mới, trang dịch với dữ liệu thật trong Firestore giả lập, che email, cộng lại tháng cũ một lần, bộ nhớ đệm).
- Giao diện (jsdom): **21 nhóm đạt**, gồm danh sách máy trạm, thêm máy dự phòng, các nút từng máy, cửa sổ Nâng cấp đổi ngay khi đơn được duyệt, Tổng quan kinh doanh (làm mới 30 giây giữ nguyên khung, tạm dừng khi thẻ ẩn, mất mạng giữ số cũ, người không đủ quyền không gọi máy chủ), dấu trang PDF.
- Dấu trang trong bản dịch: **7 nhóm đạt** trên PDF mẫu có mục lục 3 cấp tạo bằng công cụ khác (reportlab): xuất đủ trang, khoảng trang 4–9, bản dịch thiếu trang 2/4/7/10, gộp dấu trang riêng không trùng, dịch tên lỗi, sách 900 mục, tệp không có mục lục. Tệp xuất ra được đọc lại bằng hai trình đọc khác nhau (pdf.js và pypdf) cho cùng kết quả.
- Mô phỏng toàn bộ App với tài khoản Quản trị và tài khoản thường: hết vòng lặp nhấp nháy; trang /app/tong-quan chỉ gọi máy chủ một lần mỗi lượt làm mới.
- `tsc` sạch, `npm run build` chạy được.
- **Chưa thử được:** Windows thật (cửa sổ cài đặt, hai máy thật thay nhau), MB thật, Telegram thật, quy tắc Firestore thật cho việc nghe trực tiếp đơn, và hình dáng trang Tổng quan trên trình duyệt thật (không có trình duyệt để chụp màn hình; bố cục đã soát theo từng cỡ màn hình).
