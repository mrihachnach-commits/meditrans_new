<?php
// Kiểm thử API bản dịch (đăng nhập, phân quyền, Level 1, chia sẻ, SQL injection, purge)
require __DIR__ . '/t_helpers.php';
$u1=tok('u1'); $u2=tok('u2'); $u3=tok('u3'); $adm=tok('adm'); $ub=tok('ub'); $prim=tok('zz','hoanghiep1296@gmail.com',true); $primUnv=tok('zz2','hoanghiep1296@gmail.com',false);
// xác thực
ok('không token → 401', call(null,['action'=>'slots'])[0]===401);
ok('token sai chữ ký → 401', call(substr($u1,0,-4).'AAAA',['action'=>'slots'])[0]===401);
ok('token sai aud → 401', call(tok('u1','a@b.c',true,'other'),['action'=>'slots'])[0]===401);
ok('token hết hạn → 401', call(tok('u1','a@b.c',true,'gen-lang-client-0499211734','kid1',time()-3600),['action'=>'slots'])[0]===401);
ok('kid lạ → 401', call(tok('u1','a@b.c',true,'gen-lang-client-0499211734','kidX'),['action'=>'slots'])[0]===401);
ok('origin lạ → 403', call($u1,['action'=>'slots'],['Origin: https://evil.com'])[0]===403);
ok('tài khoản bị khoá → 403', call($ub,['action'=>'slots'])[0]===403);
// Level 1: 5 trang
$saved=0; for($p=1;$p<=7;$p++){ [$c,$r]=call($u1,['action'=>'savePage','ownerId'=>'u1','docId'=>'D1','page'=>$p,'content'=>"Trang $p tiếng Việt"]); if($r['saved']??false)$saved++; }
ok('L1 chỉ lưu 5 trang', $saved===5, $saved);
[$c,$r]=call($u1,['action'=>'saveLayout','ownerId'=>'u1','docId'=>'D1','page'=>3,'content'=>json_encode([['s'=>'a','v'=>'b']])]);
ok('L1 lưu layout trang đã có suất', $r['saved']===true, $r);
[$c,$r]=call($u1,['action'=>'saveLayout','ownerId'=>'u1','docId'=>'D1','page'=>9,'content'=>'[]']);
ok('L1 layout trang mới hết suất', $r['saved']===false && $r['reason']==='LEVEL1_LIMIT', $r);
[$c,$r]=call($u1,['action'=>'slots']); ok('slots = 5', count($r['keys'])===5 && $r['limit']===5, $r);
[$c,$r]=call($u1,['action'=>'load','ownerId'=>'u1','docId'=>'D1']); ok('load của chủ', $c===200 && count((array)$r['pages'])===5 && isset($r['layout']['3']), $r);
// ghi vào tài liệu người khác
ok('u1 ghi vào tài liệu u2 → 403', call($u1,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>1,'content'=>'x'])[0]===403);
// L2 không giới hạn
for($p=1;$p<=8;$p++) call($u2,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>$p,'content'=>"L2 trang $p"]);
[$c,$r]=call($u2,['action'=>'load','ownerId'=>'u2','docId'=>'D2']); ok('L2 lưu 8 trang', count((array)$r['pages'])===8, $r);
// L3 hết hạn → L1
$s=0; for($p=1;$p<=6;$p++){ [$c,$r]=call($u3,['action'=>'savePage','ownerId'=>'u3','docId'=>'D3','page'=>$p,'content'=>'x']); if($r['saved']??false)$s++; }
ok('Level 3 hết hạn bị coi là Level 1 (5 trang)', $s===5, $s);
// chia sẻ
[$c,$r]=call($u1,['action'=>'load','ownerId'=>'u2','docId'=>'D2']); ok('u1 đọc tài liệu được chia sẻ', $c===200 && count((array)$r['pages'])===8, [$c,$r]);
[$c,$r]=call($u3,['action'=>'load','ownerId'=>'u2','docId'=>'D2']); ok('u3 không được chia sẻ → 403', $c===403, $c);
// admin
[$c,$r]=call($adm,['action'=>'load','ownerId'=>'u2','docId'=>'D2']); ok('admin đọc mọi tài liệu', $c===200, $c);
ok('admin ghi hộ', call($adm,['action'=>'savePage','ownerId'=>'u1','docId'=>'D1','page'=>50,'content'=>'adm'])[1]['saved']===true);
ok('quản trị chính (email xác minh) ghi hộ', call($prim,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>99,'content'=>'p'])[1]['saved']===true);
ok('email chính CHƯA xác minh không phải admin', call($primUnv,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>98,'content'=>'p'])[0]===403);
// copy (u1 L1 lưu bản sao tài liệu u2: còn 0 suất → 0 trang; u2 copy chính nó cũng thử)
[$c,$r]=call($u1,['action'=>'copyDoc','srcOwner'=>'u2','srcDoc'=>'D2','dstDoc'=>'C1']); ok('L1 hết suất: bản sao 0 trang', $c===200 && $r['copied']===0, $r);
[$c,$r]=call($u3,['action'=>'copyDoc','srcOwner'=>'u2','srcDoc'=>'D2','dstDoc'=>'C3']); ok('không được chia sẻ thì không sao chép', $c===403, $c);
// tóm tắt
[$c,$r]=call($u2,['action'=>'saveSummary','ownerId'=>'u2','docId'=>'D2','content'=>'Tóm tắt','type'=>'chapter','range'=>'1-3']); ok('lưu tóm tắt', $r['saved']===true, $r);
[$c,$r]=call($u2,['action'=>'load','ownerId'=>'u2','docId'=>'D2']); ok('load có tóm tắt', count($r['summaries'])===1 && $r['summaries'][0]['range']==='1-3', $r);
// dữ liệu xấu
ok('SQL injection trong docId bị chặn', call($u2,['action'=>'load','ownerId'=>'u2','docId'=>"D2' OR 1=1 --"])[0]===400);
ok('layout không phải JSON', call($u2,['action'=>'saveLayout','ownerId'=>'u2','docId'=>'D2','page'=>1,'content'=>'abc'])[0]===400);
ok('trang âm', call($u2,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>-1,'content'=>'x'])[0]===400);
ok('nội dung quá lớn', call($u2,['action'=>'savePage','ownerId'=>'u2','docId'=>'D2','page'=>1,'content'=>str_repeat('a',2100000)])[0]===413);
// usage chỉ tăng
call($u1,['action'=>'usageSet','day'=>'2026-12-13','normal'=>10,'layout'=>2,'summary'=>1]);
[$c,$r]=call($u1,['action'=>'usageSet','day'=>'2026-12-13','normal'=>3,'layout'=>5,'summary'=>0]);
ok('usage chỉ tăng', $r==['normal'=>10,'layout'=>5,'summary'=>1], $r);
// xoá tài liệu
[$c,$r]=call($u1,['action'=>'deleteDoc','ownerId'=>'u2','docId'=>'D2']); ok('u1 không xoá được tài liệu u2', $c===403, $c);
[$c,$r]=call($u2,['action'=>'deleteDoc','ownerId'=>'u2','docId'=>'D2']); ok('chủ xoá tài liệu', $c===200 && $r['deleted']>=8, $r);
// purge
ok('purge không có khoá → 403', call(null,['action'=>'purgeAll'])[0]===403);
ok('purge sai khoá → 403', call(null,['action'=>'purgeAll'],['X-Purge-Secret: '.str_repeat('x',40)])[0]===403);
[$c,$r]=call(null,['action'=>'purgeUser','uid'=>'u1'],['X-Purge-Secret: '.str_repeat('s',40)]); ok('purgeUser', $c===200 && $r['deleted']['mt_pages']>=6, $r);
[$c,$r]=call(null,['action'=>'purgeAll'],['X-Purge-Secret: '.str_repeat('s',40)]); ok('purgeAll', $c===200, $r);
$fs = count(file(__DIR__ . '/.run/fs.log')); echo "Số lượt gọi Firestore (có bộ đệm): $fs\n";
echo $fail? "\n$fail LỖI\n" : "\nTẤT CẢ ĐẠT\n";
