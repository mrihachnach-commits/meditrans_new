# MedTran - kiểm tra Trạm MB ở nhà: trạm có đang chạy, có kết nối được MedTran không, 15 dòng nhật ký cuối.
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
Write-Host '=== Kiểm tra Trạm MB ở nhà ===' -ForegroundColor Cyan
$t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $t) { Write-Host 'Chưa cài trạm (không thấy lịch tự chạy). Chạy cai-dat.bat.' -ForegroundColor Red }
else {
  $i = Get-ScheduledTaskInfo -TaskName $TaskName
  $run = if ($t.State -eq 'Running') { 'đang chạy' } else { "không chạy ($($t.State))" }
  Write-Host "Lịch tự chạy: có · trạm $run · lần chạy gần nhất: $($i.LastRunTime)"
}
$node = $null
try { $node = (Get-Command node.exe -ErrorAction Stop).Source } catch { if (Test-Path "$env:ProgramFiles\nodejs\node.exe") { $node = "$env:ProgramFiles\nodejs\node.exe" } }
if ($node -and (Test-Path "$Dest\tram.mjs")) {
  Write-Host ''
  & $node "$Dest\tram.mjs" --test
} else { Write-Host 'Không thấy Node.js hoặc chương trình trạm.' -ForegroundColor Red }
if (Test-Path "$Dest\nhat-ky.txt") {
  Write-Host ''
  Write-Host '--- 15 dòng nhật ký cuối ---'
  Get-Content "$Dest\nhat-ky.txt" -Tail 15 -Encoding UTF8
}
Write-Host ''
Read-Host 'Nhấn Enter để đóng' | Out-Null
