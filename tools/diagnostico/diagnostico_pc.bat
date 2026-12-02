@echo off
rem Doble clic para ejecutar el diagnostico (solo lectura, no instala nada).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0diagnostico_pc.ps1"
echo.
pause
