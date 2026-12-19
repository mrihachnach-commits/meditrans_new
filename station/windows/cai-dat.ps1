# MedTran - cai Tram MB o nha (v19.3). Chay bang cai-dat.bat (nhap dup).
# Viec lam: chep chuong trinh vao C:\MedTranTram, hoi ma tram, kiem tra ket noi, dat tu chay khi Windows khoi dong.
# Khong doi cai dat nguon dien / ngu cua may, khong mo cong mang.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
$Src = Split-Path -Parent $MyInvocation.MyCommand.Path

function Done($code) { Write-Host ''; Read-Host 'Nhan Enter de dong cua so nay' | Out-Null; exit $code }

# 1. Can quyen quan tri de dat tu chay khi khoi dong
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Windows se hoi "Cho phep ung dung nay thay doi thiet bi?": bam Co (Yes).'
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$($MyInvocation.MyCommand.Path)`"") }
  catch { Write-Host 'Chua duoc cap quyen quan tri nen chua cai. Chay lai cai-dat.bat va bam Co.' -ForegroundColor Red; Done 1 }
  exit 0
}

Write-Host '=== Cai Tram MB o nha cho MedTran ===' -ForegroundColor Cyan
Write-Host ''

# 2. Tim Node.js (can ban 20 tro len)
$node = $null
try { $node = (Get-Command node.exe -ErrorAction Stop).Source } catch {}
if (-not $node) { foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if (Test-Path $p) { $node = $p; break } } }
if (-not $node) {
  Write-Host 'Chua thay Node.js tren may nay.' -ForegroundColor Red
  Write-Host 'Vao https://nodejs.org , tai ban LTS (nut ben trai), cai xong thi chay lai cai-dat.bat.'
  Done 1
}
$ver = (& $node -v).Trim()
$major = [int]($ver.TrimStart('v').Split('.')[0])
if ($major -lt 20) {
  Write-Host "Node.js tren may la $ver, can ban 20 tro len. Cai ban LTS moi o https://nodejs.org roi chay lai." -ForegroundColor Red
  Done 1
}
if ($node -like "$env:USERPROFILE*") {
  Write-Host "Luu y: Node.js dang cai trong thu muc rieng cua nguoi dung ($node)." -ForegroundColor Yellow
  Write-Host 'Tram van chay, nhung nen cai Node.js bang bo cai o nodejs.org (vao Program Files) cho chac.'
}
Write-Host "Node.js: $ver ($node)"

# 3. Dung tram cu (neu dang cai lai / cap nhat) roi chep chuong trinh vao C:\MedTranTram
try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue } catch {}
try {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*MedTranTram*tram.mjs*' } |
    ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
} catch {}
if (-not (Test-Path (Join-Path $Src 'tram.mjs'))) { Write-Host "Khong thay tram.mjs canh tep cai dat ($Src). Giai nen du ca thu muc tram-mb roi chay lai." -ForegroundColor Red; Done 1 }
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
if ((Resolve-Path $Src).Path.TrimEnd('\') -ne $Dest) {
  foreach ($f in @('tram.mjs', 'cai-dat.bat', 'cai-dat.ps1', 'kiem-tra.bat', 'kiem-tra.ps1', 'go-cai-dat.bat', 'go-cai-dat.ps1', 'DOC-TRUOC.txt', 'LICENSE-mbbank.txt', 'LICENSE-mb-capcha-ocr.txt')) {
    $p = Join-Path $Src $f
    if (Test-Path $p) { Copy-Item $p (Join-Path $Dest $f) -Force }
  }
  if (Test-Path (Join-Path $Dest 'node_modules')) { Remove-Item (Join-Path $Dest 'node_modules') -Recurse -Force }
  Copy-Item (Join-Path $Src 'node_modules') (Join-Path $Dest 'node_modules') -Recurse -Force
}
Write-Host "Da chep chuong trinh vao $Dest"

# 4. Ma tram (lay o Quan tri -> Ngan hang tu dong -> MB Bank)
$cfgPath = Join-Path $Dest 'config.json'
$old = $null
if (Test-Path $cfgPath) { try { $old = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch {} }
$server = 'https://www.medtran.top'
if ($old -and $old.server) { $server = [string]$old.server }
Write-Host ''
Write-Host 'Dan MA TRAM (bat dau bang tram_) roi nhan Enter.'
Write-Host 'Cach dan trong cua so nay: bam chuot phai mot lan (hoac Ctrl+V).'
if ($old -and $old.key) { Write-Host 'May nay da co ma tram: nhan Enter luon de giu ma cu.' }
$key = ''
for ($i = 0; $i -lt 5; $i++) {
  $key = ([string](Read-Host 'Ma tram')).Trim()
  if (-not $key -and $old -and $old.key) { $key = [string]$old.key }
  if ($key -match '^tram_[A-Za-z0-9_-]{20,}$') { break }
  Write-Host 'Ma chua dung: phai bat dau bang tram_ va dan du ca dong. Thu lai.' -ForegroundColor Yellow
  $key = ''
}
if (-not $key) { Write-Host 'Chua co ma tram nen dung cai. Chay lai cai-dat.bat khi co ma.' -ForegroundColor Red; Done 1 }
$json = (@{ server = $server; key = $key } | ConvertTo-Json)
[IO.File]::WriteAllText($cfgPath, $json, (New-Object Text.UTF8Encoding $false))
# chi tai khoan quan tri va he thong doc duoc tep chua ma tram
try { & icacls.exe $cfgPath /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F' | Out-Null } catch {}

# 5. Kiem tra ket noi voi MedTran
Write-Host ''
Write-Host 'Dang kiem tra ket noi voi MedTran...'
& $node (Join-Path $Dest 'tram.mjs') --test
$okTest = ($LASTEXITCODE -eq 0)
if (-not $okTest) {
  Write-Host ''
  Write-Host 'Kiem tra chua dat (xem dong CHUA DUOC o tren).' -ForegroundColor Yellow
  $ans = ([string](Read-Host 'Van dat tram tu chay de no tu thu lai? Go c roi Enter de tiep tuc, Enter de dung')).Trim().ToLower()
  if ($ans -ne 'c') { Write-Host 'Da dung. Sua theo huong dan roi chay lai cai-dat.bat.'; Done 1 }
}

# 6. Dat tu chay khi Windows khoi dong (chay ngam bang tai khoan he thong, khong can dang nhap Windows)
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$Dest\tram.mjs`"" -WorkingDirectory $Dest
$triggers = @(New-ScheduledTaskTrigger -AtStartup)
try {
  # them: cu 5 phut xem tram con chay khong (dang chay thi bo qua), phong khi chuong trinh bi tat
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
  # mot so ban Windows khong nhan lich lap 10 nam: chi giu lich "khi khoi dong"
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @(New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings `
    -Description 'MedTran: doc giao dich MB Bank qua mang nha va gui ve MedTran de tu duyet don. Go bang go-cai-dat.bat.' -Force | Out-Null
}
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 3
$state = (Get-ScheduledTask -TaskName $TaskName).State

Write-Host ''
Write-Host '=== XONG ===' -ForegroundColor Green
Write-Host "Tram da chay (trang thai: $state) va se tu chay moi khi bat may, ke ca khi chua dang nhap Windows."
Write-Host 'Mo trang Quan tri -> Ngan hang tu dong -> MB Bank: trong khoang 1 phut se thay "Tram dang chay".'
Write-Host "Nhat ky cua tram: $Dest\nhat-ky.txt   -   Kiem tra lai bat cu luc nao: $Dest\kiem-tra.bat"
Write-Host 'Nho dat may KHONG tu ngu khi cam dien (xem huong dan).' -ForegroundColor Yellow
Done 0
