# Hướng dẫn bật Ngân hàng tự động (MedTran v19.2)

Tiền về tài khoản với nội dung là mã chuyển khoản (`MT…` hoặc `MK…`) và đủ số tiền thì MedTran tự nâng cấp, báo người dùng và báo Telegram. Có hai nguồn, bật một hoặc cả hai:

- **MB Bank (miễn phí):** máy chủ MedTran đăng nhập internet banking MB bằng tài khoản của anh, chỉ đọc lịch sử tiền vào. Không mất phí giao dịch.
- **SePay:** SePay báo cho MedTran ngay khi có tiền vào. Gói Free có giới hạn số giao dịch mỗi tháng.

Cả hai đang **tắt** sau khi cài. Khi tắt, mọi thứ chạy như cũ: khách bấm "Tôi đã chuyển khoản", anh duyệt tay trong app hoặc trên Telegram. Hướng dẫn này cũng có ngay trong app: **Quản trị → Ngân hàng tự động**.

## Có gì mới ở v19.3

- **Máy trạm dự phòng:** mỗi máy một mã, có tên; chỉ một máy đọc MB, máy kia chờ sẵn và tự nhận việc khi máy chính im lặng quá 3 phút. Trang Quản trị hiện "X/Y máy trạm đang liên lạc" và danh sách từng máy (Đổi tên, Giao đọc MB, Tạm dừng, Thu hồi). Chi tiết: HUONG-DAN-TRAM-MB.md, mục "Thêm máy dự phòng".
- **Lệnh /tram trên Telegram** (nhóm quản trị đã kết nối, người có quyền duyệt): xem máy nào đang chạy, giao đọc MB cho máy khác, tạm dừng một máy.
- **Nhịp đọc MB theo đơn:** không có đơn chờ thì trạm không đụng tới MB; khách đang ở màn chuyển khoản thì đọc 20 giây/lần; đơn cũ hơn 10 phút thì 3 phút/lần.
- **Nhanh hơn:** cửa sổ Nâng cấp của khách nghe trực tiếp đơn, được duyệt là đổi ngay; thường khách được nâng cấp trong khoảng nửa phút (trước đây có lúc hơn 2 phút).
- Các màn đơn hàng ghi đúng nguồn **"MB Bank ghi nhận tiền về"** hay **"SePay ghi nhận tiền về"** (cả đơn cũ).

## Có gì mới ở v19.2: trạm ở nhà

Đã kiểm chứng (bằng tệp thử trên Vercel và trên hosting): **MB không trả lời các máy chủ trên mạng**, kể cả hosting ở Hà Nội. Vì vậy từ v19.2, việc đăng nhập MB làm bằng **trạm ở nhà**: một chương trình nhỏ chạy trên máy Windows ở nhà, đọc MB qua mạng gia đình rồi gửi giao dịch về MedTran. Phần đối soát, tự duyệt, Telegram vẫn như dưới đây.

- Bước 1 (`BANK_SECRET`) và bước 2 (tài khoản MB trên web) **giữ nguyên**.
- Thêm bước 3 **Chọn ai đăng nhập MB** → **Trạm ở nhà**, tạo mã trạm, cài chương trình trên máy ở nhà. Hướng dẫn từng bước: tệp **HUONG-DAN-TRAM-MB.md** (cũng có trong thư mục chương trình trạm).
- Ở chế độ trạm, mục "Khi nào MedTran đọc MB" và mục "quá giờ chờ" bên dưới không còn áp dụng: trạm tự hỏi MedTran (v19.3: khoảng 30 giây một lần) và chỉ đăng nhập MB khi có đơn chờ tiền.

## Có gì mới ở v19

- Tài khoản MB **nhập ngay trong trang quản trị**, không phải đặt trên Vercel nữa. Vercel chỉ giữ **một mã bí mật** (`BANK_SECRET`) để máy chủ mã hoá và mở khoá tài khoản đó.
- Màn chuyển khoản của khách **tự kiểm tra tiền về mỗi 60 giây**, không còn nút "Tôi đã chuyển khoản" khi Ngân hàng tự động đang bật.
- **Duyệt tay qua Telegram vẫn giữ** làm dự phòng (xem mục "Khi tự động lỗi").

## Cách đối soát (chung cho hai nguồn)

- **Đủ hoặc thừa tiền** → tự nâng cấp, báo người dùng, báo Telegram "Đã duyệt … (tự động)".
- **Thiếu tiền** → chưa duyệt, ghi lại số đã nhận và báo Telegram. Khách chuyển bù thì **cộng dồn**, đủ là tự duyệt.
- **Sai mã, thiếu mã, đơn đã xử lý, lỗi khi duyệt** → không duyệt, báo Telegram kèm nút để anh xem và duyệt tay.
- Mỗi giao dịch chỉ được tính **một lần**, kể cả khi cả MB Bank và SePay cùng thấy.

