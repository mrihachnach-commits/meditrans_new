<?php
// Kiểm thử v11.15: tài liệu, thư mục, chia sẻ, cài đặt
require __DIR__ . '/t_helpers.php';
$u1=tok('u1','u1@x.vn'); $u2=tok('u2','u2@x.vn'); $u1unv=tok('u1','u1@x.vn',false); $adm=tok('adm','adm@x.vn'); $dep=tok('dep','dep@x.vn'); $ub=tok('ub','ub@x.vn'); $u4=tok('u4','u4@x.vn');
$u3=tok('u3','u3@x.vn'); $u3unv=tok('u3','u3@x.vn',false);

// Thư mục
[$c,$r]=call($u1,['action'=>'folderCreate','name'=>'  Tuyến giáp  ','parentId'=>null]); $fA=$r['folder']['id']??null;
ok('tạo thư mục (cắt khoảng trắng, tiếng Việt)', $c===200 && $r['folder']['name']==='Tuyến giáp' && strlen($fA)===20, $r);
[$c,$r]=call($u1,['action'=>'folderCreate','name'=>'Con','parentId'=>$fA]); $fB=$r['folder']['id'];
ok('tạo thư mục con', $c===200 && $r['folder']['parentId']===$fA, $r);
ok('tên rỗng → 400', call($u1,['action'=>'folderCreate','name'=>'   '])[0]===400);
ok('cha không tồn tại → 400', call($u1,['action'=>'folderCreate','name'=>'x','parentId'=>'khongco'])[0]===400);
ok('cha là thư mục người khác → 400', call($u2,['action'=>'folderCreate','name'=>'x','parentId'=>$fA])[0]===400);
ok('chuyển thư mục vào con của nó → 400', call($u1,['action'=>'folderUpdate','id'=>$fA,'parentId'=>$fB])[0]===400);
ok('chuyển vào chính nó → 400', call($u1,['action'=>'folderUpdate','id'=>$fA,'parentId'=>$fA])[0]===400);
ok('người khác đổi tên thư mục → 404', call($u2,['action'=>'folderUpdate','id'=>$fA,'name'=>'hack'])[0]===404);
ok('u2 giả ownerId → 403', call($u2,['action'=>'folderUpdate','ownerId'=>'u1','id'=>$fA,'name'=>'hack'])[0]===403);
ok('Level 4 (Doanh nghiệp) giả ownerId → 403', call($u4,['action'=>'docsList','ownerId'=>'u1','folderId'=>null])[0]===403);
ok('Quản trị (Level 5, vai trò deputy) xem được tài liệu người khác', call($dep,['action'=>'docsList','ownerId'=>'u1','folderId'=>null])[0]===200);

// Tài liệu
[$c,$r]=call($u1,['action'=>'docCreate','name'=>'Hướng dẫn ATA 2025.pdf','folderId'=>$fA,'driveFileId'=>'1AbC_d-9','downloadUrl'=>'https://drive.google.com/file/d/1AbC/view','size'=>123456,'type'=>'application/pdf']);
$d1=$r['document']['id']??null;
ok('tạo tài liệu', $c===200 && $r['document']['ownerId']==='u1' && $r['document']['folderId']===$fA && $r['document']['size']===123456 && $r['document']['driveFileId']==='1AbC_d-9' && preg_match('/Z$/',$r['document']['createdAt']), $r);
ok('downloadUrl lạ → 400', call($u1,['action'=>'docCreate','name'=>'x','downloadUrl'=>'https://evil.com/a.pdf'])[0]===400);
ok('downloadUrl javascript: → 400', call($u1,['action'=>'docCreate','name'=>'x','downloadUrl'=>'javascript:alert(1)'])[0]===400);
ok('folderId người khác → 400', call($u2,['action'=>'docCreate','name'=>'x','folderId'=>$fA,'downloadUrl'=>''])[0]===400);
[$c,$r]=call($u1,['action'=>'docCreate','name'=>'Gốc.pdf','folderId'=>null,'downloadUrl'=>'']); $d2=$r['document']['id'];
[$c,$r]=call($u1,['action'=>'docsList','folderId'=>null]);
ok('danh sách gốc: 1 thư mục + 1 tài liệu', $c===200 && count($r['folders'])===1 && count($r['documents'])===1 && $r['documents'][0]['id']===$d2, $r);
[$c,$r]=call($u1,['action'=>'docsList','folderId'=>$fA]);
ok('danh sách trong thư mục', count($r['folders'])===1 && count($r['documents'])===1 && $r['documents'][0]['id']===$d1, $r);
[$c,$r]=call($u2,['action'=>'docsList','folderId'=>null]);
ok('u2 không thấy của u1', $c===200 && count($r['folders'])===0 && count($r['documents'])===0, $r);
[$c,$r]=call($u1,['action'=>'docUpdate','id'=>$d1,'name'=>'Đổi tên.pdf','folderId'=>null]);
ok('đổi tên + chuyển ra gốc', $c===200 && $r['document']['name']==='Đổi tên.pdf' && $r['document']['folderId']===null, $r);
ok('u2 sửa tài liệu u1 → 404', call($u2,['action'=>'docUpdate','id'=>$d1,'name'=>'x'])[0]===404);
[$c,$r]=call($u1,['action'=>'foldersAll']); ok('foldersAll theo tên', count($r['folders'])===2 && $r['folders'][0]['name']==='Con', $r);

