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
  updated_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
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
