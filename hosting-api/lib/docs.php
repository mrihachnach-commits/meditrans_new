<?php
/**
 * MedTran — tài liệu, thư mục, chia sẻ, cài đặt trên MySQL (v11.15). Người gọi đã đăng nhập ($me từ caller_context).
 * Quyền giống Firestore rules trước đây:
 *   - Chủ tài liệu/thư mục toàn quyền; Quản trị viên (Level 5) đọc/sửa/xoá được của mọi người; Level 4 không có quyền này.
 *   - Người được chia sẻ (email ĐÃ XÁC MINH) chỉ xem tài liệu, không sửa.
 *   - Cài đặt proxyEngine: chỉ Level 2+ (kể cả quản trị).
 *
 *   docsList     { folderId, ownerId? }          → { folders, documents }   (ownerId khác mình: chỉ Level 5)
 *   foldersAll   { }                             → { folders }               (mọi thư mục của mình, theo tên)
 *   sharedList   { }                             → { documents }             (tài liệu người khác chia sẻ cho mình)
 *   docGet       { ownerId, docId }              → { document }
 *   docFindByDrive { driveFileId }               → { document | null }  (v11.20: tài liệu của chính mình gắn với tệp Drive)
 *   docCreate    { name, folderId, driveFileId?, token?, downloadUrl, size, type, clonedFrom? } → { document }
 *   docUpdate    { id, ownerId?, name?, folderId? }       → { document }
 *   docShare     { id, email }                   → { status: added|exists|limit, document }
 *   docUnshare   { id, email }                   → { ok }
 *   folderCreate { name, parentId }              → { folder }
 *   folderUpdate { id, ownerId?, name?, parentId? }       → { folder }
 *   folderDelete { id, ownerId? }                → { ok }   (thư mục con / tài liệu bên trong chuyển lên thư mục cha)
 *   settingGet   { id: 'proxyEngine' }           → { data | null }
 *   settingSet   { id: 'proxyEngine', data }     → { data }
 */
declare(strict_types=1);

const DOC_ID_RE = '/^[A-Za-z0-9_\-]{1,32}$/';
const MAX_DOCS_PER_USER = 20000;
const MAX_FOLDERS_PER_USER = 2000;
const MAX_SHARES_PER_DOC = 50;

