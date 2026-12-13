<?php
// v11.20: dung lượng không tính đúp, giao dịch; phiên bản micro giây; tóm tắt 'range'; 413; tìm tài liệu theo tệp Drive; bộ đệm Level khi đọc hồ sơ lỗi
require __DIR__ . '/t_helpers.php';
$db = new PDO(sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', getenv('MT_DB_HOST'), getenv('MT_DB_NAME')), getenv('MT_DB_USER'), getenv('MT_DB_PASS'));
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$u11 = tok('u11', 'u11@x.vn'); $u8 = tok('u8', 'u8@x.vn'); $uf = tok('uf', 'uf@x.vn');
$db->exec('DELETE FROM mt_rate_limits'); // các bộ trước đã dùng gần hết lượt ghi/phút của u8
$bytes = function (string $uid) use ($db) { $st = $db->prepare('SELECT bytes FROM mt_storage WHERE uid = ?'); $st->execute([$uid]); $v = $st->fetchColumn(); return $v === false ? null : (int)$v; };

// ---- Dung lượng: lần lưu đầu không bị cộng hai lần ----
[$c, $r] = call($u11, ['action' => 'savePage', 'ownerId' => 'u11', 'docId' => 'B1', 'page' => 1, 'content' => str_repeat('x', 1000)]);
ok('lưu trang đầu', $c === 200 && $r['saved'] === true, [$c, $r]);
ok('bộ đếm = 1000 byte (không tính đúp)', $bytes('u11') === 1000, $bytes('u11'));
call($u11, ['action' => 'savePage', 'ownerId' => 'u11', 'docId' => 'B1', 'page' => 1, 'content' => str_repeat('y', 400)]);
ok('lưu đè nhỏ hơn → 400', $bytes('u11') === 400, $bytes('u11'));
// Level 2 (không kiểm dung lượng) trước đây cũng bị tính đúp
$db->prepare('DELETE FROM mt_storage WHERE uid = ?')->execute(['u8']);
$db->prepare('DELETE FROM mt_pages WHERE owner_id = ?')->execute(['u8']);
$db->prepare('DELETE FROM mt_summaries WHERE owner_id = ?')->execute(['u8']);
call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'B2', 'page' => 1, 'content' => str_repeat('z', 500)]);
ok('Level 2: bộ đếm = 500', $bytes('u8') === 500, $bytes('u8'));
[$c, $r] = call($u8, ['action' => 'saveSummary', 'ownerId' => 'u8', 'docId' => 'B2', 'content' => str_repeat('t', 300), 'type' => 'range', 'range' => '3-7']);
ok('tóm tắt lưu được', $c === 200 && $r['saved'] === true, [$c, $r]);
ok('tóm tắt cộng đúng 300 → 800', $bytes('u8') === 800, $bytes('u8'));
$l = call($u8, ['action' => 'load', 'ownerId' => 'u8', 'docId' => 'B2'])[1];
ok("tóm tắt giữ loại 'range'", ($l['summaries'][0]['type'] ?? '') === 'range' && ($l['summaries'][0]['range'] ?? '') === '3-7', $l['summaries'] ?? null);

// ---- Phiên bản micro giây (sau nang-cap-v11.20.sql) ----
$db->exec(file_get_contents(__DIR__ . '/../../hosting-api/nang-cap-v11.20.sql'));
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V9', 'page' => 1, 'content' => 'một']);
$v1 = $r['version'];
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V9', 'page' => 1, 'content' => 'hai', 'baseVersion' => $v1]);
$v2 = $r['version'] ?? null;
ok('hai lần lưu trong cùng giây có phiên bản khác nhau', $c === 200 && is_int($v2) && $v2 > $v1, [$v1, $v2, $c]);
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V9', 'page' => 1, 'content' => 'ba (máy cũ)', 'baseVersion' => $v1]);
ok('máy giữ phiên bản cũ trong cùng giây → 409', $c === 409 && ($r['conflict'] ?? false) === true, [$c, $r]);
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'V9', 'page' => 1, 'content' => 'bốn', 'baseVersion' => intdiv($v2, 1000000) + 5]);
ok('phiên bản tính theo giây (máy khách cũ) vẫn hiểu được', $c === 200, [$c, $r]);
$d = call(null, ['action' => 'site.diag'], ["X-Purge-Secret: " . str_repeat('s', 40)])[1];
ok('Kiểm tra hệ thống không còn cảnh báo nâng cấp', !preg_grep('/nang-cap-v11\.20/', $d['configWarnings'] ?? []), $d['configWarnings'] ?? null);

// ---- Yêu cầu quá 12 MB → 413 ----
[$c, $r] = call($u8, ['action' => 'savePage', 'ownerId' => 'u8', 'docId' => 'X', 'page' => 1, 'content' => str_repeat('q', 12_100_000)]);
ok('quá 12 MB → 413', $c === 413, [$c, $r]);

// ---- Tìm tài liệu theo tệp Drive ----
[$c, $r] = call($u8, ['action' => 'docCreate', 'name' => 'drive.pdf', 'driveFileId' => 'DRV_123', 'downloadUrl' => '', 'size' => 10, 'type' => 'application/pdf']);
$did = $r['document']['id'] ?? null;
ok('tạo tài liệu gắn Drive', $c === 200 && $did, [$c, $r]);
[$c, $r] = call($u8, ['action' => 'docFindByDrive', 'driveFileId' => 'DRV_123']);
ok('tìm thấy theo mã Drive', $c === 200 && ($r['document']['id'] ?? null) === $did, [$c, $r]);
[$c, $r] = call($u11, ['action' => 'docFindByDrive', 'driveFileId' => 'DRV_123']);
ok('tài khoản khác không thấy', $c === 200 && $r['document'] === null, [$c, $r]);

// ---- Bộ đệm Level khi đọc hồ sơ lỗi ----
$run = __DIR__ . '/.run'; @unlink("$run/uf_deny");
$db->prepare('DELETE FROM mt_profile_cache WHERE uid = ?')->execute(['uf']);
ok('uf đọc được hồ sơ → Level 2 + gói Lưu trữ (không giới hạn suất)', call($uf, ['action' => 'slots'])[1]['limit'] === null);
$db->exec("UPDATE mt_profile_cache SET fetched_at = NOW() - INTERVAL 1 DAY WHERE uid = 'uf'");
touch("$run/uf_deny");
ok('hồ sơ lỗi 403 → dùng Level + gói Lưu trữ đệm cũ', call($uf, ['action' => 'slots'])[1]['limit'] === null);
$st = $db->query("SELECT fetched_at < NOW() - INTERVAL 1 HOUR FROM mt_profile_cache WHERE uid = 'uf'");
ok('không ghi đè bộ đệm khi lỗi', (int)$st->fetchColumn() === 1);
$db->prepare('DELETE FROM mt_profile_cache WHERE uid = ?')->execute(['uf']);
ok('không có đệm + lỗi → tạm Level 1', call($uf, ['action' => 'slots'])[1]['limit'] === 5);
$st = $db->prepare('SELECT COUNT(*) FROM mt_profile_cache WHERE uid = ?'); $st->execute(['uf']);
ok('và không lưu Level 1 vào bộ đệm', (int)$st->fetchColumn() === 0);
@unlink("$run/uf_deny");
ok('hết lỗi → đọc lại hồ sơ ngay', call($uf, ['action' => 'slots'])[1]['limit'] === null);

echo $fail ? "\nCÓ LỖI: $fail\n" : "\nTẤT CẢ ĐẠT\n";
