<?php
require __DIR__ . '/t_helpers.php';
$S = str_repeat('s', 40); $SH = ["X-Purge-Secret: $S"];
$u1 = tok('u1', 'u1@x.vn'); $u2 = tok('u2', 'u2@x.vn'); $u4 = tok('u4', 'u4@x.vn');
function sql($q) { $db = new PDO('mysql:host=' . (getenv('MT_DB_HOST') ?: 'localhost') . ';dbname=' . (getenv('MT_DB_NAME') ?: 'mtapi') . ';charset=utf8mb4', getenv('MT_DB_USER') ?: 'mt', getenv('MT_DB_PASS') ?: 'mtpass'); return $db->exec($q); }
sql('DELETE FROM mt_error_log'); sql('DELETE FROM mt_rate_limits');

// Nhật ký lỗi
[$c, $r] = call($u1, ['action' => 'logError', 'kind' => 'quota', 'code' => 'resource-exhausted', 'message' => 'Quota exceeded', 'path' => 'firestore-write']);
ok('trình duyệt ghi lỗi', $c === 200 && $r['ok'] === true, $r);
call($u1, ['action' => 'logError', 'kind' => 'quota', 'code' => 'resource-exhausted', 'message' => 'Quota exceeded', 'path' => 'firestore-write']);
call($u1, ['action' => 'logError', 'kind' => 'hack<script>', 'message' => str_repeat('x', 2000)]);
ok('chưa đăng nhập không ghi được', call(null, ['action' => 'logError', 'kind' => 'quota'])[0] === 401);
$n = 0; for ($i = 0; $i < 65; $i++) { if ((call($u2, ['action' => 'logError', 'kind' => 'other', 'message' => 'm'])[1]['ok'] ?? false) === true) $n++; }
ok('giới hạn 60 lần/giờ/tài khoản', $n === 60, $n);
ok('máy chủ ghi lỗi (khoá đúng)', call(null, ['action' => 'site.logError', 'kind' => 'http500', 'code' => '500', 'message' => 'Lỗi máy chủ', 'path' => '/api/admin/list-users'], $SH)[0] === 200);
ok('site.logError sai khoá → 403', call(null, ['action' => 'site.logError', 'kind' => 'http500'], ['X-Purge-Secret: ' . str_repeat('x', 40)])[0] === 403);
ok('site.diag không khoá → 403', call(null, ['action' => 'site.diag'])[0] === 403);

// Lỗi 500 của chính API được ghi lại
sql('RENAME TABLE mt_settings TO mt_settings_bak');
[$c, $r] = call($u4, ['action' => 'settingGet', 'id' => 'proxyEngine']);
ok('lỗi database → 500', $c === 500, [$c, $r]);
sql('RENAME TABLE mt_settings_bak TO mt_settings');

// Dữ liệu lệch
foreach (['mt_documents', 'mt_folders', 'mt_doc_shares', 'mt_pages', 'mt_summaries', 'mt_cloud_slots'] as $t) sql("DELETE FROM $t");
$now = "UTC_TIMESTAMP(3)";
sql("INSERT INTO mt_folders VALUES ('F1','u1','Còn',NULL,$now),('F2','u1','Mồ côi','KHONGCO',$now)");
sql("INSERT INTO mt_documents (id,owner_id,folder_id,name,created_at) VALUES ('D1','u1','F1','a',$now),('D2','u1','MATF','b',$now),('D3','ghost',NULL,'c',$now)");
sql("INSERT INTO mt_doc_shares VALUES ('DX','u1','a@b.c',$now),('D1','u1','x@y.z',$now)");
sql("INSERT INTO mt_pages (owner_id,doc_id,kind,page,content) VALUES ('u1','D1','text',1,'ok'),('u1','OLD','text',1,'cũ'),('u1','D1','layout',2,'{hỏng')");
sql("INSERT INTO mt_cloud_slots (uid, slot_key) VALUES ('u9','a/1'),('u9','a/2'),('u9','a/3'),('u9','a/4'),('u9','a/5'),('u9','a/6')");
[$c, $d] = call(null, ['action' => 'site.diag'], $SH);
ok('diag chạy', $c === 200 && $d['missingTables'] === [] && isset($d['rows']['mt_error_log']) && $d['googleCerts']['ok'] === true && $d['cacheWritable'] === true, [$c, $d['missingTables'] ?? null, $d['googleCerts'] ?? null, $d['cacheWritable'] ?? null]);
$i = $d['integrity'];
ok('đếm dữ liệu lệch', $i['docsMissingFolder'] === 1 && $i['foldersMissingParent'] === 1 && $i['sharesWithoutDoc'] === 1 && $i['translationsWithoutDoc'] === 1 && $i['invalidLayout'] === 1 && $i['level1OverLimit'] === 1, $i);
$owners = array_column($d['owners'], 'rows', 'uid');
ok('danh sách chủ dữ liệu', isset($owners['u1'], $owners['ghost'], $owners['u9']), $d['owners']);
$kinds = [];
foreach ($d['recentErrors'] as $e) $kinds[$e['kind']] = ($kinds[$e['kind']] ?? 0) + $e['n'];
ok('nhật ký: hết hạn mức gộp 2 lần, 500 máy chủ, lỗi MySQL của API', ($kinds['quota'] ?? 0) === 2 && isset($kinds['http500'], $kinds['mysql']), $kinds);
$other = array_values(array_filter($d['recentErrors'], fn($e) => $e['kind'] === 'other' && mb_strlen($e['message']) > 400));
ok('loại lạ → other, nội dung cắt 500 ký tự', count($other) === 1 && mb_strlen($other[0]['message']) === 500, count($other));
ok('thống kê 24 giờ', count($d['errors24h']) >= 3, $d['errors24h']);
$w = implode(' | ', $d['configWarnings']);
ok('cảnh báo cấu hình: chưa tách server_secret, cấu hình trong thư mục web; không cảnh báo độ dài/localhost', str_contains($w, 'server_secret') && str_contains($w, 'medtran-config.php') && !str_contains($w, '≥ 40') && !str_contains($w, 'localhost'), $d['configWarnings']);

// Sửa
foreach (['docsMissingFolder', 'foldersMissingParent', 'sharesWithoutDoc', 'translationsWithoutDoc', 'invalidLayout'] as $w) {
  [$c, $r] = call(null, ['action' => 'site.fix', 'what' => $w], $SH);
  ok("sửa $w", $c === 200 && $r['fixed'] >= 1, [$w, $c, $r]);
}
$i = call(null, ['action' => 'site.diag'], $SH)[1]['integrity'];
ok('sau khi sửa: hết lệch', $i['docsMissingFolder'] + $i['foldersMissingParent'] + $i['sharesWithoutDoc'] + $i['translationsWithoutDoc'] + $i['invalidLayout'] === 0, $i);
ok('bản dịch hợp lệ vẫn còn', (call($u1, ['action' => 'load', 'ownerId' => 'u1', 'docId' => 'D1'])[1]['pages']['1']['content'] ?? '') === 'ok');
ok('mục sửa lạ → 400', call(null, ['action' => 'site.fix', 'what' => 'dropAll'], $SH)[0] === 400);
ok('xoá nhật ký', call(null, ['action' => 'site.fix', 'what' => 'clearErrors'], $SH)[1]['fixed'] > 0 && call(null, ['action' => 'site.diag'], $SH)[1]['recentErrors'] === []);
ok('xoá bộ đệm quyền', call(null, ['action' => 'site.fix', 'what' => 'clearCaches'], $SH)[0] === 200);
echo $fail ? "\n$fail LỖI\n" : "\nTẤT CẢ ĐẠT\n";
