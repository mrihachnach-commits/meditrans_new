# MedTran - kiem tra Tram MB o nha: tram co dang chay, co ket noi duoc MedTran khong, 15 dong nhat ky cuoi.
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
Write-Host '=== Kiem tra Tram MB o nha ===' -ForegroundColor Cyan
$t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $t) { Write-Host 'Chua cai tram (khong thay lich tu chay). Chay cai-dat.bat.' -ForegroundColor Red }
else {
  $i = Get-ScheduledTaskInfo -TaskName $TaskName
  $run = if ($t.State -eq 'Running') { 'dang chay' } else { "khong chay ($($t.State))" }
  Write-Host "Lich tu chay: co - tram $run - lan chay gan nhat: $($i.LastRunTime)"
}
$node = $null
try { $node = (Get-Command node.exe -ErrorAction Stop).Source } catch { if (Test-Path "$env:ProgramFiles\nodejs\node.exe") { $node = "$env:ProgramFiles\nodejs\node.exe" } }
if ($node -and (Test-Path "$Dest\tram.mjs")) {
  Write-Host ''
  & $node "$Dest\tram.mjs" --test
} else { Write-Host 'Khong thay Node.js hoac chuong trinh tram.' -ForegroundColor Red }
if (Test-Path "$Dest\nhat-ky.txt") {
  Write-Host ''
  Write-Host '--- 15 dong nhat ky cuoi ---'
  # nhat-ky.txt giu tieng Viet co dau (UTF-8); in ra cua so thi bo dau de khong vo chu tren moi phong chu
  Get-Content "$Dest\nhat-ky.txt" -Tail 15 -Encoding UTF8 | ForEach-Object { ($_.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '') -replace [char]0x0111, 'd' -replace [char]0x0110, 'D' }
}
Write-Host ''
Read-Host 'Nhan Enter de dong' | Out-Null
