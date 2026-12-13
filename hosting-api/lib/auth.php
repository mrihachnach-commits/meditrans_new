<?php
/**
 * Xác thực người gọi bằng Firebase ID token (JWT RS256 do Google ký) và đọc Level / quyền từ Firebase.
 * Không cần thư viện ngoài: dùng openssl + curl có sẵn trong PHP của hosting.
 */

final class ApiError extends Exception {
  public int $status;
  public string $codeName;
  public function __construct(int $status, string $message, string $codeName = '') {
    parent::__construct($message);
    $this->status = $status;
    $this->codeName = $codeName;
  }
}

function b64url_decode(string $s): string {
  $r = strtr($s, '-_', '+/');
  $pad = strlen($r) % 4;
  if ($pad) $r .= str_repeat('=', 4 - $pad);
  $out = base64_decode($r, true);
  if ($out === false) throw new ApiError(401, 'Token không hợp lệ.');
  return $out;
}

function cache_dir(): string {
  $d = dirname(__DIR__) . '/cache';
  if (!is_dir($d)) @mkdir($d, 0700, true);
  return $d;
}

/** Chứng chỉ công khai Google dùng để ký Firebase ID token (đệm trong thư mục cache theo Cache-Control). */
function google_certs(array $cfg): array {
  if (!empty($cfg['certs_override'])) return json_decode((string)file_get_contents($cfg['certs_override']), true) ?: [];
  $file = cache_dir() . '/securetoken-certs.json';
  if (is_file($file)) {
    $c = json_decode((string)file_get_contents($file), true);
    if (is_array($c) && ($c['expires'] ?? 0) > time() && !empty($c['keys'])) return $c['keys'];
  }
  $url = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
  $headers = [];
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_HEADERFUNCTION => function ($c, $h) use (&$headers) { $headers[] = $h; return strlen($h); },
  ]);
  $body = curl_exec($ch);
  $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  $keys = $code === 200 ? json_decode((string)$body, true) : null;
  if (!is_array($keys) || !$keys) throw new ApiError(503, 'Không lấy được khoá xác thực của Google. Thử lại sau.');
  $maxAge = 3600;
  foreach ($headers as $h) if (preg_match('/max-age=(\d+)/i', $h, $m)) $maxAge = (int)$m[1];
  @file_put_contents($file, json_encode(['expires' => time() + max(60, $maxAge - 60), 'keys' => $keys]), LOCK_EX);
  return $keys;
}

/** Kiểm tra Firebase ID token theo hướng dẫn của Firebase (chữ ký, aud, iss, exp, iat, sub). Trả về claims. */
function verify_firebase_token(string $jwt, array $cfg): array {
  $parts = explode('.', $jwt);
  if (count($parts) !== 3) throw new ApiError(401, 'Token không hợp lệ.');
  [$h64, $p64, $s64] = $parts;
  $header = json_decode(b64url_decode($h64), true);
  $claims = json_decode(b64url_decode($p64), true);
  if (!is_array($header) || !is_array($claims)) throw new ApiError(401, 'Token không hợp lệ.');
  if (($header['alg'] ?? '') !== 'RS256' || empty($header['kid'])) throw new ApiError(401, 'Token không hợp lệ.');
  $certs = google_certs($cfg);
  $pem = $certs[$header['kid']] ?? null;
  if (!$pem) throw new ApiError(401, 'Token đã hết hạn, vui lòng đăng nhập lại.');
  $key = openssl_pkey_get_public($pem);
  if (!$key || openssl_verify("$h64.$p64", b64url_decode($s64), $key, OPENSSL_ALGO_SHA256) !== 1) {
    throw new ApiError(401, 'Token không hợp lệ.');
  }
  $pid = $cfg['firebase_project_id'];
  $now = time();
  if (($claims['aud'] ?? '') !== $pid || ($claims['iss'] ?? '') !== "https://securetoken.google.com/$pid") throw new ApiError(401, 'Token không thuộc ứng dụng MedTran.');
  if (($claims['exp'] ?? 0) < $now - 30) throw new ApiError(401, 'Phiên đăng nhập đã hết hạn, vui lòng tải lại trang.');
  if (($claims['iat'] ?? PHP_INT_MAX) > $now + 300) throw new ApiError(401, 'Token không hợp lệ.');
  $sub = (string)($claims['sub'] ?? '');
  if ($sub === '' || strlen($sub) > 128) throw new ApiError(401, 'Token không hợp lệ.');
  $claims['uid'] = $sub;
  return $claims;
}

function bearer_token(): string {
  $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
  if ($h === '' && function_exists('getallheaders')) {
    foreach (getallheaders() as $k => $v) if (strcasecmp($k, 'Authorization') === 0) $h = $v;
  }
  if (!preg_match('/^Bearer\s+(\S+)$/i', $h, $m)) throw new ApiError(401, 'Chưa đăng nhập.');
  return $m[1];
}

