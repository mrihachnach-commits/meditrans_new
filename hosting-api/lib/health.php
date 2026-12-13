<?php
/**
 * MedTran — nhật ký lỗi và kiểm tra hệ thống (v11.16).
 *
 * Người dùng đã đăng nhập:
 *   logError   { kind, code?, message?, path? }   → { ok }   (trình duyệt báo lỗi Firebase / MySQL / đồng bộ; tối đa 60 lần/giờ/tài khoản)
 * Máy chủ Vercel (header X-Purge-Secret):
 *   site.logError { kind, code?, message?, path?, uid? } → { ok }
 *   site.diag     { }                              → tình trạng MySQL, bảng, dữ liệu lệch, danh sách chủ dữ liệu, lỗi gần đây
 *   site.fix      { what }                         → { fixed }   (sửa dữ liệu lệch an toàn)
 */
declare(strict_types=1);

const HEALTH_KINDS = ['firestore', 'quota', 'permission', 'http500', 'mysql', 'sync', 'auth', 'other'];
const HEALTH_TABLES = ['mt_pages', 'mt_summaries', 'mt_cloud_slots', 'mt_daily_usage', 'mt_profile_cache', 'mt_access_cache',
  'mt_site_docs', 'mt_comments', 'mt_contact_messages', 'mt_rate_limits', 'mt_documents', 'mt_folders', 'mt_doc_shares', 'mt_settings', 'mt_error_log', 'mt_ai_usage', 'mt_storage'];

function hl_now(): string { return (new DateTime('now', new DateTimeZone('UTC')))->format('Y-m-d H:i:s.v'); }
function hl_iso(?string $dt): ?string {
  if (!$dt) return null;
  $d = DateTime::createFromFormat('Y-m-d H:i:s.u', strlen($dt) === 19 ? "$dt.000" : $dt, new DateTimeZone('UTC'));
  return $d ? $d->format('Y-m-d\TH:i:s.v\Z') : null;
}
function hl_text($v, int $max): string {
  if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) return '';
  return mb_substr(trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? ''), 0, $max);
}

function health_log(PDO $db, string $source, array $b, string $uid): void {
  $kind = in_array($b['kind'] ?? '', HEALTH_KINDS, true) ? $b['kind'] : 'other';
  $code = hl_text($b['code'] ?? '', 64);
  $msg = hl_text($b['message'] ?? '', 500);
  $path = hl_text($b['path'] ?? '', 200);
  $hour = gmdate('Y-m-d H');
  $dedupe = sha1("$source|$kind|$code|$path|$msg|$hour");
  $now = hl_now();
  $db->prepare('INSERT INTO mt_error_log (dedupe, source, kind, code, message, path, uid, n, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                ON DUPLICATE KEY UPDATE n = n + 1, last_at = VALUES(last_at), uid = VALUES(uid)')
     ->execute([$dedupe, $source, $kind, $code, $msg, $path, $uid, $now, $now]);
  // Giữ nhật ký gọn: bỏ dòng cũ hơn 30 ngày (thỉnh thoảng)
  if (random_int(1, 100) === 1) $db->exec('DELETE FROM mt_error_log WHERE last_at < UTC_TIMESTAMP() - INTERVAL 30 DAY');
}

/** Trình duyệt báo lỗi (đã đăng nhập). Giới hạn 60 lần/giờ/tài khoản để không bị lạm dụng. */
function health_user_log(PDO $db, array $me, array $b): void {
  $key = sha1('errlog|' . $me['uid'] . '|' . gmdate('Y-m-d H'));
  $db->prepare('INSERT INTO mt_rate_limits (k, n, expire_at) VALUES (?, 1, UTC_TIMESTAMP() + INTERVAL 2 HOUR) ON DUPLICATE KEY UPDATE n = n + 1')->execute([$key]);
  $st = $db->prepare('SELECT n FROM mt_rate_limits WHERE k = ?'); $st->execute([$key]);
  if ((int)$st->fetchColumn() > 60) respond(200, ['ok' => false, 'reason' => 'RATE']);
  health_log($db, 'client', $b, $me['uid']);
  respond(200, ['ok' => true]);
}

function hl_count(PDO $db, string $sql): int { return (int)$db->query($sql)->fetchColumn(); }