## A. Bật MB Bank

**Bước 1. Đặt mã bí mật trên Vercel** (làm một lần)
1. Tự nghĩ một chuỗi ngẫu nhiên **ít nhất 24 ký tự** (chữ hoa, chữ thường, số). Ví dụ cách tạo: dùng trình quản lý mật khẩu tạo một mật khẩu 32 ký tự. Không dùng lại mật khẩu MB.
2. Vercel → dự án MedTran → **Settings → Environment Variables** → thêm `BANK_SECRET` = chuỗi đó (môi trường **Production**).
3. **Deployments → Redeploy** bản mới nhất.

Mã này không cần nhớ và không gửi cho ai. Đổi hoặc xoá `BANK_SECRET` thì tài khoản MB đã lưu không mở được nữa: MedTran báo "mã bí mật đã đổi" và anh nhập lại tài khoản ở bước 2.

**Bước 2. Nhập tài khoản MB trong MedTran**
1. Mở **Quản trị → Ngân hàng tự động → MB Bank**. Mục 1 phải báo đã có mã bí mật.
2. Ở mục 2, nhập **Tên đăng nhập** internet banking MB (thường là số điện thoại), **Mật khẩu**, và **Số tài khoản nhận tiền** (để trống thì dùng số ở *Quản trị → Gói & bảng giá*).
3. Bấm **Lưu tài khoản**. Trang chỉ hiện lại "tên đăng nhập …xx, tài khoản nhận …1234". Mật khẩu không bao giờ hiện lại.
4. Đổi mật khẩu MB sau này: nhập mật khẩu mới rồi Lưu. Để trống ô mật khẩu thì giữ mật khẩu cũ. Bấm **Xoá** để gỡ tài khoản khỏi MedTran (MB Bank tự tắt).

**Bước 3. Bật và thử**
1. Giữ **Tự duyệt khi đủ tiền**, bấm **Bật**.
2. Bấm **Kiểm tra ngay**. Thấy dòng "Đã đọc MB: … giao dịch tiền vào mới…" là chạy được.
3. Thử thật: dùng một tài khoản phụ mở cửa sổ Nâng cấp, chuyển đúng số tiền với mã, để nguyên cửa sổ. Trong khoảng một hai phút tài khoản phụ được nâng cấp mà không phải bấm gì.

Lần bật đầu chỉ xét giao dịch từ lúc bật trở đi (giao dịch cũ không bị duyệt lại).

**Khi nào MedTran đọc MB**
- Không có đơn nào đang chờ tiền thì MedTran **không đăng nhập MB**.
- Khách mở màn chuyển khoản có mã: trang của khách nhờ máy chủ kiểm tra **mỗi 60 giây**, tối đa 30 phút. Lần đầu sau 60 giây kể từ khi hiện mã. Các lần đọc MB cách nhau ít nhất 20 giây dù nhiều khách cùng chờ.
- Hết 30 phút chưa thấy tiền, cửa sổ hiện nút **Kiểm tra lại** và đường **Báo quản trị viên duyệt**.
- Anh bấm **Kiểm tra ngay** bất cứ lúc nào.

**Bước 4 (không bắt buộc). Đọc định kỳ bằng dịch vụ hẹn giờ miễn phí**
Dùng khi khách hay chuyển xong rồi đóng trang ngay.
1. Ở thẻ MB Bank, mục "Khi nào MedTran đọc MB" có **địa chỉ hẹn giờ** (tạo từ `BANK_SECRET`). Chép địa chỉ đó.
2. Ở cron-job.org (hoặc dịch vụ tương tự), tạo lịch gọi địa chỉ đó mỗi 5–10 phút.
3. Lần gọi nào không có đơn chờ tiền thì MedTran không đăng nhập MB.

Địa chỉ này có khoá riêng; đừng đăng công khai. Đổi `BANK_SECRET` thì địa chỉ đổi theo, nhớ sửa trên dịch vụ hẹn giờ. Nếu đã đặt `BANK_CRON_SECRET` từ v18 thì cách cũ (header `Authorization: Bearer …`) vẫn chạy.

**Khi MB từ chối đăng nhập** (sai mật khẩu, tài khoản bị khoá…): MedTran **dừng ngay**, không thử lại để tránh khoá tài khoản, báo Telegram và hiện khung "Đang tạm dừng". Màn chuyển khoản của khách tự quay về nút "Tôi đã chuyển khoản" để anh duyệt tay. Lưu lại tài khoản đúng ở mục 2, rồi bấm **Thử lại**.