/** Gọi Firestore REST bằng CHÍNH token của người dùng → Firebase áp dụng rules như khi trình duyệt tự đọc. */
/**
 * v11.18: chuyển tiếp mã Firebase App Check của trình duyệt khi đọc Firestore — cần khi đã bật "Thực thi" App Check
 * cho Cloud Firestore (nếu không, Firestore từ chối mọi yêu cầu không có mã App Check, kể cả từ hosting).
 */
function app_check_header(): array {
  $t = (string)($_SERVER['HTTP_X_FIREBASE_APPCHECK'] ?? '');
  return ($t !== '' && strlen($t) <= 4096 && preg_match('/^[A-Za-z0-9_\-\.]+$/', $t)) ? ['X-Firebase-AppCheck: ' . $t] : [];
}

function firestore_get(string $path, string $idToken, array $cfg): array {
  $base = $cfg['firestore_base'] ?? 'https://firestore.googleapis.com/v1';
  $url = sprintf('%s/projects/%s/databases/%s/documents/%s', rtrim($base, '/'), rawurlencode($cfg['firebase_project_id']),
    rawurlencode($cfg['firestore_database']), implode('/', array_map('rawurlencode', explode('/', $path))));
  $ch = curl_init($url);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_HTTPHEADER => array_merge(['Authorization: Bearer ' . $idToken], app_check_header()),
  ]);
  $body = curl_exec($ch);
  $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  if ($code === 429 || ($code >= 500)) throw new ApiError(503, 'Firebase tạm thời không trả lời (có thể đã hết hạn mức trong ngày). Thử lại sau.');
  return ['status' => $code, 'doc' => $code === 200 ? (json_decode((string)$body, true) ?: []) : null];
}

function fs_value($f) {
  if (!is_array($f)) return null;
  foreach (['stringValue', 'booleanValue', 'timestampValue'] as $k) if (array_key_exists($k, $f)) return $f[$k];
  if (array_key_exists('integerValue', $f)) return (int)$f['integerValue'];
  if (array_key_exists('doubleValue', $f)) return (float)$f['doubleValue'];
  if (array_key_exists('mapValue', $f)) {
    $out = [];
    foreach (($f['mapValue']['fields'] ?? []) as $k => $v) $out[$k] = fs_value($v);
    return $out;
  }
  return null;
}

/** Cấp hiệu lực (1–6) — cùng quy tắc với src/types.ts getEffectiveUserLevel */
function effective_level(array $p): int {
  $role = (string)($p['role'] ?? 'user');
  if ($role === 'admin' || $role === 'deputy') return 5;
  $lv = (int)floor((float)($p['level'] ?? 1));
  $lv = max(1, min(4, $lv ?: 1));
  if ($lv <= 1) return 1;
  $exp = $p['levelExpiresAt'] ?? null;
  if ($exp !== null && $exp !== '') {
    if (is_array($exp) && isset($exp['_seconds'])) $t = (int)$exp['_seconds'];
    else $t = strtotime((string)$exp);
    if ($t === false || $t < time()) return 1;
  }
  return $lv;
}

/** Chức năng Lưu trữ bản dịch online (nâng cấp & thu phí riêng cho Level 1–4; Level 5–6 luôn có) */
function has_cloud_storage(array $p, int $level): bool {
  if ($level >= 5) return true;
  if (($p['cloudStorageEnabled'] ?? false) !== true) return false;
  $exp = $p['cloudStorageExpiresAt'] ?? null;
  if ($exp !== null && $exp !== '') {
    if (is_array($exp) && isset($exp['_seconds'])) $t = (int)$exp['_seconds'];
    else $t = strtotime((string)$exp);
    if ($t === false || $t < time()) return false;
  }
  return true;
}

/**
 * v11.20: số trang lưu online dùng thử (chưa mua gói Lưu trữ) — lấy từ cấu hình Quản trị (Firestore appConfig/settings,
 * level1Limits.cloudSavePages) để khớp với giao diện; đệm 5 phút trong cache/; đọc lỗi → giá trị trong config.php.
 */
function trial_cloud_pages(array $cfg, array $me): int {
  $fallback = (int)($cfg['level1_cloud_pages'] ?? 5);
  $file = cache_dir() . '/app-settings.json';
  $c = @json_decode((string)@file_get_contents($file), true);
  if (is_array($c) && isset($c['pages'], $c['at']) && $c['at'] > time() - 300) return (int)$c['pages'];
  $pages = $fallback;
  if (!empty($me['token'])) {
    $r = firestore_get('appConfig/settings', $me['token'], $cfg);
    if ($r['status'] === 200) {
      $l1 = fs_value($r['doc']['fields']['level1Limits'] ?? ['nullValue' => null]);
      $v = is_array($l1) ? ($l1['cloudSavePages'] ?? null) : null;
      if (is_numeric($v) && $v >= 0 && $v <= 100000) $pages = (int)$v;
    }
    if ($r['status'] === 200 || $r['status'] === 404) @file_put_contents($file, json_encode(['pages' => $pages, 'at' => time()]), LOCK_EX);
  }
  return $pages;
}

