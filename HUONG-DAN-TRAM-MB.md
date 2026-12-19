# Hướng dẫn cài Trạm MB ở nhà (MedTran v19.3)

## Trạm ở nhà là gì

MB Bank không trả lời các máy chủ trên mạng (Vercel lẫn hosting), nên máy chủ MedTran không tự đăng nhập MB được. Trạm ở nhà là một chương trình nhỏ chạy ngầm trên **máy Windows ở nhà anh**. Máy đó đăng nhập MB qua **mạng gia đình** (giống như anh mở MB trên trình duyệt ở nhà), đọc tiền vào, rồi gửi về MedTran để tự duyệt đơn như v19.

- Trạm báo về MedTran khoảng 30 giây một lần (chỉ để MedTran biết máy còn chạy) và hỏi "có đơn nào đang chờ tiền không?". **Không có đơn chờ thì trạm không đụng tới MB.**
- Có khách đang ở màn chuyển khoản (hoặc đơn vừa tạo trong 10 phút): trạm đọc MB **20 giây một lần**. Đơn cũ hơn mà khách đã đóng trang: **3 phút một lần**. Bấm **Kiểm tra ngay** trên web: đọc một lần ngay.
- Trạm giữ phiên đăng nhập MB trong bộ nhớ, không đăng nhập lại mỗi lần đọc. Hết đơn chờ 15 phút thì trạm bỏ phiên (mỗi lần đăng nhập MB có thể gửi email báo đăng nhập mới).
- Có đơn chờ: trạm đăng nhập MB, đọc tiền vào, chỉ gửi về MedTran các giao dịch có mã `MT…`/`MK…` hoặc đúng số tiền một đơn đang chờ. Giao dịch khác của anh không gửi đi.
- Trạm chỉ **gọi ra ngoài** tới `www.medtran.top`. Không mở cổng mạng, không cần IP tĩnh, không phải cấu hình modem.
- Tên đăng nhập và mật khẩu MB **vẫn nhập trên web MedTran** (như v19). Trạm nhận về dạng **đã mã hoá**, chỉ giải mã trong bộ nhớ lúc đăng nhập MB, **không lưu chữ rõ** trên máy.
- Chỉ đọc, không có chức năng chuyển tiền.
- Máy ở nhà tắt hoặc mất mạng quá khoảng 3–4 phút: khách tự thấy lại nút **"Tôi đã chuyển khoản"**, đơn duyệt tay trên Telegram như cũ, và Telegram báo anh **một lần** "Trạm MB ở nhà mất kết nối". Trạm chạy lại thì Telegram báo "đã kết nối lại".

## Cần chuẩn bị

- Một máy **Windows 10 hoặc 11** ở nhà, để bật thường xuyên, có Internet. Máy cũ cũng được (trạm dùng rất ít tài nguyên).
- MedTran đã lên bản **v19.3** trên Vercel.
- Đã làm **bước 1 và 2** ở **Quản trị → Ngân hàng tự động → MB Bank** (đặt `BANK_SECRET` trên Vercel, lưu tài khoản MB trên web). Nếu đã làm ở v19 thì giữ nguyên, không phải làm lại.

Mẹo: làm toàn bộ các bước dưới đây **ngay trên máy ở nhà** (mở web MedTran bằng trình duyệt trên máy đó). Như vậy mã trạm chỉ cần chép rồi dán trên cùng một máy, không phải gửi qua Zalo hay email.

---

## Bước 1. Chọn "Trạm ở nhà" và tạo mã trạm

1. Trên máy ở nhà, mở **www.medtran.top**, đăng nhập tài khoản Quản trị viên chính.
2. Vào **Quản trị → Ngân hàng tự động → MB Bank**, kéo xuống mục **3. Chọn ai đăng nhập MB**.
3. Bấm ô **Trạm ở nhà (nên dùng)**. Khung bên dưới hiện các bước cài.
4. Gõ **tên máy** vào ô bên cạnh (ví dụ "Máy bàn ở nhà"; để trống thì thành "Máy 1"), rồi bấm **Tạo mã trạm**. Một dòng bắt đầu bằng `tram_` hiện ra. Bấm nút chép bên cạnh (hoặc bôi đen rồi Ctrl+C).
   - Mã **chỉ hiện một lần**. Lỡ mất thì bấm **Thu hồi** ở máy đó trong danh sách, rồi bấm **Thêm máy trạm** để tạo mã mới.
   - Giữ kín như mật khẩu: ai có mã thì lấy được tài khoản MB đã mã hoá.
