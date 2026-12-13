<?php
// v11.18: hạn mức AI hệ thống trên MySQL, dung lượng lưu, giới hạn ghi/phút, xung đột phiên bản trang, bộ đệm quyền, App Check
require __DIR__ . '/t_helpers.php';
$S = str_repeat('s', 40); $SH = ["X-Purge-Secret: $S"];
$u7 = tok('u7', 'u7@x.vn'); $u8 = tok('u8', 'u8@x.vn'); $dep = tok('dep', 'dep@x.vn'); $u1 = tok('u1', 'u1@x.vn');
$A = fn($b) => call(null, ['action' => 'site.aiAcquire'] + $b, $GLOBALS['SH']);
$Rl = fn($b) => call(null, ['action' => 'site.aiRelease'] + $b, $GLOBALS['SH']);

// ---- Hạn mức AI ----
ok('aiAcquire cần khoá máy chủ', call(null, ['action' => 'site.aiAcquire', 'uid' => 'q1', 'est' => 10])[0] === 403);
ok('cấp lượt đầu', $A(['uid' => 'q1', 'est' => 1000, 'maxConcurrent' => 2, 'ratePerMin' => 100, 'dailyLimit' => 5000, 'monthlyLimit' => 0])[1] === ['ok' => true]);
ok('cấp lượt 2', ($A(['uid' => 'q1', 'est' => 1000, 'maxConcurrent' => 2, 'ratePerMin' => 100, 'dailyLimit' => 5000])[1]['ok'] ?? false) === true);
ok('lượt 3 → quá số đồng thời', ($A(['uid' => 'q1', 'est' => 1000, 'maxConcurrent' => 2, 'ratePerMin' => 100, 'dailyLimit' => 5000])[1]['deny'] ?? '') === 'concurrency');
$Rl(['uid' => 'q1', 'reserved' => 1000, 'used' => 400, 'input' => 300, 'output' => 100]);
$r = $A(['uid' => 'q1', 'est' => 1000, 'maxConcurrent' => 2, 'ratePerMin' => 100, 'dailyLimit' => 5000])[1];
ok('trả slot → cấp lại; token thật thay đặt chỗ', ($r['ok'] ?? false) === true, $r);
$u = call(null, ['action' => 'site.aiUsage', 'uid' => 'q1'], $SH)[1]['rows'][0];
ok('đếm token: 1000+400+1000 = 2400, 3 yêu cầu, 2 đang chạy', (int)$u['day_tokens'] === 2400 && (int)$u['day_requests'] === 3 && (int)$u['inflight'] === 2, $u);
$Rl(['uid' => 'q1', 'reserved' => 1000, 'used' => 1000, 'input' => 1000, 'output' => 0]);
$Rl(['uid' => 'q1', 'reserved' => 1000, 'used' => 1000, 'input' => 1000, 'output' => 0]);
$r = $A(['uid' => 'q1', 'est' => 3000, 'maxConcurrent' => 5, 'ratePerMin' => 100, 'dailyLimit' => 5000])[1];
ok('vượt token/ngày → daily (kèm đã dùng/giới hạn)', ($r['deny'] ?? '') === 'daily' && $r['used'] === 2400 && $r['limit'] === 5000 && $r['retryAfter'] > 0, $r);
ok('dailyLimit 0 = không giới hạn ngày', ($A(['uid' => 'q1', 'est' => 3000, 'maxConcurrent' => 5, 'ratePerMin' => 100, 'dailyLimit' => 0])[1]['ok'] ?? false) === true);
$r = $A(['uid' => 'q2', 'est' => 600, 'maxConcurrent' => 5, 'ratePerMin' => 100, 'monthlyLimit' => 1000])[1];
$r2 = $A(['uid' => 'q2', 'est' => 600, 'maxConcurrent' => 5, 'ratePerMin' => 100, 'monthlyLimit' => 1000])[1];
ok('vượt token/tháng → monthly', ($r['ok'] ?? false) && ($r2['deny'] ?? '') === 'monthly', [$r, $r2]);
$n = 0; for ($i = 0; $i < 4; $i++) { $x = $A(['uid' => 'q3', 'est' => 1, 'maxConcurrent' => 100, 'ratePerMin' => 3])[1]; if (($x['deny'] ?? '') === 'rate') $n++; }
ok('vượt tần suất/phút → rate', $n === 1, $n);
// song song: 8 yêu cầu cùng lúc, tối đa 3 đồng thời
$mh = curl_multi_init(); $hs = [];
for ($i = 0; $i < 8; $i++) {
  $ch = curl_init('http://127.0.0.1:8090/index.php');
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode(['action' => 'site.aiAcquire', 'uid' => 'q4', 'est' => 1, 'maxConcurrent' => 3, 'ratePerMin' => 100]), CURLOPT_HTTPHEADER => array_merge(['Content-Type: application/json'], $SH)]);
  curl_multi_add_handle($mh, $ch); $hs[] = $ch;
}
do { curl_multi_exec($mh, $run); curl_multi_select($mh); } while ($run);
$granted = 0; foreach ($hs as $ch) { if ((json_decode(curl_multi_getcontent($ch), true)['ok'] ?? false) === true) $granted++; }
ok('8 yêu cầu song song, giới hạn 3 → cấp đúng 3 (khoá giao dịch)', $granted === 3, $granted);
call(null, ['action' => 'purgeUser', 'uid' => 'q1'], $SH);
ok('purgeUser xoá bộ đếm AI', call(null, ['action' => 'site.aiUsage', 'uid' => 'q1'], $SH)[1]['rows'] === []);