/** Thông tin người gọi: uid, email, level (1–6), storage (bool). Level & gói lưu trữ lấy từ Firebase, đệm trong MySQL. */
function caller_context(PDO $db, array $cfg): array {
  $token = bearer_token();
  $claims = verify_firebase_token($token, $cfg);
  $uid = $claims['uid'];
  $email = strtolower((string)($claims['email'] ?? ''));
  $verified = ($claims['email_verified'] ?? false) === true;
  $isPrimary = in_array($uid, $cfg['primary_admin_uids'], true)
    || ($verified && in_array($email, array_map('strtolower', $cfg['primary_admin_emails']), true));

  $ttl = (int)($cfg['cache_seconds'] ?? 300);
  $st = $db->prepare('SELECT level, blocked FROM mt_profile_cache WHERE uid = ? AND fetched_at > (NOW() - INTERVAL ? SECOND)');
  $st->execute([$uid, $ttl]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) {
    $level = (int)$row['level'];
    $flags = (int)$row['blocked'];
    $blocked = ($flags & 1) !== 0;
    $storage = ($level >= 5) || (($flags & 2) !== 0);
  } else {
    $r = firestore_get("users/$uid", $token, $cfg);
    if ($r['status'] === 200) {
      $p = [];
      foreach (($r['doc']['fields'] ?? []) as $k => $v) $p[$k] = fs_value($v);
      $level = effective_level($p);
      $blocked = ($p['isBlocked'] ?? false) === true;
      $storage = has_cloud_storage($p, $level);
      $flags = ($blocked ? 1 : 0) | ($storage ? 2 : 0);
      $db->prepare('REPLACE INTO mt_profile_cache (uid, level, blocked, fetched_at) VALUES (?, ?, ?, NOW())')
         ->execute([$uid, $level, $flags]);
    } else {
      // v11.20: không đọc được hồ sơ (404: tài khoản mới chưa có hồ sơ; 403: App Check/rules) → KHÔNG ghi đệm.
      // Dùng giá trị đệm cũ nếu có (dù đã quá hạn), nếu không thì tạm coi Level 1 chỉ cho lần gọi này.
      $st = $db->prepare('SELECT level, blocked FROM mt_profile_cache WHERE uid = ?');
      $st->execute([$uid]);
      $old = $st->fetch(PDO::FETCH_ASSOC);
      $level = $old ? (int)$old['level'] : 1;
      $flags = $old ? (int)$old['blocked'] : 0;
      $blocked = ($flags & 1) !== 0;
      $storage = ($level >= 5) || (($flags & 2) !== 0);
    }
  }
  if ($isPrimary) { $level = 6; $blocked = false; $storage = true; }
  if ($blocked) throw new ApiError(403, 'Tài khoản đã bị khoá.');
  return ['uid' => $uid, 'email' => $email, 'verified' => $verified, 'level' => $level, 'storage' => $storage, 'primary' => $isPrimary, 'token' => $token];
}

/** Quyền đọc tài liệu/bản dịch: chủ tài liệu, Quản trị viên (Level 5), hoặc được chia sẻ (bảng mt_doc_shares; tài liệu cũ: Firebase rules). */
function can_read_doc(PDO $db, array $cfg, array $me, string $owner, string $docId): bool {
  if ($owner === $me['uid'] || $me['level'] >= 5) return true;
  // v11.15: tài liệu lưu trên MySQL → bảng chia sẻ quyết định (chỉ email đã xác minh)
  $st = $db->prepare('SELECT 1 FROM mt_documents WHERE id = ? AND owner_id = ?');
  $st->execute([$docId, $owner]);
  if ($st->fetchColumn() !== false) {
    if (empty($me['verified']) || $me['email'] === '') return false;
    $st = $db->prepare('SELECT 1 FROM mt_doc_shares WHERE doc_id = ? AND owner_id = ? AND email = ?');
    $st->execute([$docId, $owner, $me['email']]);
    return $st->fetchColumn() !== false;
  }
  // Tài liệu cũ còn trên Firestore: Firebase rules quyết định (có bộ đệm)
  $ttl = (int)($cfg['cache_seconds'] ?? 300);
  $st = $db->prepare('SELECT ok FROM mt_access_cache WHERE uid = ? AND owner_id = ? AND doc_id = ? AND fetched_at > (NOW() - INTERVAL ? SECOND)');
  $st->execute([$me['uid'], $owner, $docId, $ttl]);
  $row = $st->fetch(PDO::FETCH_ASSOC);
  if ($row) return (bool)$row['ok'];
  $r = firestore_get("users/$owner/documents/$docId", $me['token'], $cfg);
  $ok = $r['status'] === 200;
  $db->prepare('REPLACE INTO mt_access_cache (uid, owner_id, doc_id, ok, fetched_at) VALUES (?, ?, ?, ?, NOW())')
     ->execute([$me['uid'], $owner, $docId, $ok ? 1 : 0]);
  return $ok;
}

/** Quyền ghi: chỉ chủ tài liệu, hoặc Quản trị viên (Level 5) — như Firestore rules. */
function can_write_doc(array $me, string $owner): bool {
  return $owner === $me['uid'] || $me['level'] >= 5;
}