5. Để nguyên trang này, sang bước 2.

## Bước 2. Cài Node.js (làm một lần)

Node.js là phần mềm miễn phí để chạy chương trình trạm.

1. Mở **https://nodejs.org**.
2. Bấm nút tải bản **LTS** (thường là nút lớn ghi "LTS", chọn bản cho Windows, tệp đuôi `.msi`).
3. Mở tệp vừa tải, bấm **Next** ở mỗi màn hình. Màn hình điều khoản là của Node.js: anh đọc và tự đánh dấu đồng ý nếu thấy được. Ô "Automatically install the necessary tools" **để trống**, không cần.
4. Bấm **Install**, Windows hỏi quyền thì bấm **Có (Yes)**, xong bấm **Finish**.

Máy đã có Node.js bản 20 trở lên thì bỏ qua bước này (tệp cài đặt ở bước 4 tự kiểm tra giúp).

## Bước 3. Tải chương trình trạm

1. Quay lại trang Quản trị (mục 3), bấm đường **tram-mb.zip** để tải về (thường nằm trong thư mục **Tải xuống / Downloads**).
2. Mở thư mục Tải xuống, **chuột phải** vào `tram-mb.zip` → **Giải nén tất cả… (Extract All…)** → **Giải nén (Extract)**.
3. Mở thư mục `tram-mb` vừa giải nén. Trong đó có `cai-dat.bat`, `tram.mjs`, `DOC-TRUOC.txt`…

Đừng chạy thẳng trong tệp zip (không giải nén): cài đặt sẽ báo thiếu tệp.

## Bước 4. Cài trạm (một lệnh)

1. Nhấp đúp **`cai-dat.bat`**.
2. Nếu Windows hiện khung xanh **"Windows đã bảo vệ PC của bạn"**: bấm **Thông tin thêm (More info)** → **Vẫn chạy (Run anyway)**. Khung này hiện vì chương trình không có chữ ký số của hãng phần mềm, không phải vì có virus.
3. Windows hỏi **"Cho phép ứng dụng này thay đổi thiết bị?"**: bấm **Có (Yes)**. (Cần quyền này để đặt trạm tự chạy khi bật máy.)
4. Cửa sổ đen hiện dòng **"Dán MÃ TRẠM"**. Bấm **chuột phải** một lần trong cửa sổ (hoặc Ctrl+V) để dán mã đã chép ở bước 1, rồi nhấn **Enter**.
5. Chờ vài giây. Thấy dòng **"KẾT NỐI ĐƯỢC: MedTran đã nhận mã trạm."** rồi **"=== XONG ==="** màu xanh là cài xong. Nhấn Enter để đóng cửa sổ.

Chương trình được chép vào `C:\MedTranTram`. Từ giờ nó **tự chạy mỗi khi bật máy**, kể cả khi chưa đăng nhập Windows, và tự chạy lại nếu bị tắt ngang. Thư mục `tram-mb` trong Tải xuống có thể xoá.

Nếu thấy dòng đỏ hoặc **"CHƯA ĐƯỢC: …"**, xem mục **Gặp lỗi** ở cuối.

## Bước 5. Không cho máy tự ngủ

Máy ngủ thì trạm ngừng. Chỉnh một lần:

