# MedTran - gỡ Trạm MB ở nhà: dừng trạm, bỏ lịch tự chạy, (tuỳ chọn) xoá thư mục C:\MedTranTram.
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$($MyInvocation.MyCommand.Path)`"") } catch { Write-Host 'Cần bấm Có (Yes) để gỡ.' }
  exit 0
}
Write-Host '=== Gỡ Trạm MB ở nhà ===' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*MedTranTram*tram.mjs*' } |
  ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host 'Đã dừng trạm và bỏ lịch tự chạy.'
$ans = ([string](Read-Host "Xoá luôn thư mục $Dest (gồm mã trạm và nhật ký)? Gõ c rồi Enter để xoá, Enter để giữ")).Trim().ToLower()
if ($ans -eq 'c') {
  Set-Location $env:SystemRoot
  Remove-Item $Dest -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Đã xoá thư mục.'
}
Write-Host 'Nhớ thu hồi mã trạm ở Quản trị -> Ngân hàng tự động nếu không dùng máy này nữa.'
Read-Host 'Nhấn Enter để đóng' | Out-Null
