<?php
/**
 * MedTran — API lưu bản dịch trên MySQL (chạy trên hosting PHP 8.1+ / cPanel).
 *
 * Mọi yêu cầu: POST JSON { "action": "...", ... } kèm "Authorization: Bearer <Firebase ID token>".
 *
 *   load        { ownerId, docId }                    → { pages: {n:{content,status}}, layout: {n:"[...]"}, summaries: [...] }
 *   savePage    { ownerId, docId, page, content }     → { saved, reason? }       (Level 1: tối đa 5 trang online / tài khoản)
 *   saveLayout  { ownerId, docId, page, content }     → { saved, reason? }       (content = JSON các cặp {s, v})
 *   saveSummary { ownerId, docId, content, type, range } → { saved, id }
 *   slots       {}                                    → { keys: ["docId/page", …], limit }
 *   copyDoc     { srcOwner, srcDoc, dstDoc }          → { copied }               (lưu bản sao tài liệu được chia sẻ)
 *   deleteDoc   { ownerId, docId }                    → { deleted }
 *   usageGet    { day }                               → { normal, layout, summary }
 *   usageSet    { day, normal, layout, summary }      → số đếm sau khi gộp (chỉ tăng, không giảm)
 *   docsList / foldersAll / sharedList / docGet / docCreate / docUpdate / docShare / docUnshare /
 *   folderCreate / folderUpdate / folderDelete / settingGet / settingSet   — xem lib/docs.php (v11.15)
 *   logError    { kind, code?, message?, path? }     → { ok }                   (trình duyệt báo lỗi, v11.16)
 *   health      {}                                    → { ok, db } (không cần đăng nhập)
 *
 * Từ máy chủ Vercel (header "X-Purge-Secret"):
 *   site.diag / site.fix / site.logError — kiểm tra hệ thống, nhật ký lỗi (lib/health.php, v11.16)
 *   site.*              — bài viết, trang, tác giả, bình luận, tin liên hệ (xem lib/site.php)
 *   purgeUser { uid }   — xoá tài khoản;   purgeAll { keepUid? } — Đặt lại toàn bộ hệ thống
 */
declare(strict_types=1);
require __DIR__ . '/lib/auth.php';
/** v11.20: phiên bản một trang = thời điểm sửa tính bằng micro giây (cột DATETIME(6); bảng cũ DATETIME → bội số 1.000.000) */
const PAGE_VERSION_SQL = 'CAST(UNIX_TIMESTAMP(updated_at) * 1000000 AS UNSIGNED)';

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

// v11.18: ưu tiên tệp cấu hình NẰM NGOÀI thư mục web (không ai tải được kể cả khi máy chủ cấu hình sai):
//   1) đường dẫn trong biến môi trường MEDTRAN_CONFIG; 2) ../medtran-config.php (thư mục cha của thư mục API); 3) config.php cạnh index.php
$cfgFile = '';
foreach ([getenv('MEDTRAN_CONFIG') ?: '', dirname(__DIR__) . '/medtran-config.php', __DIR__ . '/config.php'] as $cand) {
  if ($cand !== '' && is_file($cand)) { $cfgFile = $cand; break; }
}
if ($cfgFile === '') { http_response_code(500); echo json_encode(['error' => 'Chưa có config.php (sao chép từ config.sample.php).']); exit; }
$cfg = require $cfgFile;

// ---- CORS: chỉ trang MedTran được gọi ----
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
  if (!in_array($origin, $cfg['allowed_origins'], true)) { http_response_code(403); echo json_encode(['error' => 'Nguồn gọi không được phép.']); exit; }
  header('Access-Control-Allow-Origin: ' . $origin);
  header('Vary: Origin');
  header('Access-Control-Allow-Headers: Authorization, Content-Type, X-Firebase-AppCheck');
  header('Access-Control-Allow-Methods: POST, OPTIONS');
  header('Access-Control-Max-Age: 86400');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') { http_response_code(204); exit; }

function respond(int $status, array $data): void { http_response_code($status); echo json_encode($data, JSON_UNESCAPED_UNICODE); exit; }