function dx_now(): string { return (new DateTime('now', new DateTimeZone('UTC')))->format('Y-m-d H:i:s.v'); }
function dx_iso(?string $dt): ?string {
  if (!$dt) return null;
  $d = DateTime::createFromFormat('Y-m-d H:i:s.u', strlen($dt) === 19 ? "$dt.000" : $dt, new DateTimeZone('UTC'));
  return $d ? $d->format('Y-m-d\TH:i:s.v\Z') : null;
}
function dx_new_id(): string {
  $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  $id = '';
  for ($i = 0; $i < 20; $i++) $id .= $chars[random_int(0, 61)];
  return $id;
}
/** null / '' → null; còn lại phải là mã hợp lệ */
function dx_opt_id(array $b, string $k): ?string {
  if (!array_key_exists($k, $b) || $b[$k] === null || $b[$k] === '') return null;
  $v = $b[$k];
  if (!is_string($v) || !preg_match(DOC_ID_RE, $v)) throw new ApiError(400, "Sai tham số $k.");
  return $v;
}
function dx_name(array $b, int $max): string {
  $v = $b['name'] ?? null;
  if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) throw new ApiError(400, 'Thiếu tên.');
  $v = trim(preg_replace('/[\x00-\x1F\x7F]/u', '', $v) ?? '');
  if ($v === '' || mb_strlen($v) > $max) throw new ApiError(400, "Tên phải từ 1 đến $max ký tự.");
  return $v;
}
function dx_str(array $b, string $k, int $max, string $re = ''): ?string {
  if (!isset($b[$k]) || $b[$k] === '' || $b[$k] === null) return null;
  $v = $b[$k];
  if (!is_string($v) || strlen($v) > $max || !mb_check_encoding($v, 'UTF-8') || ($re !== '' && !preg_match($re, $v))) throw new ApiError(400, "Sai tham số $k.");
  return $v;
}
function dx_safe_url(string $u): bool {
  return $u === '' || (bool)preg_match('#^https://((drive|docs)\.google\.com|firebasestorage\.googleapis\.com|storage\.googleapis\.com)/#', $u);
}
function dx_email($v): string {
  $e = is_string($v) ? strtolower(trim($v)) : '';
  if ($e === '' || strlen($e) > 254 || !filter_var($e, FILTER_VALIDATE_EMAIL)) throw new ApiError(400, 'Email không hợp lệ.');
  return $e;
}
/** Chủ dữ liệu được thao tác: mặc định là mình; người khác chỉ khi Level 5 */
function dx_owner(array $me, array $b): string {
  $o = $b['ownerId'] ?? '';
  if (!is_string($o) || $o === '' || $o === $me['uid']) return $me['uid'];
  if (!preg_match('/^[A-Za-z0-9_\-]{1,128}$/', $o)) throw new ApiError(400, 'Sai tham số ownerId.');
  if ($me['level'] < 5) throw new ApiError(403, 'Bạn không có quyền với dữ liệu của tài khoản khác.');
  return $o;
}
function dx_folder_exists(PDO $db, string $owner, string $id): bool {
  $st = $db->prepare('SELECT 1 FROM mt_folders WHERE id = ? AND owner_id = ?');
  $st->execute([$id, $owner]);
  return $st->fetchColumn() !== false;
}
function dx_folder_row(array $r): array {
  return ['id' => $r['id'], 'name' => $r['name'], 'parentId' => $r['parent_id'], 'ownerId' => $r['owner_id'], 'createdAt' => dx_iso($r['created_at'])];
}
function dx_doc_row(PDO $db, array $r, bool $withShares): array {
  $d = [
    'id' => $r['id'], 'name' => $r['name'], 'folderId' => $r['folder_id'], 'ownerId' => $r['owner_id'],
    'downloadUrl' => $r['download_url'], 'size' => (int)$r['size'], 'type' => $r['type'], 'createdAt' => dx_iso($r['created_at']),
    'sharedWith' => [],
  ];
  if ($r['drive_file_id'] !== null) $d['driveFileId'] = $r['drive_file_id'];
  if ($r['token'] !== null) $d['token'] = $r['token'];
  if ($r['cloned_from'] !== null) $d['clonedFrom'] = $r['cloned_from'];
  if ($withShares) {
    $st = $db->prepare('SELECT email FROM mt_doc_shares WHERE doc_id = ? ORDER BY created_at');
    $st->execute([$r['id']]);
    $d['sharedWith'] = $st->fetchAll(PDO::FETCH_COLUMN);
  }
  return $d;
}
function dx_get_doc(PDO $db, string $owner, string $id): array {
  $st = $db->prepare('SELECT * FROM mt_documents WHERE id = ? AND owner_id = ?');
  $st->execute([$id, $owner]);
  $r = $st->fetch(PDO::FETCH_ASSOC);
  if (!$r) throw new ApiError(404, 'Tài liệu không còn.');
  return $r;
}
function dx_get_folder(PDO $db, string $owner, string $id): array {
  $st = $db->prepare('SELECT * FROM mt_folders WHERE id = ? AND owner_id = ?');
  $st->execute([$id, $owner]);
  $r = $st->fetch(PDO::FETCH_ASSOC);
  if (!$r) throw new ApiError(404, 'Thư mục không còn.');
  return $r;
}
/** Chuyển thư mục $id vào $parent có tạo vòng lặp không (cha là chính nó hoặc con cháu của nó) */
function dx_creates_cycle(PDO $db, string $owner, string $id, ?string $parent): bool {
  $seen = 0;
  while ($parent !== null && $seen++ < 500) {
    if ($parent === $id) return true;
    $st = $db->prepare('SELECT parent_id FROM mt_folders WHERE id = ? AND owner_id = ?');
    $st->execute([$parent, $owner]);
    $p = $st->fetchColumn();
    if ($p === false) return false;
    $parent = $p;
  }
  return $seen >= 500;
}
function dx_proxy_config($data): array {
  if (!is_array($data)) throw new ApiError(400, 'Thiếu cấu hình.');
  $s = function (string $k, int $max, bool $required = false) use ($data): string {
    $v = $data[$k] ?? '';
    if (!is_string($v) || strlen($v) > $max || !mb_check_encoding($v, 'UTF-8')) throw new ApiError(400, "Sai cấu hình $k.");
    if ($required && $v === '') throw new ApiError(400, "Thiếu cấu hình $k.");
    return $v;
  };
  $baseUrl = $s('baseUrl', 512);
  if ($baseUrl !== '' && !preg_match('#^https?://#i', $baseUrl)) throw new ApiError(400, 'Địa chỉ máy dịch phải bắt đầu bằng http:// hoặc https://');
  $mc = $data['maxConcurrent'] ?? null;
  if (!is_int($mc) && !(is_float($mc) && floor($mc) == $mc)) throw new ApiError(400, 'Sai cấu hình maxConcurrent.');
  $mc = (int)$mc;
  if ($mc < 1 || $mc > 200) throw new ApiError(400, 'Sai cấu hình maxConcurrent.');
  return [
    'provider' => $s('provider', 64, true), 'baseUrl' => $baseUrl,
    'modelNormal' => $s('modelNormal', 128), 'modelDeep' => $s('modelDeep', 128), 'modelLayout' => $s('modelLayout', 128),
    'modelOcr' => $s('modelOcr', 128), 'modelReview' => $s('modelReview', 128), 'maxConcurrent' => $mc,
  ];
}

