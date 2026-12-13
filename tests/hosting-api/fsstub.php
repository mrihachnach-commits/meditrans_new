<?php
// Firestore REST giả: đọc uid từ token (không kiểm chữ ký), trả hồ sơ / quyền đọc tài liệu
$h = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
$p = explode('.', substr($h, 7)); $claims = json_decode(base64_decode(strtr($p[1] ?? '', '-_', '+/')), true) ?: [];
$me = $claims['sub'] ?? '';
file_put_contents(__DIR__ . '/.run/fs.log', $_SERVER['REQUEST_URI']."\n", FILE_APPEND);
if (!empty($_SERVER['HTTP_X_FIREBASE_APPCHECK'])) file_put_contents(__DIR__ . '/.run/appcheck.log', $_SERVER['HTTP_X_FIREBASE_APPCHECK']."\n", FILE_APPEND);
$uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$profiles = ['u1'=>[], 'u2'=>['level'=>['integerValue'=>'2'],'levelExpiresAt'=>['timestampValue'=>'2099-01-01T00:00:00Z'],'cloudStorageEnabled'=>['booleanValue'=>true]],
  'u3'=>['level'=>['integerValue'=>'3'],'levelExpiresAt'=>['timestampValue'=>'2001-01-01T00:00:00Z']],
  'adm'=>['role'=>['stringValue'=>'admin']], 'dep'=>['role'=>['stringValue'=>'deputy']], 'u7'=>[], 'u4'=>['level'=>['integerValue'=>'4'],'levelExpiresAt'=>['timestampValue'=>'2099-01-01T00:00:00Z']], 'u8'=>['level'=>['integerValue'=>'2'],'levelExpiresAt'=>['timestampValue'=>'2099-01-01T00:00:00Z']], 'ub'=>['isBlocked'=>['booleanValue'=>true],'level'=>['integerValue'=>'2']]];
if (preg_match('#/documents/users/([^/]+)$#', $uri, $m)) {
  if ($m[1] !== $me) { http_response_code(403); echo '{}'; exit; }
  // v11.20: tài khoản 'uf' — đọc hồ sơ lỗi 403 khi có tệp .run/uf_deny (giả lập App Check / rules từ chối)
  if ($me === 'uf') {
    if (file_exists(__DIR__ . '/.run/uf_deny')) { http_response_code(403); echo '{}'; exit; }
    echo json_encode(['fields' => ['level' => ['integerValue' => '2'], 'levelExpiresAt' => ['timestampValue' => '2099-01-01T00:00:00Z'], 'cloudStorageEnabled' => ['booleanValue' => true]]]); exit;
  }
  echo json_encode(['fields'=>(object)($profiles[$me] ?? [])]); exit;
}
if (preg_match('#/documents/users/([^/]+)/documents/([^/]+)$#', $uri, $m)) {
  $shared = ['u2/D2' => ['u1']];
  if ($m[1] === $me || in_array($me, $shared[$m[1].'/'.$m[2]] ?? [], true)) { echo '{"fields":{}}'; exit; }
  http_response_code(403); echo '{}'; exit;
}
http_response_code(404); echo '{}';