// Bản dịch gắn với tài liệu MySQL
call($u1,['action'=>'savePage','ownerId'=>'u1','docId'=>$d1,'page'=>1,'content'=>'Trang 1']);

// Chia sẻ
[$c,$r]=call($u1,['action'=>'docShare','id'=>$d1,'email'=>' U3@X.VN ']);
ok('chia sẻ (chữ thường hoá)', $c===200 && $r['status']==='added' && $r['document']['sharedWith']===['u3@x.vn'] && $r['document']['driveFileId']==='1AbC_d-9', $r);
ok('chia sẻ lại → exists', call($u1,['action'=>'docShare','id'=>$d1,'email'=>'u3@x.vn'])[1]['status']==='exists');
ok('chia sẻ cho chính mình → 400', call($u1,['action'=>'docShare','id'=>$d1,'email'=>'u1@x.vn'])[0]===400);
ok('email sai → 400', call($u1,['action'=>'docShare','id'=>$d1,'email'=>'abc'])[0]===400);
ok('người khác chia sẻ hộ → 404', call($u2,['action'=>'docShare','id'=>$d1,'email'=>'u2@x.vn'])[0]===404);
[$c,$r]=call($u3,['action'=>'sharedList']);
ok('u3 thấy tài liệu được chia sẻ, không thấy danh sách email', $c===200 && count($r['documents'])===1 && $r['documents'][0]['ownerId']==='u1' && $r['documents'][0]['sharedWith']===[], $r);
ok('u3 email chưa xác minh → 403', call($u3unv,['action'=>'sharedList'])[0]===403);
[$c,$r]=call($u3,['action'=>'load','ownerId'=>'u1','docId'=>$d1]);
ok('u3 đọc được bản dịch tài liệu chia sẻ', $c===200 && ($r['pages']['1']['content']??'')==='Trang 1', $r);
ok('u3 chưa xác minh không đọc được', call($u3unv,['action'=>'load','ownerId'=>'u1','docId'=>$d1])[0]===403);
ok('u2 (không được chia sẻ) không đọc được', call($u2,['action'=>'load','ownerId'=>'u1','docId'=>$d1])[0]===403);
ok('u3 không ghi được', call($u3,['action'=>'savePage','ownerId'=>'u1','docId'=>$d1,'page'=>2,'content'=>'x'])[0]===403);
ok('u3 docGet được', call($u3,['action'=>'docGet','ownerId'=>'u1','docId'=>$d1])[0]===200);
ok('u2 docGet → 403', call($u2,['action'=>'docGet','ownerId'=>'u1','docId'=>$d1])[0]===403);
$n=0; for($i=0;$i<55;$i++){ $s=call($u1,['action'=>'docShare','id'=>$d2,'email'=>"p$i@x.vn"])[1]['status']??''; if($s==='limit')$n++; }
ok('tối đa 50 email', $n===5, $n);
call($u1,['action'=>'docUnshare','id'=>$d1,'email'=>'u3@x.vn']);
ok('thu hồi chia sẻ → u3 mất quyền', call($u3,['action'=>'load','ownerId'=>'u1','docId'=>$d1])[0]===403 && count(call($u3,['action'=>'sharedList'])[1]['documents'])===0);

// Quản trị
ok('Level 5 xem danh sách của u1', count(call($adm,['action'=>'docsList','ownerId'=>'u1','folderId'=>null])[1]['documents']??[])===2);
ok('Level 5 đổi tên tài liệu u1', call($adm,['action'=>'docUpdate','ownerId'=>'u1','id'=>$d2,'name'=>'Admin sửa.pdf'])[1]['document']['name']==='Admin sửa.pdf');
ok('Level 5 đọc bản dịch u1', call($adm,['action'=>'load','ownerId'=>'u1','docId'=>$d1])[0]===200);
ok('tài khoản khoá → 403', call($ub,['action'=>'docsList','folderId'=>null])[0]===403);