function health_site(PDO $db, array $cfg, string $action, array $b): void {
  $db->exec("SET time_zone = '+00:00'");

  if ($action === 'site.logError') {
    $uid = is_string($b['uid'] ?? null) && preg_match('/^[A-Za-z0-9_\-]{1,128}$/', $b['uid']) ? $b['uid'] : '';
    health_log($db, 'server', $b, $uid);
    respond(200, ['ok' => true]);
  }

  if ($action === 'site.fix') {
    $what = $b['what'] ?? '';
    switch ($what) {
      case 'docsMissingFolder':
        $n = $db->exec('UPDATE mt_documents d LEFT JOIN mt_folders f ON f.id = d.folder_id AND f.owner_id = d.owner_id
                        SET d.folder_id = NULL WHERE d.folder_id IS NOT NULL AND f.id IS NULL');
        break;
      case 'foldersMissingParent':
        $n = $db->exec('UPDATE mt_folders c LEFT JOIN mt_folders p ON p.id = c.parent_id AND p.owner_id = c.owner_id
                        SET c.parent_id = NULL WHERE c.parent_id IS NOT NULL AND p.id IS NULL');
        break;
      case 'sharesWithoutDoc':
        $n = $db->exec('DELETE s FROM mt_doc_shares s LEFT JOIN mt_documents d ON d.id = s.doc_id AND d.owner_id = s.owner_id WHERE d.id IS NULL');
        break;
      case 'translationsWithoutDoc':
        $n = $db->exec('DELETE p FROM mt_pages p LEFT JOIN mt_documents d ON d.id = p.doc_id AND d.owner_id = p.owner_id WHERE d.id IS NULL');
        $n += $db->exec('DELETE s FROM mt_summaries s LEFT JOIN mt_documents d ON d.id = s.doc_id AND d.owner_id = s.owner_id WHERE d.id IS NULL');
        break;
      case 'invalidLayout':
        $n = $db->exec("DELETE FROM mt_pages WHERE kind = 'layout' AND JSON_VALID(content) = 0");
        break;
      case 'clearErrors':
        $n = $db->exec('DELETE FROM mt_error_log');
        break;
      case 'clearCaches':
        $n = $db->exec('DELETE FROM mt_profile_cache') + $db->exec('DELETE FROM mt_access_cache') + $db->exec('DELETE FROM mt_rate_limits WHERE expire_at < UTC_TIMESTAMP()');
        break;
      default:
        throw new ApiError(400, 'Mục sửa không hợp lệ.');
    }
    respond(200, ['fixed' => (int)$n]);
  }

  // ---- site.diag ----
  $out = [
    'php' => PHP_VERSION,
    'mysql' => (string)$db->query('SELECT VERSION()')->fetchColumn(),
    'serverTime' => gmdate('Y-m-d\TH:i:s\Z'),
  ];
  $have = $db->query('SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE()')->fetchAll(PDO::FETCH_COLUMN);
  $have = array_map('strtolower', $have);
  $out['missingTables'] = array_values(array_diff(HEALTH_TABLES, $have));
  $rows = [];
  foreach (HEALTH_TABLES as $t) if (in_array($t, $have, true)) $rows[$t] = hl_count($db, "SELECT COUNT(*) FROM $t");
  $out['rows'] = $rows;
  $out['sizeMB'] = round((float)$db->query('SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables WHERE table_schema = DATABASE()')->fetchColumn() / 1048576, 2);

  // Môi trường hosting
  $cache = dirname(__DIR__) . '/cache';
  $out['cacheWritable'] = is_dir($cache) && is_writable($cache);
  $t0 = microtime(true);
  try { google_certs($cfg); $out['googleCerts'] = ['ok' => true, 'ms' => (int)round((microtime(true) - $t0) * 1000)]; }
  catch (Throwable $e) { $out['googleCerts'] = ['ok' => false, 'error' => $e->getMessage()]; }
  $warn = [];
  if (!in_array('https://www.medtran.top', $cfg['allowed_origins'] ?? [], true)) $warn[] = 'allowed_origins chưa có https://www.medtran.top';
  if (strlen((string)($cfg['purge_secret'] ?? '')) < 40) $warn[] = 'purge_secret nên dài ≥ 40 ký tự (hiện ' . strlen((string)($cfg['purge_secret'] ?? '')) . ')';
  foreach (($cfg['allowed_origins'] ?? []) as $o) if (stripos((string)$o, 'localhost') !== false || stripos((string)$o, '127.0.0.1') !== false) { $warn[] = "allowed_origins còn $o — gỡ trên hosting thật"; }
  if (((string)($cfg['server_secret'] ?? '')) === '') $warn[] = 'Chưa đặt server_secret riêng (đang dùng chung purge_secret cho mọi thao tác máy chủ)';
  elseif (hash_equals((string)$cfg['server_secret'], (string)($cfg['purge_secret'] ?? ''))) $warn[] = 'server_secret đang trùng purge_secret — nên dùng hai chuỗi khác nhau';
  if (basename((string)($GLOBALS['cfgFile'] ?? '')) === 'config.php') $warn[] = 'Tệp cấu hình đang nằm trong thư mục web — nên chuyển thành ../medtran-config.php';
  if (version_compare(PHP_VERSION, '8.1.0', '<')) $warn[] = 'PHP cần 8.1 trở lên';
  // v11.20: cột thời điểm sửa trang cần độ chính xác micro giây (phát hiện ghi đè giữa hai máy trong cùng một giây)
  if (in_array('mt_pages', $have, true)) {
    try {
      $prec = (int)$db->query("SELECT DATETIME_PRECISION FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'mt_pages' AND column_name = 'updated_at'")->fetchColumn();
      if ($prec < 6) $warn[] = 'Bảng mt_pages chưa nâng cấp v11.20 — chạy tệp nang-cap-v11.20.sql trong phpMyAdmin';
    } catch (Throwable $e) { /* */ }
  }
  $out['configWarnings'] = $warn;

  // Dữ liệu lệch / chưa đồng bộ trong MySQL
  $integ = [];
  if (!$out['missingTables']) {
    $integ['docsMissingFolder'] = hl_count($db, 'SELECT COUNT(*) FROM mt_documents d LEFT JOIN mt_folders f ON f.id = d.folder_id AND f.owner_id = d.owner_id WHERE d.folder_id IS NOT NULL AND f.id IS NULL');
    $integ['foldersMissingParent'] = hl_count($db, 'SELECT COUNT(*) FROM mt_folders c LEFT JOIN mt_folders p ON p.id = c.parent_id AND p.owner_id = c.owner_id WHERE c.parent_id IS NOT NULL AND p.id IS NULL');
    $integ['sharesWithoutDoc'] = hl_count($db, 'SELECT COUNT(*) FROM mt_doc_shares s LEFT JOIN mt_documents d ON d.id = s.doc_id AND d.owner_id = s.owner_id WHERE d.id IS NULL');
    $integ['translationsWithoutDoc'] = hl_count($db, 'SELECT COUNT(*) FROM (SELECT DISTINCT p.owner_id, p.doc_id FROM mt_pages p LEFT JOIN mt_documents d ON d.id = p.doc_id AND d.owner_id = p.owner_id WHERE d.id IS NULL
                                                    UNION SELECT DISTINCT s.owner_id, s.doc_id FROM mt_summaries s LEFT JOIN mt_documents d ON d.id = s.doc_id AND d.owner_id = s.owner_id WHERE d.id IS NULL) x');
    try { $integ['invalidLayout'] = hl_count($db, "SELECT COUNT(*) FROM mt_pages WHERE kind = 'layout' AND JSON_VALID(content) = 0"); } catch (Throwable $e) { $integ['invalidLayout'] = 0; }
    $limit = (int)($cfg['level1_cloud_pages'] ?? 5);
    $integ['level1OverLimit'] = hl_count($db, "SELECT COUNT(*) FROM (SELECT uid FROM mt_cloud_slots GROUP BY uid HAVING COUNT(*) > $limit) x");
    $integ['pendingComments'] = hl_count($db, "SELECT COUNT(*) FROM mt_comments WHERE status = 'pending'");
    $integ['unreadMessages'] = hl_count($db, 'SELECT COUNT(*) FROM mt_contact_messages WHERE is_read = 0');
  }
  $out['integrity'] = $integ;

  // Chủ dữ liệu (để máy chủ Vercel đối chiếu với Firebase Auth)
  $owners = [];
  if (!$out['missingTables']) {
    $st = $db->query('SELECT uid, SUM(n) n FROM (
        SELECT owner_id uid, COUNT(*) n FROM mt_documents GROUP BY owner_id
        UNION ALL SELECT owner_id, COUNT(*) FROM mt_pages GROUP BY owner_id
        UNION ALL SELECT owner_id, COUNT(*) FROM mt_folders GROUP BY owner_id
        UNION ALL SELECT owner_id, COUNT(*) FROM mt_summaries GROUP BY owner_id
        UNION ALL SELECT uid, COUNT(*) FROM mt_settings GROUP BY uid
        UNION ALL SELECT uid, COUNT(*) FROM mt_cloud_slots GROUP BY uid
      ) x GROUP BY uid LIMIT 5000');
    foreach ($st as $r) $owners[] = ['uid' => $r['uid'], 'rows' => (int)$r['n']];
  }
  $out['owners'] = $owners;

  // Nhật ký lỗi
  if (in_array('mt_error_log', $have, true)) {
    $st = $db->query("SELECT source, kind, SUM(n) n FROM mt_error_log WHERE last_at > UTC_TIMESTAMP() - INTERVAL 1 DAY GROUP BY source, kind");
    $out['errors24h'] = array_map(fn($r) => ['source' => $r['source'], 'kind' => $r['kind'], 'n' => (int)$r['n']], $st->fetchAll(PDO::FETCH_ASSOC));
    $st = $db->query('SELECT source, kind, code, message, path, uid, n, first_at, last_at FROM mt_error_log ORDER BY last_at DESC LIMIT 60');
    $out['recentErrors'] = array_map(fn($r) => [
      'source' => $r['source'], 'kind' => $r['kind'], 'code' => $r['code'], 'message' => $r['message'], 'path' => $r['path'],
      'uid' => $r['uid'], 'n' => (int)$r['n'], 'firstAt' => hl_iso($r['first_at']), 'lastAt' => hl_iso($r['last_at']),
    ], $st->fetchAll(PDO::FETCH_ASSOC));
  } else { $out['errors24h'] = []; $out['recentErrors'] = []; }
  respond(200, $out);
}