function str_arg(array $b, string $k, int $max = 128, string $re = '/^[A-Za-z0-9_\-]+$/'): string {
  $v = $b[$k] ?? '';
  if (!is_string($v) || $v === '' || strlen($v) > $max || !preg_match($re, $v)) throw new ApiError(400, "Thiếu hoặc sai tham số $k.");
  return $v;
}
function page_arg(array $b): int {
  $p = $b['page'] ?? null;
  if (!is_int($p) && !(is_string($p) && ctype_digit($p))) throw new ApiError(400, 'Sai số trang.');
  $p = (int)$p;
  if ($p < 1 || $p > 100000) throw new ApiError(400, 'Sai số trang.');
  return $p;
}
function text_arg(array $b, string $k, int $maxBytes): string {
  $v = $b[$k] ?? null;
  if (!is_string($v)) throw new ApiError(400, "Thiếu $k.");
  if (strlen($v) > $maxBytes) throw new ApiError(413, 'Nội dung quá lớn.');
  if (!mb_check_encoding($v, 'UTF-8')) throw new ApiError(400, 'Nội dung không phải UTF-8.');
  return $v;
}

/**
 * Yêu cầu từ máy chủ Vercel: header X-Purge-Secret phải khớp khoá (≥ 32 ký tự).
 * v11.18: hai khoá riêng — 'purge' (xoá dữ liệu: purgeUser/purgeAll) dùng purge_secret; mọi thao tác khác (bài viết,
 * kiểm tra hệ thống, hạn mức AI) dùng server_secret. Chưa đặt server_secret → dùng chung purge_secret như bản cũ.
 */
function require_server_secret(array $cfg, string $kind = 'server'): void {
  $secret = $kind === 'purge' ? (string)($cfg['purge_secret'] ?? '')
    : (string)(($cfg['server_secret'] ?? '') !== '' ? $cfg['server_secret'] : ($cfg['purge_secret'] ?? ''));
  $given = (string)($_SERVER['HTTP_X_PURGE_SECRET'] ?? '');
  if (strlen($secret) < 32 || !hash_equals($secret, $given)) throw new ApiError(403, 'Không có quyền.');
}

/** Chức năng Lưu trữ bản dịch (nâng cấp riêng): chưa bật gói → chỉ lưu thử 5 trang (docId/page). */
function reserve_slot(PDO $db, array $cfg, array $me, string $owner, string $docId, int $page): bool {
  if (!empty($me['storage']) || $me['level'] >= 5 || $owner !== $me['uid']) return true;
  $key = "$docId/$page";
  $limit = trial_cloud_pages($cfg, $me);
  $db->beginTransaction();
  try {
    // Khoá các suất của tài khoản để hai yêu cầu song song không cùng vượt giới hạn
    $st = $db->prepare('SELECT slot_key FROM mt_cloud_slots WHERE uid = ? FOR UPDATE');
    $st->execute([$me['uid']]);
    $keys = $st->fetchAll(PDO::FETCH_COLUMN);
    if (in_array($key, $keys, true)) { $db->commit(); return true; }
    if (count($keys) >= $limit) { $db->commit(); return false; }
    $db->prepare('INSERT IGNORE INTO mt_cloud_slots (uid, slot_key) VALUES (?, ?)')->execute([$me['uid'], $key]);
    $db->commit();
    return true;
  } catch (Throwable $e) { $db->rollBack(); throw $e; }
}