- **Windows 11:** Cài đặt (Settings) → **Hệ thống (System)** → **Nguồn và pin / Nguồn (Power)** → **Màn hình và ngủ (Screen and sleep)** → mục **"Khi cắm điện, cho thiết bị ngủ sau" (When plugged in, put my device to sleep after)**: chọn **Không bao giờ (Never)**. Tắt màn hình thì vẫn được.
- **Windows 10:** Cài đặt → Hệ thống → **Nguồn và chế độ ngủ (Power & sleep)** → **Ngủ (Sleep)** → "Khi cắm điện": **Không bao giờ**.
- **Máy xách tay** gập màn hình: Control Panel → Power Options → **Choose what closing the lid does** → cột "Plugged in": **Do nothing** → Save changes.

Máy khởi động lại sau khi Windows cập nhật thì trạm tự chạy lại, không phải làm gì.

## Bước 6. Kiểm tra trên web

1. Trên trang Quản trị (mục 3), trong khoảng 1 phút khung trạng thái chuyển sang màu xanh: **"1/1 máy trạm đang liên lạc"**, máy của anh có nhãn **Đang đọc MB** (trang tự tải lại; hoặc bấm **Tải lại**).
2. Ở mục **4. Bật MB Bank**: giữ **Tự duyệt khi đủ tiền**, bấm **Bật** (nếu chưa bật).
3. Bấm **Kiểm tra ngay**. Trang báo "Đã báo máy trạm … đọc MB ngay". Trong khoảng nửa phút đến 1 phút, dòng **"Đọc lần cuối … (trạm ở nhà) · thành công"** hiện ra là trạm đăng nhập MB được.
4. Thử thật: dùng một tài khoản phụ mở cửa sổ Nâng cấp, chuyển đúng số tiền và mã, để nguyên cửa sổ. Thường trong khoảng nửa phút tài khoản phụ được nâng cấp mà không phải bấm gì.

Lần đọc MB đầu tiên trạm tải một mô hình nhận dạng captcha nhỏ (vài MB, từ PyPI) và lưu lại trên máy; các lần sau không tải nữa.

Kiểm tra ngay trên máy ở nhà: nhấp đúp **`C:\MedTranTram\kiem-tra.bat`**. Cửa sổ hiện trạng thái tác vụ, thử kết nối MedTran và 15 dòng nhật ký gần nhất.

Chữ trong cửa sổ đen (cài đặt, kiểm tra) **cố ý viết không dấu** (ví dụ "Cai Tram MB o nha"), vì cửa sổ cmd của Windows hay vỡ chữ có dấu. Tệp nhật ký `nhat-ky.txt` vẫn ghi đủ dấu, mở bằng Notepad.

---

## Hằng ngày

Không phải làm gì. Chỉ cần máy ở nhà bật và có mạng.

- Mất điện, mất mạng: đơn tự chuyển về duyệt tay trên Telegram; có điện, có mạng lại thì trạm tự chạy tiếp.
- Đổi mật khẩu MB: lưu lại mật khẩu mới ở **mục 2** trên web như v19. Trạm tự lấy bản mới, không phải cài lại.
- MB từ chối đăng nhập (sai mật khẩu, tài khoản bị khoá): trạm **dừng hẳn** để MB không khoá tài khoản, Telegram báo, trang Quản trị hiện "Đang tạm dừng". Sửa xong bấm **Thử lại**.

## Thêm máy dự phòng (v19.3)

Một máy ở nhà tắt hoặc mất mạng thì đơn phải duyệt tay. Cài thêm **máy thứ hai** (máy khác trong nhà, hoặc máy ở nơi khác có mạng gia đình/văn phòng bình thường) để nó tự thay:

1. Trên **máy thứ hai**, mở web MedTran → **Quản trị → Ngân hàng tự động → MB Bank**, mục 3.
2. Gõ tên máy (ví dụ "Laptop phòng khám"), bấm **Thêm máy trạm**, chép mã mới. **Mỗi máy một mã riêng**, đừng dùng lại mã của máy kia.
3. Làm bước 2 → 5 ở trên trên máy thứ hai (Node.js, tải `tram-mb.zip`, `cai-dat.bat`, dán mã mới, không cho máy ngủ).
4. Danh sách trên web hiện **"2/2 máy trạm đang liên lạc"**: một máy **Đang đọc MB**, máy kia **Chờ sẵn**.