// Xoá thư mục: nội dung chuyển lên cha
call($u1,['action'=>'docUpdate','id'=>$d1,'folderId'=>$fB]);
call($u1,['action'=>'folderDelete','id'=>$fB]);
[$c,$r]=call($u1,['action'=>'docsList','folderId'=>$fA]);
ok('xoá thư mục: tài liệu chuyển lên thư mục cha', count($r['documents'])===1 && $r['documents'][0]['id']===$d1 && count($r['folders'])===0, $r);
// Xoá tài liệu: hồ sơ + bản dịch + chia sẻ
call($u1,['action'=>'docShare','id'=>$d1,'email'=>'u3@x.vn']);
[$c,$r]=call($u1,['action'=>'deleteDoc','ownerId'=>'u1','docId'=>$d1]);
ok('xoá tài liệu', $c===200 && $r['deleted']===1, $r);
ok('sau xoá: không còn trong danh sách, chia sẻ, bản dịch', count(call($u1,['action'=>'docsList','folderId'=>$fA])[1]['documents'])===0
  && count(call($u3,['action'=>'sharedList'])[1]['documents'])===0 && call($u1,['action'=>'docGet','ownerId'=>'u1','docId'=>$d1])[0]===404);

// Cài đặt
$cfgOk=['provider'=>'shopaikey','baseUrl'=>'https://api.shopaikey.com/v1','modelNormal'=>'gpt-4o-mini','modelDeep'=>'','modelLayout'=>'','modelOcr'=>'','modelReview'=>'','maxConcurrent'=>8];
ok('Level 1 không lưu cấu hình → 403', call($u1,['action'=>'settingSet','id'=>'proxyEngine','data'=>$cfgOk])[0]===403);
ok('Level 3 hết hạn = Level 1 → 403', call($u3,['action'=>'settingGet','id'=>'proxyEngine'])[0]===403);
ok('Level 2 → 403 (từ v11.19 máy dịch riêng dành cho Level 4)', call($u2,['action'=>'settingSet','id'=>'proxyEngine','data'=>$cfgOk])[0]===403);
ok('Level 4 chưa có cấu hình → null', call($u4,['action'=>'settingGet','id'=>'proxyEngine'])[1]===['data'=>null]);
[$c,$r]=call($u4,['action'=>'settingSet','id'=>'proxyEngine','data'=>$cfgOk]);
ok('Level 4 lưu cấu hình', $c===200 && $r['data']['maxConcurrent']===8 && isset($r['data']['updatedAt']), $r);
ok('đọc lại cấu hình', call($u4,['action'=>'settingGet','id'=>'proxyEngine'])[1]['data']['modelNormal']==='gpt-4o-mini');
ok('baseUrl lạ → 400', call($u4,['action'=>'settingSet','id'=>'proxyEngine','data'=>['baseUrl'=>'ftp://x']+$cfgOk])[0]===400);
ok('maxConcurrent 500 → 400', call($u4,['action'=>'settingSet','id'=>'proxyEngine','data'=>['maxConcurrent'=>500]+$cfgOk])[0]===400);
ok('setting lạ → 400', call($u4,['action'=>'settingGet','id'=>'other'])[0]===400);
ok('Quản trị (L5) lưu được', call($dep,['action'=>'settingSet','id'=>'proxyEngine','data'=>$cfgOk])[0]===200);

// Tiêm SQL / mã lạ
ok("id tiêm SQL → 400", call($u1,['action'=>'docUpdate','id'=>"x' OR '1'='1",'name'=>'a'])[0]===400);
ok("folderId mảng → 400", call($u1,['action'=>'docsList','folderId'=>['a']])[0]===400);

// Xoá tài khoản / đặt lại
$S=str_repeat('s',40);
call(null,['action'=>'purgeUser','uid'=>'u1'],["X-Purge-Secret: $S"]);
[$c,$r]=call($u1,['action'=>'docsList','folderId'=>null]);
ok('purgeUser xoá tài liệu + thư mục', count($r['documents'])===0 && count($r['folders'])===0 && count(call($u1,['action'=>'foldersAll'])[1]['folders'])===0, $r);
call(null,['action'=>'purgeAll'],["X-Purge-Secret: $S"]);
ok('purgeAll xoá cài đặt', call($u4,['action'=>'settingGet','id'=>'proxyEngine'])[1]['data']===null);
echo $fail ? "\n$fail LỖI\n" : "\nTẤT CẢ ĐẠT\n";
