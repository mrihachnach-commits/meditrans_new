<?php
/**
 * MedTran — giới hạn ghi (v11.18): dung lượng lưu mỗi tài khoản theo Level, số lần lưu mỗi phút.
 * Chống một tài khoản (cố ý hoặc lỗi lặp) làm đầy ổ đĩa / quá tải hosting. Quản trị viên (Level 5) không bị giới hạn.
 */
declare(strict_types=1);

/** Số byte đã dùng (bản dịch + tóm tắt). Chưa có dòng → tính một lần từ dữ liệu thật. */
function storage_bytes(PDO $db, string $uid): int {
  $st = $db->prepare('SELECT bytes FROM mt_storage WHERE uid = ?'); $st->execute([$uid]);
  $b = $st->fetchColumn();
  if ($b !== false) return (int)$b;
  $st = $db->prepare('SELECT (SELECT COALESCE(SUM(LENGTH(content)), 0) FROM mt_pages WHERE owner_id = ?) + (SELECT COALESCE(SUM(LENGTH(content)), 0) FROM mt_summaries WHERE owner_id = ?)');
  $st->execute([$uid, $uid]);
  $bytes = (int)$st->fetchColumn();
  $db->prepare('INSERT INTO mt_storage (uid, bytes) VALUES (?, ?) ON DUPLICATE KEY UPDATE bytes = VALUES(bytes), computed_at = NOW()')->execute([$uid, $bytes]);
  return $bytes;
}
function storage_add(PDO $db, string $uid, int $delta): void {
  if ($delta === 0) return;
  $db->prepare('UPDATE mt_storage SET bytes = GREATEST(0, bytes + ?) WHERE uid = ?')->execute([$delta, $uid]);
}
/** Dữ liệu thay đổi nhiều (xoá tài liệu, chép tài liệu) → bỏ con số cũ, lần sau tự tính lại */
function storage_forget(PDO $db, string $uid): void {
  $db->prepare('DELETE FROM mt_storage WHERE uid = ?')->execute([$uid]);
}
/** Hạn mức dung lượng lưu: Quản trị (Level 5+) = không giới hạn; bật gói Lưu trữ = 2000 MB (hoặc 0 theo config); dùng thử = 50 MB */
function storage_limit_bytes(array $cfg, array $me, string $owner): int {
  if ($owner !== $me['uid'] || $me['level'] >= 5) return 0;
  if (!empty($me['storage'])) { $pk = (int)($cfg['storage_package_mb'] ?? 2000); return $pk > 0 ? $pk * 1048576 : 0; }
  $map = $cfg['storage_quota_mb'] ?? [1 => 50, 2 => 50, 3 => 50, 4 => 50, 5 => 0, 6 => 0];
  $mb = (int)($map[$me['level']] ?? 50);
  return $mb > 0 ? $mb * 1048576 : 0;
}
/** Ném 413 nếu thêm $addBytes làm vượt dung lượng lưu online */
function storage_check(PDO $db, array $cfg, array $me, string $owner, int $addBytes): void {
  if ($addBytes <= 0) return;
  $limit = storage_limit_bytes($cfg, $me, $owner);
  if ($limit <= 0) return;
  $used = storage_bytes($db, $owner);
  if ($used + $addBytes > $limit) {
    throw new ApiError(413, sprintf('Đã dùng hết dung lượng lưu online (%s / %s MB). Xoá bớt tài liệu cũ hoặc kích hoạt/nâng cấp gói Lưu trữ bản dịch để lưu tiếp; bản dịch vẫn còn trên máy này.',
      number_format($used / 1048576, 1, ',', '.'), number_format($limit / 1048576, 0, ',', '.')));
  }
}
/** Giới hạn số lần ghi mỗi phút / tài khoản (429 nếu vượt) */
function write_rate_check(PDO $db, array $cfg, array $me): void {
  if ($me['level'] >= 5) return;
  $max = (int)($cfg['writes_per_minute'] ?? 120);
  if ($max <= 0) return;
  $key = sha1('w|' . $me['uid'] . '|' . gmdate('Y-m-d H:i'));
  $db->prepare('INSERT INTO mt_rate_limits (k, n, expire_at) VALUES (?, 1, UTC_TIMESTAMP() + INTERVAL 5 MINUTE) ON DUPLICATE KEY UPDATE n = n + 1')->execute([$key]);
  $st = $db->prepare('SELECT n FROM mt_rate_limits WHERE k = ?'); $st->execute([$key]);
  if ((int)$st->fetchColumn() > $max) throw new ApiError(429, 'Lưu quá nhiều lần trong một phút. Vui lòng chờ ít giây rồi thử lại.');
  if (random_int(1, 200) === 1) $db->exec('DELETE FROM mt_rate_limits WHERE expire_at < UTC_TIMESTAMP()');
}