function docs_handle(PDO $db, array $cfg, array $me, string $action, array $b): void {
  $db->exec("SET time_zone = '+00:00'");
  // v11.18: giới hạn số lần ghi mỗi phút (tạo/sửa/xoá tài liệu, thư mục, chia sẻ, cài đặt)
  if (!in_array($action, ['docsList', 'foldersAll', 'sharedList', 'docGet', 'docFindByDrive', 'settingGet'], true)) write_rate_check($db, $cfg, $me);

  switch ($action) {
    case 'docsList': {
      $owner = dx_owner($me, $b);
      $folderId = dx_opt_id($b, 'folderId');
      $st = $db->prepare('SELECT * FROM mt_folders WHERE owner_id = ? AND parent_id <=> ? ORDER BY name');
      $st->execute([$owner, $folderId]);
      $folders = array_map('dx_folder_row', $st->fetchAll(PDO::FETCH_ASSOC));
      $st = $db->prepare('SELECT * FROM mt_documents WHERE owner_id = ? AND folder_id <=> ? ORDER BY created_at DESC LIMIT 5000');
      $st->execute([$owner, $folderId]);
      $docs = array_map(fn($r) => dx_doc_row($db, $r, true), $st->fetchAll(PDO::FETCH_ASSOC));
      respond(200, ['folders' => $folders, 'documents' => $docs]);
    }

    case 'foldersAll': {
      $st = $db->prepare('SELECT * FROM mt_folders WHERE owner_id = ? ORDER BY name');
      $st->execute([$me['uid']]);
      respond(200, ['folders' => array_map('dx_folder_row', $st->fetchAll(PDO::FETCH_ASSOC))]);
    }

    case 'sharedList': {
      if (empty($me['verified']) || $me['email'] === '') throw new ApiError(403, 'Hãy xác minh email để xem tài liệu được chia sẻ.');
      $st = $db->prepare('SELECT d.* FROM mt_doc_shares s JOIN mt_documents d ON d.id = s.doc_id AND d.owner_id = s.owner_id
                          WHERE s.email = ? ORDER BY d.created_at DESC LIMIT 2000');
      $st->execute([$me['email']]);
      // Người nhận không thấy danh sách email khác được chia sẻ cùng tài liệu
      respond(200, ['documents' => array_map(fn($r) => dx_doc_row($db, $r, false), $st->fetchAll(PDO::FETCH_ASSOC))]);
    }

    case 'docGet': {
      $owner = str_arg($b, 'ownerId'); $id = str_arg($b, 'docId', 32);
      if (!can_read_doc($db, $cfg, $me, $owner, $id)) throw new ApiError(403, 'Bạn không có quyền xem tài liệu này.');
      $r = dx_get_doc($db, $owner, $id);
      respond(200, ['document' => dx_doc_row($db, $r, $owner === $me['uid'] || $me['level'] >= 5)]);
    }

    case 'docFindByDrive': {
      $drive = dx_str($b, 'driveFileId', 128, '/^[A-Za-z0-9_\-]+$/');
      if ($drive === null || $drive === '') throw new ApiError(400, 'Thiếu mã tệp Drive.');
      $st = $db->prepare('SELECT * FROM mt_documents WHERE owner_id = ? AND drive_file_id = ? ORDER BY created_at DESC LIMIT 1');
      $st->execute([$me['uid'], $drive]);
      $r = $st->fetch(PDO::FETCH_ASSOC);
      respond(200, ['document' => $r ? dx_doc_row($db, $r, true) : null]);
    }

    case 'docCreate': {
      $owner = $me['uid'];
      $name = dx_name($b, 256);
      $folderId = dx_opt_id($b, 'folderId');
      if ($folderId !== null && !dx_folder_exists($db, $owner, $folderId)) throw new ApiError(400, 'Thư mục không tồn tại.');
      $url = is_string($b['downloadUrl'] ?? null) ? $b['downloadUrl'] : '';
      if (strlen($url) > 2048 || !dx_safe_url($url)) throw new ApiError(400, 'Liên kết tệp không hợp lệ.');
      $drive = dx_str($b, 'driveFileId', 128, '/^[A-Za-z0-9_\-]+$/');
      $token = dx_str($b, 'token', 128);
      $type = dx_str($b, 'type', 128) ?? '';
      $cloned = dx_str($b, 'clonedFrom', 128, '/^[A-Za-z0-9_\-]+$/');
      $size = $b['size'] ?? 0;
      if (!is_int($size) && !(is_float($size) && floor($size) == $size)) $size = 0;
      $size = max(0, (int)$size);
      $cnt = $db->prepare('SELECT COUNT(*) FROM mt_documents WHERE owner_id = ?'); $cnt->execute([$owner]);
      if ((int)$cnt->fetchColumn() >= MAX_DOCS_PER_USER) throw new ApiError(400, 'Đã đạt số tài liệu tối đa của tài khoản.');
      $id = dx_new_id();
      $db->prepare('INSERT INTO mt_documents (id, owner_id, folder_id, name, drive_file_id, token, download_url, size, type, cloned_from, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
         ->execute([$id, $owner, $folderId, $name, $drive, $token, $url, $size, $type, $cloned, dx_now()]);
      respond(200, ['document' => dx_doc_row($db, dx_get_doc($db, $owner, $id), true)]);
    }

    case 'docUpdate': {
      $owner = dx_owner($me, $b);
      $id = str_arg($b, 'id', 32);
      dx_get_doc($db, $owner, $id);
      if (array_key_exists('name', $b)) $db->prepare('UPDATE mt_documents SET name = ? WHERE id = ? AND owner_id = ?')->execute([dx_name($b, 256), $id, $owner]);
      if (array_key_exists('folderId', $b)) {
        $f = dx_opt_id($b, 'folderId');
        if ($f !== null && !dx_folder_exists($db, $owner, $f)) throw new ApiError(400, 'Thư mục không tồn tại.');
        $db->prepare('UPDATE mt_documents SET folder_id = ? WHERE id = ? AND owner_id = ?')->execute([$f, $id, $owner]);
      }
      respond(200, ['document' => dx_doc_row($db, dx_get_doc($db, $owner, $id), true)]);
    }

    case 'docShare':
    case 'docUnshare': {
      $owner = $me['uid']; // chỉ chủ tài liệu chia sẻ / thu hồi
      $id = str_arg($b, 'id', 32);
      $email = dx_email($b['email'] ?? '');
      $doc = dx_get_doc($db, $owner, $id);
      if ($action === 'docUnshare') {
        $db->prepare('DELETE FROM mt_doc_shares WHERE doc_id = ? AND owner_id = ? AND email = ?')->execute([$id, $owner, $email]);
        $db->prepare('DELETE FROM mt_access_cache WHERE owner_id = ? AND doc_id = ?')->execute([$owner, $id]);
        respond(200, ['ok' => true]);
      }
      if ($email === $me['email']) throw new ApiError(400, 'Không cần chia sẻ tài liệu cho chính mình.');
      $db->beginTransaction();
      try {
        $st = $db->prepare('SELECT email FROM mt_doc_shares WHERE doc_id = ? FOR UPDATE');
        $st->execute([$id]);
        $list = $st->fetchAll(PDO::FETCH_COLUMN);
        if (in_array($email, $list, true)) $status = 'exists';
        elseif (count($list) >= MAX_SHARES_PER_DOC) $status = 'limit';
        else {
          $db->prepare('INSERT INTO mt_doc_shares (doc_id, owner_id, email, created_at) VALUES (?, ?, ?, ?)')->execute([$id, $owner, $email, dx_now()]);
          $status = 'added';
        }
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, ['status' => $status, 'document' => dx_doc_row($db, $doc, true)]);
    }

    case 'folderCreate': {
      $owner = $me['uid'];
      $name = dx_name($b, 128);
      $parent = dx_opt_id($b, 'parentId');
      if ($parent !== null && !dx_folder_exists($db, $owner, $parent)) throw new ApiError(400, 'Thư mục cha không tồn tại.');
      $cnt = $db->prepare('SELECT COUNT(*) FROM mt_folders WHERE owner_id = ?'); $cnt->execute([$owner]);
      if ((int)$cnt->fetchColumn() >= MAX_FOLDERS_PER_USER) throw new ApiError(400, 'Đã đạt số thư mục tối đa của tài khoản.');
      $id = dx_new_id();
      $db->prepare('INSERT INTO mt_folders (id, owner_id, name, parent_id, created_at) VALUES (?, ?, ?, ?, ?)')->execute([$id, $owner, $name, $parent, dx_now()]);
      respond(200, ['folder' => dx_folder_row(dx_get_folder($db, $owner, $id))]);
    }

    case 'folderUpdate': {
      $owner = dx_owner($me, $b);
      $id = str_arg($b, 'id', 32);
      dx_get_folder($db, $owner, $id);
      if (array_key_exists('name', $b)) $db->prepare('UPDATE mt_folders SET name = ? WHERE id = ? AND owner_id = ?')->execute([dx_name($b, 128), $id, $owner]);
      if (array_key_exists('parentId', $b)) {
        $p = dx_opt_id($b, 'parentId');
        if ($p !== null && !dx_folder_exists($db, $owner, $p)) throw new ApiError(400, 'Thư mục cha không tồn tại.');
        if (dx_creates_cycle($db, $owner, $id, $p)) throw new ApiError(400, 'Không thể chuyển thư mục vào chính nó hoặc thư mục con của nó.');
        $db->prepare('UPDATE mt_folders SET parent_id = ? WHERE id = ? AND owner_id = ?')->execute([$p, $id, $owner]);
      }
      respond(200, ['folder' => dx_folder_row(dx_get_folder($db, $owner, $id))]);
    }

    case 'folderDelete': {
      $owner = dx_owner($me, $b);
      $id = str_arg($b, 'id', 32);
      $f = dx_get_folder($db, $owner, $id);
      $db->beginTransaction();
      try {
        // Không để tài liệu "biến mất": nội dung bên trong chuyển lên thư mục cha
        $db->prepare('UPDATE mt_folders SET parent_id = ? WHERE owner_id = ? AND parent_id = ?')->execute([$f['parent_id'], $owner, $id]);
        $db->prepare('UPDATE mt_documents SET folder_id = ? WHERE owner_id = ? AND folder_id = ?')->execute([$f['parent_id'], $owner, $id]);
        $db->prepare('DELETE FROM mt_folders WHERE id = ? AND owner_id = ?')->execute([$id, $owner]);
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, ['ok' => true]);
    }

    case 'settingGet':
    case 'settingSet': {
      if (($b['id'] ?? '') !== 'proxyEngine') throw new ApiError(400, 'Cài đặt không hợp lệ.');
      if ($me['level'] < 4) throw new ApiError(403, 'Cấu hình máy dịch dành cho Gói Doanh nghiệp (Level 4) trở lên.');
      if ($action === 'settingSet') {
        $data = dx_proxy_config($b['data'] ?? null);
        $data['updatedAt'] = (new DateTime('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');
        $db->prepare('REPLACE INTO mt_settings (uid, setting_id, data, updated_at) VALUES (?, ?, ?, ?)')
           ->execute([$me['uid'], 'proxyEngine', json_encode($data, JSON_UNESCAPED_UNICODE), dx_now()]);
        respond(200, ['data' => $data]);
      }
      $st = $db->prepare('SELECT data FROM mt_settings WHERE uid = ? AND setting_id = ?');
      $st->execute([$me['uid'], 'proxyEngine']);
      $raw = $st->fetchColumn();
      respond(200, ['data' => $raw === false ? null : json_decode((string)$raw, true)]);
    }
  }
  throw new ApiError(400, 'Thao tác không hợp lệ.');
}
