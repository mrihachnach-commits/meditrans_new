-- MedTran v11.20 — chạy MỘT LẦN trong phpMyAdmin (chọn database trước, tab SQL → dán → Go).
-- Lưu thời điểm sửa trang tới micro giây để phát hiện chính xác hai máy cùng lưu một trang trong cùng một giây.
-- Dữ liệu cũ giữ nguyên. Chạy lại lần nữa cũng không sao.
ALTER TABLE mt_pages
  MODIFY updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6);
