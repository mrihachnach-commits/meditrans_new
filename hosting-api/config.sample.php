<?php
/**
 * Cấu hình API bản dịch MedTran.
 * 1. Sao chép tệp này thành medtran-config.php và đặt ở THƯ MỤC CHA của thư mục API (ngoài thư mục web — an toàn nhất),
 *    hoặc thành config.php cùng thư mục với index.php (vẫn bị .htaccess chặn tải về).
 * 2. Điền thông tin database MySQL đã tạo trong cPanel và hai khoá bí mật dài (purge_secret, server_secret).
 * KHÔNG đưa config.php lên GitHub / AI Studio (đã có trong .gitignore).
 */
return [
  // ---- MySQL (cPanel → MySQL Databases) ----
  'db_host' => 'localhost',
  'db_name' => 'TEN_DATABASE',
  'db_user' => 'TEN_USER',
  'db_pass' => 'MAT_KHAU',

  // ---- Firebase (giữ nguyên trừ khi đổi dự án) ----
  'firebase_project_id'  => 'gen-lang-client-0499211734',
  'firestore_database'   => 'ai-studio-274cca7a-128b-4f84-92a2-6b79856d515b',
  'primary_admin_uids'   => ['4cFbfQhPMpgStJXZ9EpAVcd90i33'],
  'primary_admin_emails' => ['hoanghiep1296@gmail.com', 'mrihachnach@gmail.com'],

  // ---- Trang web được phép gọi API ----
  'allowed_origins' => [
    'https://www.medtran.top',
    'https://medtran.top',
    // Chỉ thêm 'http://localhost:3000' / 'http://localhost:5173' trên MÁY PHÁT TRIỂN, không để trên hosting thật.
  ],

  // ---- Khoá bí mật để máy chủ Vercel yêu cầu xoá dữ liệu (Đặt lại hệ thống, xoá tài khoản) ----
  // Tạo chuỗi ngẫu nhiên ≥ 32 ký tự; đặt CÙNG giá trị cho biến môi trường TRANSLATION_API_PURGE_SECRET trên Vercel.
  'purge_secret' => '',

  // ---- v11.18: khoá bí mật cho các thao tác khác của máy chủ Vercel (bài viết, Kiểm tra hệ thống, hạn mức AI) ----
  // Chuỗi ngẫu nhiên ≥ 40 ký tự, KHÁC purge_secret; đặt cùng giá trị cho TRANSLATION_API_SERVER_SECRET trên Vercel.
  // Để trống → dùng chung purge_secret (như bản cũ).
  'server_secret' => '',

  // ---- Giới hạn ----
  'level1_cloud_pages' => 5,          // Level 1: số trang lưu online cho cả tài khoản
  'max_text_bytes'     => 2000000,    // một trang dịch thường
  'max_layout_bytes'   => 8000000,    // một trang dịch giữ định dạng
  'max_summary_bytes'  => 1000000,
  'cache_seconds'      => 300,        // bộ đệm Level / quyền đọc lấy từ Firebase
  // v11.18: dung lượng lưu tối đa mỗi tài khoản (MB) theo Level — chống một tài khoản làm đầy ổ đĩa hosting. 0 = không giới hạn.
  'storage_quota_mb'   => [1 => 50, 2 => 50, 3 => 50, 4 => 50, 5 => 0, 6 => 0], // MB khi CHƯA mua gói Lưu trữ (0 = không giới hạn)
  'storage_package_mb' => 2000,      // v11.20: MB cho tài khoản đã mua gói Lưu trữ bản dịch (0 = không giới hạn)
  // v11.18: số lần lưu tối đa mỗi phút / tài khoản (bản dịch, tài liệu, chia sẻ…). Quản trị viên không bị giới hạn.
  'writes_per_minute'  => 120,
];