try {
  // v11.20: yêu cầu quá 12 MB → 413 rõ ràng (trước đây bị cắt cụt rồi báo "Thao tác không hợp lệ")
  if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 12_000_000) throw new ApiError(413, 'Nội dung gửi lên quá lớn (tối đa 12 MB).');
  $raw = file_get_contents('php://input', false, null, 0, 12_000_001);
  if ($raw !== false && strlen($raw) > 12_000_000) throw new ApiError(413, 'Nội dung gửi lên quá lớn (tối đa 12 MB).');
  $body = json_decode($raw === false ? '' : $raw, true);
  if (!is_array($body)) $body = [];
  $action = (string)($body['action'] ?? '');

  $db = new PDO(
    sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', $cfg['db_host'], $cfg['db_name']),
    $cfg['db_user'], $cfg['db_pass'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
  );

  if ($action === 'health' || ($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') respond(200, ['ok' => true, 'db' => (int)$db->query('SELECT 1')->fetchColumn() === 1]);

  // ---- Yêu cầu từ máy chủ Vercel ----
  if (in_array($action, ['site.aiAcquire', 'site.aiRelease', 'site.aiUsage'], true)) {
    require_server_secret($cfg);
    require __DIR__ . '/lib/aiquota.php';
    aiquota_handle($db, $action, $body); // luôn trả lời và thoát
  }

  if (in_array($action, ['site.logError', 'site.diag', 'site.fix'], true)) {
    require_server_secret($cfg);
    require_once __DIR__ . '/lib/health.php';
    health_site($db, $cfg, $action, $body); // luôn trả lời và thoát
  }

  if (strncmp($action, 'site.', 5) === 0) {
    require_server_secret($cfg);
    require __DIR__ . '/lib/site.php';
    site_handle($db, $action, $body); // luôn trả lời và thoát
  }

  if ($action === 'purgeUser' || $action === 'purgeAll') {
    require_server_secret($cfg, 'purge');
    $counts = [];
    if ($action === 'purgeUser') {
      $uid = str_arg($body, 'uid');
      foreach (['mt_pages' => 'owner_id', 'mt_summaries' => 'owner_id', 'mt_cloud_slots' => 'uid', 'mt_daily_usage' => 'uid', 'mt_profile_cache' => 'uid', 'mt_access_cache' => 'uid',
                'mt_documents' => 'owner_id', 'mt_folders' => 'owner_id', 'mt_doc_shares' => 'owner_id', 'mt_settings' => 'uid', 'mt_ai_usage' => 'uid', 'mt_storage' => 'uid'] as $t => $col) {
        $st = $db->prepare("DELETE FROM $t WHERE $col = ?"); $st->execute([$uid]); $counts[$t] = $st->rowCount();
      }
      $db->prepare('DELETE FROM mt_access_cache WHERE owner_id = ?')->execute([$uid]);
    } else {
      foreach (['mt_pages', 'mt_summaries', 'mt_cloud_slots', 'mt_daily_usage', 'mt_profile_cache', 'mt_access_cache',
                'mt_documents', 'mt_folders', 'mt_doc_shares', 'mt_settings', 'mt_ai_usage', 'mt_storage'] as $t) {
        $counts[$t] = (int)$db->exec("DELETE FROM $t");
      }
    }
    respond(200, ['ok' => true, 'deleted' => $counts]);
  }

  // ---- Yêu cầu từ trình duyệt (cần đăng nhập) ----
  $me = caller_context($db, $cfg);
  require_once __DIR__ . '/lib/limits.php';

  // Quản trị (Level 5+) vừa đổi Level / gói lưu trữ / vai trò / khoá tài khoản → bỏ bộ đệm quyền của tài khoản đó ngay
  if ($action === 'clearUserCache') {
    if ($me['level'] < 5) throw new ApiError(403, 'Không có quyền.');
    $target = str_arg($body, 'uid');
    $db->prepare('DELETE FROM mt_profile_cache WHERE uid = ?')->execute([$target]);
    $db->prepare('DELETE FROM mt_access_cache WHERE uid = ?')->execute([$target]);
    respond(200, ['ok' => true]);
  }

  // v11.16: trình duyệt báo lỗi Firebase / MySQL / đồng bộ cho mục "Kiểm tra hệ thống"
  if ($action === 'logError') {
    require_once __DIR__ . '/lib/health.php';
    health_user_log($db, $me, $body);
  }

  // v11.15: tài liệu, thư mục, chia sẻ, cài đặt
  if (in_array($action, ['docsList', 'foldersAll', 'sharedList', 'docGet', 'docFindByDrive', 'docCreate', 'docUpdate', 'docShare', 'docUnshare', 'folderCreate', 'folderUpdate', 'folderDelete', 'settingGet', 'settingSet'], true)) {
    require __DIR__ . '/lib/docs.php';
    docs_handle($db, $cfg, $me, $action, $body); // luôn trả lời và thoát
  }

  switch ($action) {
    case 'load': {
      $owner = str_arg($body, 'ownerId'); $docId = str_arg($body, 'docId');
      if (!can_read_doc($db, $cfg, $me, $owner, $docId)) throw new ApiError(403, 'Bạn không có quyền xem tài liệu này.');
      $st = $db->prepare('SELECT kind, page, content, status, ' . PAGE_VERSION_SQL . ' AS ts FROM mt_pages WHERE owner_id = ? AND doc_id = ?');
      $st->execute([$owner, $docId]);
      $pages = new stdClass(); $layout = new stdClass(); $versions = new stdClass();
      foreach ($st as $r) {
        if ($r['kind'] === 'layout') { $layout->{$r['page']} = $r['content']; $versions->{'layout/' . $r['page']} = (int)$r['ts']; }
        else { $pages->{$r['page']} = ['content' => $r['content'], 'status' => $r['status'], 'v' => (int)$r['ts']]; $versions->{'text/' . $r['page']} = (int)$r['ts']; }
      }
      $st = $db->prepare('SELECT id, content, type, range_label, created_at FROM mt_summaries WHERE owner_id = ? AND doc_id = ? ORDER BY id');
      $st->execute([$owner, $docId]);
      $summaries = array_map(fn($r) => ['id' => (int)$r['id'], 'content' => $r['content'], 'type' => $r['type'], 'range' => $r['range_label'], 'createdAt' => $r['created_at']], $st->fetchAll());
      respond(200, ['pages' => $pages, 'layout' => $layout, 'summaries' => $summaries, 'versions' => $versions]);
    }

    case 'savePage':
    case 'saveLayout': {
      $owner = str_arg($body, 'ownerId'); $docId = str_arg($body, 'docId'); $page = page_arg($body);
      if (!can_write_doc($me, $owner)) throw new ApiError(403, 'Chỉ chủ tài liệu mới lưu được bản dịch.');
      $isLayout = $action === 'saveLayout';
      $content = text_arg($body, 'content', (int)$cfg[$isLayout ? 'max_layout_bytes' : 'max_text_bytes']);
      if ($isLayout && !is_array(json_decode($content, true))) throw new ApiError(400, 'Bản dịch giữ định dạng không hợp lệ.');
      write_rate_check($db, $cfg, $me);
      $kind = $isLayout ? 'layout' : 'text';
      // v11.18: phiên bản trang hiện có (dung lượng cũ + thời điểm sửa) — chống ghi đè bản mới hơn từ máy khác
      // v11.20: phiên bản = micro giây (cột DATETIME(6), xem nang-cap-v11.20.sql); bảng cũ DATETIME vẫn chạy (độ phân giải 1 giây)
      $st = $db->prepare('SELECT LENGTH(content) AS len, ' . PAGE_VERSION_SQL . ' AS ts FROM mt_pages WHERE owner_id = ? AND doc_id = ? AND kind = ? AND page = ?');
      $st->execute([$owner, $docId, $kind, $page]);
      $old = $st->fetch() ?: null;
      $base = $body['baseVersion'] ?? null;
      if (is_int($base) && $base > 0 && $base < 100_000_000_000) $base *= 1_000_000; // máy khách cũ gửi theo giây
      if ($old && is_int($base) && $base >= 0 && (int)$old['ts'] > $base) {
        respond(409, ['error' => "Trang $page đã được lưu từ máy khác sau khi bạn mở tài liệu. Tải lại tài liệu để xem bản mới nhất trước khi lưu đè.", 'conflict' => true, 'serverVersion' => (int)$old['ts']]);
      }
      $delta = strlen($content) - ($old ? (int)$old['len'] : 0);
      storage_check($db, $cfg, $me, $owner, $delta);
      if (!reserve_slot($db, $cfg, $me, $owner, $docId, $page)) respond(200, ['saved' => false, 'reason' => 'LEVEL1_LIMIT', 'limit' => trial_cloud_pages($cfg, $me)]);
      // v11.20: tạo dòng mt_storage TRƯỚC khi ghi (trước đây tính sau → trang mới bị cộng hai lần); ghi + cộng dung lượng trong một giao dịch
      storage_bytes($db, $owner);
      $db->beginTransaction();
      try {
        $db->prepare('INSERT INTO mt_pages (owner_id, doc_id, kind, page, content, status) VALUES (?, ?, ?, ?, ?, ?)
                      ON DUPLICATE KEY UPDATE content = VALUES(content), status = VALUES(status), updated_at = CURRENT_TIMESTAMP(6)')
           ->execute([$owner, $docId, $kind, $page, $content, 'success']);
        storage_add($db, $owner, $delta);
        $st = $db->prepare('SELECT ' . PAGE_VERSION_SQL . ' FROM mt_pages WHERE owner_id = ? AND doc_id = ? AND kind = ? AND page = ?');
        $st->execute([$owner, $docId, $kind, $page]);
        $version = (int)$st->fetchColumn();
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, ['saved' => true, 'version' => $version]);
    }

    case 'saveSummary': {
      $owner = str_arg($body, 'ownerId'); $docId = str_arg($body, 'docId');
      if (!can_write_doc($me, $owner)) throw new ApiError(403, 'Chỉ chủ tài liệu mới lưu được tóm tắt.');
      $content = text_arg($body, 'content', (int)$cfg['max_summary_bytes']);
      // v11.20: thêm 'range' (tóm tắt theo khoảng trang), khớp firestore.rules
      $type = in_array($body['type'] ?? '', ['page', 'chapter', 'document', 'range'], true) ? $body['type'] : 'page';
      $range = preg_match('/^[0-9\-]{1,32}$/', (string)($body['range'] ?? '')) ? (string)$body['range'] : '';
      write_rate_check($db, $cfg, $me);
      storage_check($db, $cfg, $me, $owner, strlen($content));
      storage_bytes($db, $owner);
      $db->beginTransaction();
      try {
        $db->prepare('INSERT INTO mt_summaries (owner_id, doc_id, content, type, range_label) VALUES (?, ?, ?, ?, ?)')
           ->execute([$owner, $docId, $content, $type, $range]);
        $id = (int)$db->lastInsertId();
        storage_add($db, $owner, strlen($content));
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, ['saved' => true, 'id' => $id]);
    }

    case 'slots': {
      $st = $db->prepare('SELECT slot_key FROM mt_cloud_slots WHERE uid = ? ORDER BY created_at');
      $st->execute([$me['uid']]);
      respond(200, ['keys' => $st->fetchAll(PDO::FETCH_COLUMN), 'limit' => (!empty($me['storage']) || $me['level'] >= 5) ? null : trial_cloud_pages($cfg, $me)]);
    }

    case 'copyDoc': {
      $srcOwner = str_arg($body, 'srcOwner'); $srcDoc = str_arg($body, 'srcDoc'); $dstDoc = str_arg($body, 'dstDoc');
      if (!can_read_doc($db, $cfg, $me, $srcOwner, $srcDoc)) throw new ApiError(403, 'Bạn không có quyền xem tài liệu gốc.');
      $dst = $me['uid'];
      $copied = 0;
      write_rate_check($db, $cfg, $me);
      $st = $db->prepare('SELECT (SELECT COALESCE(SUM(LENGTH(content)), 0) FROM mt_pages WHERE owner_id = ? AND doc_id = ?) + (SELECT COALESCE(SUM(LENGTH(content)), 0) FROM mt_summaries WHERE owner_id = ? AND doc_id = ?)');
      $st->execute([$srcOwner, $srcDoc, $srcOwner, $srcDoc]);
      storage_check($db, $cfg, $me, $dst, (int)$st->fetchColumn());
      if (!empty($me['storage']) || $me['level'] >= 5) {
        $st = $db->prepare('INSERT INTO mt_pages (owner_id, doc_id, kind, page, content, status)
                            SELECT ?, ?, kind, page, content, status FROM mt_pages WHERE owner_id = ? AND doc_id = ?
                            ON DUPLICATE KEY UPDATE content = VALUES(content), status = VALUES(status)');
        $st->execute([$dst, $dstDoc, $srcOwner, $srcDoc]);
        $copied = $st->rowCount();
      } else {
        // Level 1: chỉ chép những trang còn suất lưu online
        $st = $db->prepare('SELECT kind, page, content, status FROM mt_pages WHERE owner_id = ? AND doc_id = ? ORDER BY page, kind');
        $st->execute([$srcOwner, $srcDoc]);
        $ins = $db->prepare('INSERT INTO mt_pages (owner_id, doc_id, kind, page, content, status) VALUES (?, ?, ?, ?, ?, ?)
                             ON DUPLICATE KEY UPDATE content = VALUES(content), status = VALUES(status)');
        foreach ($st->fetchAll() as $r) {
          if (!reserve_slot($db, $cfg, $me, $dst, $dstDoc, (int)$r['page'])) continue;
          $ins->execute([$dst, $dstDoc, $r['kind'], $r['page'], $r['content'], $r['status']]);
          $copied++;
        }
      }
      $db->prepare('INSERT INTO mt_summaries (owner_id, doc_id, content, type, range_label)
                    SELECT ?, ?, content, type, range_label FROM mt_summaries WHERE owner_id = ? AND doc_id = ?')
         ->execute([$dst, $dstDoc, $srcOwner, $srcDoc]);
      storage_forget($db, $dst);
      respond(200, ['copied' => $copied]);
    }

    case 'deleteDoc': {
      $owner = str_arg($body, 'ownerId'); $docId = str_arg($body, 'docId');
      if (!can_write_doc($me, $owner)) throw new ApiError(403, 'Chỉ chủ tài liệu mới xoá được.');
      $st = $db->prepare('DELETE FROM mt_pages WHERE owner_id = ? AND doc_id = ?'); $st->execute([$owner, $docId]);
      $n = $st->rowCount();
      $db->prepare('DELETE FROM mt_summaries WHERE owner_id = ? AND doc_id = ?')->execute([$owner, $docId]);
      $db->prepare('DELETE FROM mt_access_cache WHERE owner_id = ? AND doc_id = ?')->execute([$owner, $docId]);
      // v11.15: xoá luôn hồ sơ tài liệu và danh sách chia sẻ
      $db->prepare('DELETE FROM mt_doc_shares WHERE doc_id = ? AND owner_id = ?')->execute([$docId, $owner]);
      $db->prepare('DELETE FROM mt_documents WHERE id = ? AND owner_id = ?')->execute([$docId, $owner]);
      storage_forget($db, $owner);
      // Suất lưu online Level 1 KHÔNG trả lại khi xoá (giống bản Firebase) — tránh xoá/lưu lại để vượt giới hạn
      respond(200, ['deleted' => $n]);
    }

    case 'usageGet':
    case 'usageSet': {
      $day = str_arg($body, 'day', 10, '/^\d{4}-\d{2}-\d{2}$/');
      if ($action === 'usageSet') {
        $n = fn($k) => max(0, min(1000000, (int)($body[$k] ?? 0)));
        // GREATEST: số đếm chỉ tăng — không xoá được lượt đã dùng bằng cách gửi số nhỏ hơn
        $db->prepare('INSERT INTO mt_daily_usage (uid, day, normal, layout, summary) VALUES (?, ?, ?, ?, ?)
                      ON DUPLICATE KEY UPDATE normal = GREATEST(normal, VALUES(normal)), layout = GREATEST(layout, VALUES(layout)), summary = GREATEST(summary, VALUES(summary))')
           ->execute([$me['uid'], $day, $n('normal'), $n('layout'), $n('summary')]);
      }
      $st = $db->prepare('SELECT normal, layout, summary FROM mt_daily_usage WHERE uid = ? AND day = ?');
      $st->execute([$me['uid'], $day]);
      $r = $st->fetch() ?: ['normal' => 0, 'layout' => 0, 'summary' => 0];
      respond(200, ['normal' => (int)$r['normal'], 'layout' => (int)$r['layout'], 'summary' => (int)$r['summary']]);
    }

    default:
      throw new ApiError(400, 'Thao tác không hợp lệ.');
  }
} catch (ApiError $e) {
  respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
  error_log('[medtran-api] ' . $e->getMessage());
  // v11.16: ghi vào nhật ký lỗi để mục "Kiểm tra hệ thống" thấy được (không làm hỏng câu trả lời nếu ghi lỗi)
  if (isset($db) && $db instanceof PDO) {
    try {
      if ($db->inTransaction()) $db->rollBack();
      require_once __DIR__ . '/lib/health.php';
      health_log($db, 'mysql', ['kind' => 'mysql', 'code' => (string)$e->getCode(), 'message' => $e->getMessage(), 'path' => (string)($action ?? '')], '');
    } catch (Throwable $e2) { /* bỏ qua */ }
  }
  respond(500, ['error' => 'Lỗi máy chủ lưu bản dịch.']);
}
