<?php
/**
 * Cấu hình API bản dịch MedTran.
 * 1. Sao chép tệp này thành config.php (cùng thư mục).
 * 2. Điền thông tin database MySQL đã tạo trong cPanel và một khoá bí mật dài cho PURGE_SECRET.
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
    'http://localhost:3000',
    'http://localhost:5173',
  ],

  // ---- Khoá bí mật để máy chủ Vercel yêu cầu xoá dữ liệu (Đặt lại hệ thống, xoá tài khoản) ----
  // Tạo chuỗi ngẫu nhiên ≥ 32 ký tự; đặt CÙNG giá trị cho biến môi trường TRANSLATION_API_PURGE_SECRET trên Vercel.
  'purge_secret' => '',

  // ---- Giới hạn ----
  'level1_cloud_pages' => 5,          // Level 1: số trang lưu online cho cả tài khoản
  'max_text_bytes'     => 2000000,    // một trang dịch thường
  'max_layout_bytes'   => 8000000,    // một trang dịch giữ định dạng
  'max_summary_bytes'  => 1000000,
  'cache_seconds'      => 300,        // bộ đệm Level / quyền đọc lấy từ Firebase
];