**Nếu anh đã đặt MBBANK_USERNAME / MBBANK_PASSWORD từ v18**
Vẫn chạy được, MedTran dùng chúng khi chưa lưu tài khoản trong app (thẻ MB Bank ghi "Đang dùng tài khoản ở biến môi trường"). Sau khi lưu tài khoản trong app, nên xoá hai biến đó trên Vercel và Redeploy để mật khẩu chỉ còn một nơi.

**Lưu ý trước khi bật MB Bank**
- Đây là mã nguồn mở không chính thức (dựa trên thư viện `mbbank`, giấy phép MIT), không phải dịch vụ của MB. MB đổi trang đăng nhập thì có thể ngừng chạy cho tới khi được cập nhật; lúc đó MedTran báo Telegram và anh duyệt tay như cũ.
- Điều khoản internet banking của MB có thể không cho phép phần mềm tự đăng nhập.
- Khi có khách chờ tiền, máy chủ đăng nhập MB nhiều lần trong ngày. App MB có thể báo đăng nhập mới, hoặc đăng xuất phiên internet banking khác của anh trên trình duyệt.
- Phần này **chỉ đọc**, không có chức năng chuyển tiền.
- Riêng tư: chỉ giao dịch có mã `MT…`/`MK…` hoặc đúng số tiền một đơn đang chờ mới được ghi nhật ký và báo Telegram. Giao dịch khác của anh bỏ qua, không lưu.
- Để nhận dạng mã captcha khi đăng nhập, máy chủ tải một mô hình nhận dạng nhỏ (gói `mb_capcha_ocr` trên PyPI, đã kiểm tra mã băm) trong lần chạy đầu.

## B. Bật SePay

1. Đăng ký tại my.sepay.vn. **Ngân hàng → Thêm tài khoản**: chọn đúng tài khoản nhận tiền nâng cấp.
2. **Cấu hình chung → Cấu trúc mã thanh toán**: thêm tiền tố `MT`, phần sau **6 ký tự** chữ và số.
3. Khoá API, chọn một trong hai:
   - Khuyên dùng: đặt `SEPAY_API_KEY` = chuỗi ngẫu nhiên dài trên Vercel, Redeploy.
   - Hoặc: **Quản trị → Ngân hàng tự động → SePay → Tạo khoá API**. Khoá chỉ hiện **một lần**, chép ngay.
4. SePay → **Tích hợp Webhook → Thêm webhook**:
   - Gọi đến URL: `https://www.medtran.top/api/site?pay=sepay`
   - Sự kiện **Có tiền vào**, tài khoản nhận tiền nâng cấp
   - Bật **Chỉ gửi khi có mã thanh toán**
   - Kiểu chứng thực **API Key**, dán khoá ở bước 3
   - Content type `application/json`, bật gửi lại khi lỗi
5. Bấm **Gửi thử** trong SePay. Ở **Tổng quan** hiện giao dịch thử với kết quả "Không khớp mã" là đã thông.
6. Ở thẻ SePay: nhập số tài khoản nhận (không bắt buộc), giữ **Tự duyệt**, bấm **Lưu**, rồi **Bật**.

Khi chỉ bật SePay, màn chuyển khoản của khách cũng tự kiểm tra mỗi 60 giây (chỉ hỏi trạng thái đơn, SePay đã báo tiền về trước đó).

## MB báo "quá giờ chờ" (The operation was aborted due to timeout)

> **v19.2:** đổi vùng máy chủ không giúp được, vì MB chặn cả máy chủ ở Singapore lẫn hosting trong nước. Cách chạy được là **trạm ở nhà** (HUONG-DAN-TRAM-MB.md). Phần dưới giữ lại để tham khảo.

Nghĩa là máy chủ MedTran gọi sang MB mà MB không trả lời trong 20 giây. Tài khoản, mật khẩu không liên quan: lỗi xảy ra trước cả bước đăng nhập.

Nguyên nhân hay gặp nhất: hàm máy chủ của Vercel mặc định chạy ở **Washington, Mỹ (iad1)**, còn MB ở Việt Nam. Đường mạng xa, và trang internet banking MB có thể trả lời rất chậm hoặc không trả lời máy chủ ở nước ngoài. Từ v19.1, thẻ MB Bank ghi rõ **bước nào** quá giờ chờ và máy chủ đang chạy ở **vùng nào** ("Máy chủ đọc MB đang chạy ở: …").

**Cách sửa: chuyển vùng máy chủ về Singapore (gần Việt Nam nhất, Vercel không có vùng ở Việt Nam)**
1. Vào vercel.com, mở dự án MedTran.
2. Bấm **Settings** (thanh bên trái) → **Functions**.
3. Mở mục **Function Regions**, chọn **Singapore (sin1)** (bỏ chọn Washington, D.C.), bấm **Save**. Gói Hobby miễn phí chọn được một vùng, như vậy là đủ.
4. Bấm **Deployments** → ở bản mới nhất bấm **⋯** → **Redeploy**. Vùng mới chỉ có hiệu lực từ lần triển khai sau.
5. Mở **Quản trị → Ngân hàng tự động**, bấm **Kiểm tra ngay**. Thấy dòng "Đã đọc MB…" là chạy được, và thẻ MB ghi "Máy chủ đọc MB đang chạy ở: sin1 (Singapore)".

