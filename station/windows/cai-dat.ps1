# MedTran - cài Trạm MB ở nhà (v19.2). Chạy bằng cai-dat.bat (nhấp đúp).
# Việc làm: chép chương trình vào C:\MedTranTram, hỏi mã trạm, kiểm tra kết nối, đặt tự chạy khi Windows khởi động.
# Không đổi cài đặt nguồn điện / ngủ của máy, không mở cổng mạng.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
$Src = Split-Path -Parent $MyInvocation.MyCommand.Path

function Done($code) { Write-Host ''; Read-Host 'Nhấn Enter để đóng cửa sổ này' | Out-Null; exit $code }

# 1. Cần quyền quản trị để đặt tự chạy khi khởi động
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Windows sẽ hỏi "Cho phép ứng dụng này thay đổi thiết bị?": bấm Có (Yes).'
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$($MyInvocation.MyCommand.Path)`"") }
  catch { Write-Host 'Chưa được cấp quyền quản trị nên chưa cài. Chạy lại cai-dat.bat và bấm Có.' -ForegroundColor Red; Done 1 }
  exit 0
}

Write-Host '=== Cài Trạm MB ở nhà cho MedTran ===' -ForegroundColor Cyan
Write-Host ''

# 2. Tìm Node.js (cần bản 20 trở lên)
$node = $null
try { $node = (Get-Command node.exe -ErrorAction Stop).Source } catch {}
if (-not $node) { foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if (Test-Path $p) { $node = $p; break } } }
if (-not $node) {
  Write-Host 'Chưa thấy Node.js trên máy này.' -ForegroundColor Red
  Write-Host 'Vào https://nodejs.org , tải bản LTS (nút bên trái), cài xong thì chạy lại cai-dat.bat.'
  Done 1
}
$ver = (& $node -v).Trim()
$major = [int]($ver.TrimStart('v').Split('.')[0])
if ($major -lt 20) {
  Write-Host "Node.js trên máy là $ver, cần bản 20 trở lên. Cài bản LTS mới ở https://nodejs.org rồi chạy lại." -ForegroundColor Red
  Done 1
}
if ($node -like "$env:USERPROFILE*") {
  Write-Host "Lưu ý: Node.js đang cài trong thư mục riêng của người dùng ($node)." -ForegroundColor Yellow
  Write-Host 'Trạm vẫn chạy, nhưng nên cài Node.js bằng bộ cài ở nodejs.org (vào Program Files) cho chắc.'
}
Write-Host "Node.js: $ver ($node)"

# 3. Dừng trạm cũ (nếu đang cài lại / cập nhật) rồi chép chương trình vào C:\MedTranTram
try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
try {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*MedTranTram*tram.mjs*' } |
    ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
} catch {}
if (-not (Test-Path (Join-Path $Src 'tram.mjs'))) { Write-Host "Không thấy tram.mjs cạnh tệp cài đặt ($Src). Giải nén đủ cả thư mục tram-mb rồi chạy lại." -ForegroundColor Red; Done 1 }
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
if ((Resolve-Path $Src).Path.TrimEnd('\') -ne $Dest) {
  foreach ($f in @('tram.mjs', 'cai-dat.bat', 'cai-dat.ps1', 'kiem-tra.bat', 'kiem-tra.ps1', 'go-cai-dat.bat', 'go-cai-dat.ps1', 'DOC-TRUOC.txt', 'LICENSE-mbbank.txt', 'LICENSE-mb-capcha-ocr.txt')) {
    $p = Join-Path $Src $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $Dest $f) -Force }
  }
  if (Test-Path (Join-Path $Dest 'node_modules')) { Remove-Item (Join-Path $Dest 'node_modules') -Recurse -Force }
  Copy-Item (Join-Path $Src 'node_modules') (Join-Path $Dest 'node_modules') -Recurse -Force
}
Write-Host "Đã chép chương trình vào $Dest"

# 4. Mã trạm (lấy ở Quản trị -> Ngân hàng tự động -> MB Bank)
$cfgPath = Join-Path $Dest 'config.json'
$old = $null
if (Test-Path $cfgPath) { try { $old = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch {} }
$server = 'https://www.medtran.top'
if ($old -and $old.server) { $server = [string]$old.server }
Write-Host ''
Write-Host 'Dán MÃ TRẠM (bắt đầu bằng tram_) rồi nhấn Enter.'
Write-Host 'Cách dán trong cửa sổ này: bấm chuột phải một lần (hoặc Ctrl+V).'
if ($old -and $old.key) { Write-Host 'Máy này đã có mã trạm: nhấn Enter luôn để giữ mã cũ.' }
$key = ''
for ($i = 0; $i -lt 5; $i++) {
  $key = ([string](Read-Host 'Mã trạm')).Trim()
  if (-not $key -and $old -and $old.key) { $key = [string]$old.key }
  if ($key -match '^tram_[A-Za-z0-9_-]{20,}$') { break }
  Write-Host 'Mã chưa đúng: phải bắt đầu bằng tram_ và dán đủ cả dòng. Thử lại.' -ForegroundColor Yellow
  $key = ''
}
if (-not $key) { Write-Host 'Chưa có mã trạm nên dừng cài. Chạy lại cai-dat.bat khi có mã.' -ForegroundColor Red; Done 1 }
$json = (@{ server = $server; key = $key } | ConvertTo-Json)
[IO.File]::WriteAllText($cfgPath, $json, (New-Object Text.UTF8Encoding $false))
# chỉ tài khoản quản trị và hệ thống đọc được tệp chứa mã trạm
try { & icacls.exe $cfgPath /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null } catch {}

# 5. Kiểm tra kết nối với MedTran
Write-Host ''
Write-Host 'Đang kiểm tra kết nối với MedTran...'
& $node (Join-Path $Dest 'tram.mjs') --test
$okTest = ($LASTEXITCODE -eq 0)
if (-not $okTest) {
  Write-Host ''
  Write-Host 'Kiểm tra chưa đạt (xem dòng CHƯA ĐƯỢC ở trên).' -ForegroundColor Yellow
  $ans = ([string](Read-Host 'Vẫn đặt trạm tự chạy để nó tự thử lại? Gõ c rồi Enter để tiếp tục, Enter để dừng')).Trim().ToLower()
  if ($ans -ne 'c') { Write-Host 'Đã dừng. Sửa theo hướng dẫn rồi chạy lại cai-dat.bat.'; Done 1 }
}

# 6. Đặt tự chạy khi Windows khởi động (chạy ngầm bằng tài khoản hệ thống, không cần đăng nhập Windows)
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$Dest\tram.mjs`"" -WorkingDirectory $Dest
$triggers = @(New-ScheduledTaskTrigger -AtStartup)
try {
  # thêm: cứ 5 phút xem trạm còn chạy không (đang chạy thì bỏ qua), phòng khi chương trình bị tắt
  $rep = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
  $triggers += $rep
} catch {}
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal -Settings $settings `
    -Description 'MedTran: doc giao dich MB Bank qua mang nha va gui ve MedTran de tu duyet don. Go bang go-cai-dat.bat.' -Force | Out-Null
} catch {
  # một số bản Windows không nhận lịch lặp 10 năm: chỉ giữ lịch "khi khởi động"
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @(New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings `
    -Description 'MedTran: doc giao dich MB Bank qua mang nha va gui ve MedTran de tu duyet don. Go bang go-cai-dat.bat.' -Force | Out-Null
}
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 3
$state = (Get-ScheduledTask -TaskName $TaskName).State

Write-Host ''
Write-Host '=== XONG ===' -ForegroundColor Green
Write-Host "Trạm đã chạy (trạng thái: $state) và sẽ tự chạy mỗi khi bật máy, kể cả khi chưa đăng nhập Windows."
Write-Host 'Mở trang Quản trị -> Ngân hàng tự động -> MB Bank: trong khoảng 1 phút sẽ thấy "Trạm đang chạy".'
Write-Host "Nhật ký của trạm: $Dest\nhat-ky.txt   ·   Kiểm tra lại bất cứ lúc nào: $Dest\kiem-tra.bat"
Write-Host 'Nhớ đặt máy KHÔNG tự ngủ khi cắm điện (xem hướng dẫn).' -ForegroundColor Yellow
Done 0