Cách chạy:
- **Mỗi lúc chỉ một máy đăng nhập MB.** Máy chờ sẵn chỉ báo về MedTran, không đụng tới MB, nên MB không thấy hai nơi đăng nhập cùng lúc.
- Máy đang đọc **im lặng quá 3 phút** (tắt, ngủ, mất mạng), hoặc đọc MB **lỗi mạng liền 3 lần** trong khi máy kia vẫn chạy: máy chờ tự nhận việc ở lần hỏi kế tiếp. Telegram báo "Trạm dự phòng nhận việc: … thay …".
- Máy cũ chạy lại thì chỉ **chờ sẵn**, không giành lại. Muốn đổi về thì bấm **Giao đọc MB** ở máy đó.
- Tối đa 5 máy.

Trong danh sách, mỗi máy có các nút:
- **Đổi tên**: đặt tên cho biết máy ở đâu. Tên hiện trên web, trong lệnh /tram và trong tin Telegram.
- **Giao đọc MB**: chọn máy này đọc MB (máy phải đang liên lạc).
- **Tạm dừng / Chạy lại**: tạm cho máy này nghỉ (ví dụ sắp mang máy đi). Máy tạm dừng không đọc MB, máy khác nhận việc.
- **Thu hồi**: máy này bị ngắt ngay, mã của nó hết hiệu lực. Mất máy hoặc nghi lộ mã thì bấm ngay.

## Xem trạm trên Telegram: lệnh /tram

Trong nhóm (hoặc cuộc trò chuyện) Telegram đã kết nối với MedTran, người có quyền duyệt đơn gõ **/tram**. Bot trả lời:
- **"📡 Trạm MB ở nhà: 2/2 máy đang liên lạc"**, rồi mỗi máy một dòng: 🟢 đang đọc MB / 🟡 chờ sẵn / 🔴 mất kết nối / ⏸ tạm dừng, lần liên lạc cuối, bản chương trình, lỗi gần nhất nếu có.
- Nút bấm ngay dưới tin: **Giao đọc MB** cho từng máy, **Tạm dừng** / **Chạy lại** từng máy, **Làm mới**.

Bot không trả lời /tram ở nhóm khác hay người không có quyền duyệt, và không bao giờ hiện mã trạm.

## Cập nhật trạm khi có bản mới

Trang Quản trị báo "Máy này chạy bản cũ" thì:
1. Tải lại **tram-mb.zip** ở mục 3, giải nén.
2. Nhấp đúp `cai-dat.bat`, bấm Có. Đến dòng dán mã thì **nhấn Enter luôn** để giữ mã cũ.

**Từ v19.2 lên v19.3:** máy đang cài v19.2 vẫn chạy với MedTran v19.3, mã cũ vẫn dùng được (trên web nó hiện tên "Máy 1", đổi tên được). Nhưng bản v19.2 chỉ đọc MB 60 giây một lần. Cập nhật như trên (Enter để giữ mã cũ) để có nhịp 20 giây khi có khách chờ và chữ không vỡ trong cửa sổ đen.

## Gỡ trạm

- Trên máy ở nhà: nhấp đúp **`C:\MedTranTram\go-cai-dat.bat`**, bấm Có. Chương trình dừng và không tự chạy nữa; có thể chọn xoá luôn thư mục.
- Trên web: bấm **Thu hồi** ở máy đó trong danh sách, mục 3 (máy bị ngắt ngay). Muốn quay về cách cũ thì chọn **Máy chủ MedTran**.
- **Mất máy hoặc nghi lộ mã trạm:** bấm **Thu hồi** ở máy đó ngay, rồi đổi mật khẩu internet banking MB và lưu mật khẩu mới ở mục 2.

## Gặp lỗi