Việc đổi vùng áp dụng cho cả các phần máy chủ khác của MedTran (dịch bằng Gemini, Telegram, đăng nhập…); các phần đó vẫn chạy bình thường từ Singapore.

**Nếu đã ở Singapore mà vẫn quá giờ chờ**
Khi đó nhiều khả năng MB đang chặn máy chủ ở nước ngoài, hoặc MB đang bảo trì. Thử lại sau ít phút. Nếu kéo dài: tắt MB Bank tự động, dùng SePay, hoặc duyệt tay trên Telegram như cũ. Đơn của khách không mất: vẫn nằm chờ duyệt.

**v19.1 đã làm gì để giảm lỗi này**
- Lấy captcha, tải main.wasm và đọc lịch sử giao dịch được thử lại một lần khi MB chậm.
- Mỗi lượt đọc dừng trước 48 giây, không vượt giới hạn 60 giây của hàm Vercel (trước đây có thể bị Vercel cắt ngang giữa chừng).
- Quá giờ chờ không bị coi là sai mật khẩu, nên MedTran **không** tạm dừng MB; lượt sau tự thử lại. Lỗi liền 3 lần thì báo Telegram.

## Khi tự động lỗi: duyệt tay qua Telegram

- Mỗi khoản tiền về có mã mà chưa tự duyệt được (thiếu tiền, tự duyệt đang tắt, lỗi khi duyệt) đều có tin **Tiền về** trên Telegram kèm nút **Duyệt** / **Từ chối**.
- Trên màn chuyển khoản, sau hai lần kiểm tra chưa thấy tiền, khách thấy đường **Đã chuyển mà chưa thấy kích hoạt? Báo quản trị viên duyệt**. Bấm vào là gửi yêu cầu như nút "Tôi đã chuyển khoản" cũ: anh nhận tin Telegram có nút Duyệt.
- Ngân hàng tự động tắt, MB đang tạm dừng, hoặc trạm ở nhà mất kết nối quá khoảng 3–4 phút: màn chuyển khoản tự hiện lại nút **Tôi đã chuyển khoản**. Trạm mất kết nối thì Telegram báo một lần, chạy lại thì báo "đã kết nối lại".

## Tắt, tạm dừng

- **Quản trị → Ngân hàng tự động → Tổng quan**: mỗi nguồn có nút **Bật/Tắt** riêng.
- Muốn chỉ được báo tiền về mà anh vẫn tự bấm Duyệt: bỏ chọn **Tự duyệt khi đủ tiền**. (Khi đó khách vẫn thấy nút "Tôi đã chuyển khoản".)
- Muốn gỡ hẳn MB Bank: thẻ MB Bank → **Xoá** tài khoản. Có thể xoá luôn `BANK_SECRET` trên Vercel nếu không dùng nữa.

## Bảo mật

- Tài khoản MB lưu trong Firestore (`payConfig/mbbankCred`) dưới dạng **đã mã hoá AES-256-GCM** bằng khoá tạo từ `BANK_SECRET`. Không có `BANK_SECRET` (chỉ nằm trên Vercel) thì bản lưu vô dụng.
- Mật khẩu chỉ đi một chiều từ trang quản trị lên máy chủ qua HTTPS. Máy chủ không bao giờ gửi lại tên đăng nhập đầy đủ, mật khẩu hay khoá về trình duyệt, và nhật ký quản trị không ghi chúng.
- Chỉ Quản trị viên chính mở được thẻ này.
- **firestore.rules: không cần đăng lại.** `payConfig` / `payEvents` chỉ máy chủ đọc, ghi; trình duyệt không bao giờ đọc hai bộ sưu tập này. Muốn chắc chắn, mở Firebase → Firestore → Rules và xem không có dòng nào cho phép đọc `payConfig`. Nếu quy tắc của anh không có dòng chặn mặc định ở cuối, thêm khối này rồi Publish:

```
match /payConfig/{doc} { allow read, write: if false; }
match /payEvents/{doc} { allow read, write: if false; }
```

> Lưu ý pháp lý: các quy định mới về tài khoản dùng cho hoạt động kinh doanh có thể ảnh hưởng tới việc dùng tài khoản cá nhân để thu tiền. Anh nên hỏi ngân hàng hoặc người tư vấn. Đây không phải tư vấn pháp lý.