// ---- Dung lượng (u7: Level 1, giới hạn thử 1 MB) ----
$big = str_repeat('a', 600000);
[$c, $r] = call($u7, ['action' => 'savePage', 'ownerId' => 'u7', 'docId' => 'S1', 'page' => 1, 'content' => $big]);
ok('lưu 0,6 MB', $c === 200 && $r['saved'] === true, [$c, $r]);
[$c, $r] = call($u7, ['action' => 'savePage', 'ownerId' => 'u7', 'docId' => 'S1', 'page' => 2, 'content' => $big]);
ok('vượt 1 MB → 413 báo dung lượng', $c === 413 && str_contains($r['error'], 'dung lượng'), [$c, $r]);
[$c, $r] = call($u7, ['action' => 'savePage', 'ownerId' => 'u7', 'docId' => 'S1', 'page' => 1, 'content' => str_repeat('b', 900000)]);
ok('lưu đè trang cũ chỉ tính phần chênh (0,9 MB < 1 MB)', $c === 200, [$c, $r]);
call($u7, ['action' => 'deleteDoc', 'ownerId' => 'u7', 'docId' => 'S1']);
[$c, $r] = call($u7, ['action' => 'savePage', 'ownerId' => 'u7', 'docId' => 'S2', 'page' => 1, 'content' => $big]);
ok('xoá tài liệu → lấy lại dung lượng', $c === 200 && $r['saved'] === true, [$c, $r]);

// ---- Xung đột phiên bản (u8: Level 2) ----
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V1', 'page' => 1, 'content' => 'bản 1']);
$v1 = $r['version'] ?? null;
ok('lưu trả phiên bản', $c === 200 && is_int($v1), $r);
$l = call($u8, ['action' => 'load', 'ownerId' => 'u8', 'docId' => 'V1'])[1];
ok('tải trả phiên bản từng trang', ($l['versions']['text/1'] ?? null) === $v1, $l['versions'] ?? null);
sleep(1);
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V1', 'page' => 1, 'content' => 'bản 2 (máy A)', 'baseVersion' => $v1]);
ok('máy A lưu với phiên bản đúng', $c === 200 && $r['version'] > $v1, $r);
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V1', 'page' => 1, 'content' => 'bản 2 (máy B, cũ)', 'baseVersion' => $v1]);
ok('máy B lưu bằng phiên bản cũ → 409, không ghi đè', $c === 409 && ($r['conflict'] ?? false) === true, [$c, $r]);
ok('nội dung vẫn là của máy A', call($u8, ['action' => 'load', 'ownerId' => 'u8', 'docId' => 'V1'])[1]['pages']['1']['content'] === 'bản 2 (máy A)');
ok('lưu không kèm phiên bản (bản cũ) vẫn được', call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V1', 'page' => 1, 'content' => 'x'])[0] === 200);

// ---- Giới hạn ghi/phút (thử 200) ----
$codes = [];
for ($i = 0; $i < 205; $i++) $codes[] = call($u8, ['action' => 'folderCreate', 'name' => "f$i", 'parentId' => null])[0];
ok('quá 200 lần ghi/phút → 429', in_array(429, $codes, true) && count(array_filter($codes, fn($x) => $x === 200)) <= 200, array_count_values($codes));

// ---- Bộ đệm quyền ----
ok('Level 1 không xoá được bộ đệm người khác', call($u1, ['action' => 'clearUserCache', 'uid' => 'u8'])[0] === 403);
ok('Level 4 xoá được', call($dep, ['action' => 'clearUserCache', 'uid' => 'u8'])[0] === 200);

// ---- App Check: chuyển tiếp mã sang Firestore ----
call($u8, ['action' => 'load', 'ownerId' => 'u8', 'docId' => 'V1'], ['X-Firebase-AppCheck: abc.DEF-123_x']);
$log = @file_get_contents(__DIR__ . '/.run/appcheck.log') ?: '';
ok('chuyển tiếp mã App Check khi đọc hồ sơ', str_contains($log, 'abc.DEF-123_x'), $log);
call($u7, ['action' => 'load', 'ownerId' => 'u7', 'docId' => 'S2'], ['X-Firebase-AppCheck: bad token<script>']);
ok('mã App Check lạ không được chuyển tiếp', !str_contains((string)@file_get_contents(__DIR__ . '/.run/appcheck.log'), 'script'));
echo $fail ? "\n$fail LỖI\n" : "\nTẤT CẢ ĐẠT\n";