| Thấy gì | Làm gì |
|---|---|
| "Chưa thấy Node.js trên máy này" | Làm lại bước 2, xong chạy lại `cai-dat.bat`. |
| "Node.js trên máy là v18…, cần bản 20 trở lên" | Cài bản LTS mới ở nodejs.org (cài đè lên bản cũ), chạy lại `cai-dat.bat`. |
| "Không thấy tram.mjs cạnh tệp cài đặt" | Chưa giải nén, hoặc chỉ chép mỗi tệp .bat. Giải nén cả `tram-mb.zip` (bước 3). |
| "Ma chua dung: phai bat dau bang tram_" | Dán thiếu. Chép lại cả dòng mã trên web. Mất mã thì thu hồi máy đó rồi bấm **Thêm máy trạm**. |
| "CHƯA ĐƯỢC: Mã trạm không đúng hoặc đã bị thu hồi" | Mã đã được tạo lại hoặc thu hồi trên web. Tạo mã mới, chạy lại `cai-dat.bat`, dán mã mới. |
| "CHƯA ĐƯỢC: … ENOTFOUND / ECONNREFUSED / quá giờ" | Máy chưa vào được Internet hoặc phần mềm diệt virus/tường lửa chặn Node.js. Mở thử www.medtran.top trên máy đó; cho phép "Node.js JavaScript Runtime" nếu tường lửa hỏi. |
| Máy trong danh sách báo "Mất kết nối" | Máy ở nhà tắt, ngủ, hoặc mất mạng. Bật máy, kiểm tra mạng; chạy `kiem-tra.bat` để xem lý do. |
| Web báo "Trạm ở nhà: MB Bank không trả lời…" | Mạng nhà chậm hoặc MB đang bảo trì. Trạm tự thử lại thưa dần (1, 2, 4… tối đa 15 phút). Kéo dài cả ngày thì xem nhật ký. |
| "Trạm không giải mã được tài khoản MB" | Mã trạm trên máy khác mã trên web. Chạy lại `cai-dat.bat` với mã đúng. |
| Máy trong danh sách vẫn "Chưa kết nối" sau 5 phút | Chạy `kiem-tra.bat`; nếu tác vụ "MedTran Tram MB" không có, chạy lại `cai-dat.bat`. |

**Nhật ký:** `C:\MedTranTram\nhat-ky.txt` (mở bằng Notepad). Không chứa mật khẩu hay mã trạm. Khi cần hỗ trợ, gửi vài dòng cuối của tệp này là đủ; **đừng gửi tệp `config.json`** (chứa mã trạm).

## An toàn

- Trên máy ở nhà chỉ có **mã trạm** (trong `C:\MedTranTram\config.json`, chỉ tài khoản quản trị Windows đọc được). Không có mật khẩu MB dạng chữ rõ.
- MedTran chỉ lưu dấu băm của mã trạm, không lưu bản gốc.
- Trạm chạy bằng tài khoản hệ thống của Windows (SYSTEM), nên chạy được cả khi chưa đăng nhập.
- Đây vẫn là cách dùng thư viện mã nguồn mở không chính thức (`mbbank`), không phải dịch vụ của MB. Điều khoản dịch vụ MB điện tử không có câu cấm đích danh phần mềm tự đọc giao dịch, nhưng buộc khách hàng làm theo hướng dẫn sử dụng của MB, tự giữ kín tên đăng nhập và mật khẩu, và cho MB quyền khoá/tạm dừng dịch vụ khi khách không tuân thủ hoặc có dấu hiệu rủi ro. Nghĩa là MB có thể khoá phiên, khoá đăng nhập hoặc chặn địa chỉ mạng nhà bất cứ lúc nào. Xem thêm ở CHANGELOG-v19.3.
- Để giảm rủi ro, trạm chỉ đọc khi có đơn chờ, giữ phiên thay vì đăng nhập lại, đợi lâu dần khi lỗi, dừng hẳn khi MB từ chối mật khẩu (MB khoá sau 5 lần sai), và chỉ một máy đăng nhập mỗi lúc. Đừng dùng proxy/VPN đổi địa chỉ để vượt chặn.
- MB đổi trang đăng nhập thì trạm có thể ngừng cho tới khi được cập nhật; lúc đó Telegram báo và anh duyệt tay như cũ.
