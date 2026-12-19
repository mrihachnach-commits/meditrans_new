@echo off
rem MedTran - Tram MB o nha. Nhap dup de chay.
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0go-cai-dat.ps1"
