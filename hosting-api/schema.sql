-- MedTran — cơ sở dữ liệu bản dịch (MySQL 5.7+/8 hoặc MariaDB 10.3+)
-- Nhập bằng phpMyAdmin: chọn database → tab "Nhập" (Import) → chọn tệp này → Thực hiện.
-- Chạy lại nhiều lần không sao (CREATE TABLE IF NOT EXISTS).

SET NAMES utf8mb4;

-- Bản dịch từng trang. kind = 'text' (dịch thường) | 'layout' (dịch giữ định dạng: JSON các cặp {s, v})
CREATE TABLE IF NOT EXISTS mt_pages (
  owner_id   VARCHAR(128)  NOT NULL,
  doc_id     VARCHAR(128)  NOT NULL,
  kind       ENUM('text','layout') NOT NULL DEFAULT 'text',
  page       INT UNSIGNED  NOT NULL,
  content    MEDIUMTEXT    NOT NULL,
  status     VARCHAR(16)   NOT NULL DEFAULT 'success',
  updated_at DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (owner_id, doc_id, kind, page)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tóm tắt đã lưu
CREATE TABLE IF NOT EXISTS mt_summaries (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id    VARCHAR(128)  NOT NULL,
  doc_id      VARCHAR(128)  NOT NULL,
  content     MEDIUMTEXT    NOT NULL,
  type        VARCHAR(16)   NOT NULL DEFAULT 'page',
  range_label VARCHAR(32)   NOT NULL DEFAULT '',
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_doc (owner_id, doc_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Level 1: các trang đã dùng suất lưu online (tối đa 5 cho cả tài khoản). slot_key = "<docId>/<số trang>"
CREATE TABLE IF NOT EXISTS mt_cloud_slots (
  uid        VARCHAR(128) NOT NULL,
  slot_key   VARCHAR(300) NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (uid, slot_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Level 1: số trang đã dùng trong ngày (chỉ tăng)
CREATE TABLE IF NOT EXISTS mt_daily_usage (
  uid        VARCHAR(128) NOT NULL,
  day        DATE         NOT NULL,
  normal     INT UNSIGNED NOT NULL DEFAULT 0,
  layout     INT UNSIGNED NOT NULL DEFAULT 0,
  summary    INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (uid, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Bộ đệm hồ sơ (Level, vai trò) đọc từ Firebase — giảm số lượt đọc Firestore (mỗi tài khoản tối đa 1 lần / 5 phút)
CREATE TABLE IF NOT EXISTS mt_profile_cache (
  uid        VARCHAR(128) NOT NULL,
  level      TINYINT      NOT NULL DEFAULT 1,
  blocked    TINYINT      NOT NULL DEFAULT 0,
  fetched_at DATETIME     NOT NULL,
  PRIMARY KEY (uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Bộ đệm quyền đọc tài liệu được chia sẻ (Firebase quyết định theo rules) — tối đa 1 lần / 5 phút
CREATE TABLE IF NOT EXISTS mt_access_cache (
  uid        VARCHAR(128) NOT NULL,
  owner_id   VARCHAR(128) NOT NULL,
  doc_id     VARCHAR(128) NOT NULL,
  ok         TINYINT      NOT NULL,
  fetched_at DATETIME     NOT NULL,
  PRIMARY KEY (uid, owner_id, doc_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- ================= v11.14: dữ liệu trang web (bài viết, trang, bình luận, liên hệ) =================
-- KHÔNG bị xoá khi "Đặt lại toàn bộ hệ thống".

-- Bài viết (col='posts', id=slug), trang Nâng cấp/Liên hệ (col='pages'), tác giả & trạng thái (col='meta')
CREATE TABLE IF NOT EXISTS mt_site_docs (
  col        VARCHAR(16)  NOT NULL,
  id         VARCHAR(128) NOT NULL,
  data       MEDIUMTEXT   NOT NULL,
  updated_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (col, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Bình luận bài viết (mọi bình luận mới ở trạng thái pending, chờ duyệt)
CREATE TABLE IF NOT EXISTS mt_comments (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  src_id       VARCHAR(128) NULL,
  slug         VARCHAR(80)  NOT NULL,
  name         VARCHAR(120) NOT NULL,
  content      TEXT         NOT NULL,
  status       VARCHAR(16)  NOT NULL DEFAULT 'pending',
  reply        TEXT         NULL,
  created_at   DATETIME(3)  NOT NULL,
  moderated_at DATETIME(3)  NULL,
  moderated_by VARCHAR(254) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_src (src_id),
  KEY idx_slug_status (slug, status),
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tin nhắn trang Liên hệ
CREATE TABLE IF NOT EXISTS mt_contact_messages (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  src_id     VARCHAR(128) NULL,
  name       VARCHAR(160) NOT NULL,
  email      VARCHAR(254) NOT NULL,
  phone      VARCHAR(40)  NOT NULL DEFAULT '',
  topic      VARCHAR(120) NOT NULL DEFAULT '',
  message    TEXT         NOT NULL,
  is_read    TINYINT      NOT NULL DEFAULT 0,
  created_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_src (src_id),
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Giới hạn gửi bình luận / liên hệ theo IP (chỉ lưu mã băm, không lưu IP)
CREATE TABLE IF NOT EXISTS mt_rate_limits (
  k         CHAR(40)     NOT NULL,
  n         INT UNSIGNED NOT NULL DEFAULT 0,
  expire_at DATETIME     NOT NULL,
  PRIMARY KEY (k),
  KEY idx_expire (expire_at)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

-- ================= v11.15: tài liệu, thư mục, chia sẻ, cài đặt =================

-- Thư mục của mỗi tài khoản (parent_id NULL = gốc "Của tôi")
CREATE TABLE IF NOT EXISTS mt_folders (
  id         VARCHAR(32)  NOT NULL,
  owner_id   VARCHAR(128) NOT NULL,
  name       VARCHAR(128) NOT NULL,
  parent_id  VARCHAR(32)  NULL,
  created_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_owner_parent (owner_id, parent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hồ sơ tài liệu (tệp PDF nằm trên Google Drive của người dùng; ở đây chỉ lưu liên kết)
CREATE TABLE IF NOT EXISTS mt_documents (
  id            VARCHAR(32)   NOT NULL,
  owner_id      VARCHAR(128)  NOT NULL,
  folder_id     VARCHAR(32)   NULL,
  name          VARCHAR(256)  NOT NULL,
  drive_file_id VARCHAR(128)  NULL,
  token         VARCHAR(128)  NULL,
  download_url  VARCHAR(2048) NOT NULL DEFAULT '',
  size          BIGINT UNSIGNED NOT NULL DEFAULT 0,
  type          VARCHAR(128)  NOT NULL DEFAULT '',
  cloned_from   VARCHAR(128)  NULL,
  created_at    DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_owner_folder (owner_id, folder_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Chia sẻ tài liệu theo email (tối đa 50 email / tài liệu)
CREATE TABLE IF NOT EXISTS mt_doc_shares (
  doc_id     VARCHAR(32)  NOT NULL,
  owner_id   VARCHAR(128) NOT NULL,
  email      VARCHAR(254) NOT NULL,
  created_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (doc_id, email),
  KEY idx_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Cài đặt theo tài khoản (hiện có: proxyEngine — cấu hình máy dịch của Level 2+)
CREATE TABLE IF NOT EXISTS mt_settings (
  uid        VARCHAR(128) NOT NULL,
  setting_id VARCHAR(32)  NOT NULL,
  data       TEXT         NOT NULL,
  updated_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (uid, setting_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- ================= v11.16: nhật ký lỗi (Firebase, MySQL, máy chủ) cho mục "Kiểm tra hệ thống" =================
-- Lỗi giống nhau trong cùng 1 giờ gộp thành 1 dòng (cột n = số lần).
CREATE TABLE IF NOT EXISTS mt_error_log (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  dedupe     CHAR(40)     NOT NULL,
  source     VARCHAR(16)  NOT NULL,
  kind       VARCHAR(16)  NOT NULL,
  code       VARCHAR(64)  NOT NULL DEFAULT '',
  message    VARCHAR(500) NOT NULL DEFAULT '',
  path       VARCHAR(200) NOT NULL DEFAULT '',
  uid        VARCHAR(128) NOT NULL DEFAULT '',
  n          INT UNSIGNED NOT NULL DEFAULT 1,
  first_at   DATETIME(3)  NOT NULL,
  last_at    DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dedupe (dedupe),
  KEY idx_last (last_at),
  KEY idx_kind (kind, last_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ================= v11.18: hạn mức dùng key AI hệ thống (thay bộ đếm aiUsage trên Firestore) =================
-- Vercel gọi trước/sau mỗi lần gọi AI bằng key hệ thống (khoá giao dịch → nhiều yêu cầu song song không vượt ngưỡng).
CREATE TABLE IF NOT EXISTS mt_ai_usage (
  uid           VARCHAR(128) NOT NULL,
  minute_start  BIGINT       NOT NULL DEFAULT 0,
  minute_count  INT UNSIGNED NOT NULL DEFAULT 0,
  inflight      INT          NOT NULL DEFAULT 0,
  inflight_at   BIGINT       NOT NULL DEFAULT 0,
  day           CHAR(10)     NOT NULL DEFAULT '',
  day_requests  INT UNSIGNED NOT NULL DEFAULT 0,
  day_tokens    BIGINT       NOT NULL DEFAULT 0,
  day_input     BIGINT       NOT NULL DEFAULT 0,
  day_output    BIGINT       NOT NULL DEFAULT 0,
  month         CHAR(7)      NOT NULL DEFAULT '',
  month_tokens  BIGINT       NOT NULL DEFAULT 0,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (uid)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

-- v11.18: dung lượng đã dùng mỗi tài khoản (bản dịch + tóm tắt), cập nhật dần mỗi lần lưu; mất dòng → tự tính lại
CREATE TABLE IF NOT EXISTS mt_storage (
  uid         VARCHAR(128) NOT NULL,
  bytes       BIGINT       NOT NULL DEFAULT 0,
  computed_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (uid)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;
