# MedTran - go Tram MB o nha: dung tram, bo lich tu chay, (tuy chon) xoa thu muc C:\MedTranTram.
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$TaskName = 'MedTran Tram MB'
$Dest = 'C:\MedTranTram'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  try { Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$($MyInvocation.MyCommand.Path)`"") } catch { Write-Host 'Can bam Co (Yes) de go.' }
  exit 0
}
Write-Host '=== Go Tram MB o nha ===' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*MedTranTram*tram.mjs*' } |
  ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Write-Host 'Da dung tram va bo lich tu chay.'
$ans = ([string](Read-Host "Xoa luon thu muc $Dest (gom ma tram va nhat ky)? Go c roi Enter de xoa, Enter de giu")).Trim().ToLower()
if ($ans -eq 'c') {
  Set-Location $env:SystemRoot
  Remove-Item $Dest -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Da xoa thu muc.'
}
Write-Host 'Nho thu hoi ma tram o Quan tri -> Ngan hang tu dong neu khong dung may nay nua.'
Read-Host 'Nhan Enter de dong' | Out-Null
