@echo off
chcp 65001 >nul
setlocal
title Nexusjutsu
cd /d "%~dp0"
set NEXT_TELEMETRY_DISABLED=1
rem The comfy-api-proxy version the app is written for. pip skips the install when it is already there.
set PROXY_VERSION=0.1.6

if not exist ".venv-proxy\Scripts\python.exe" (
    echo Instalando comfy-api-proxy...
    python -m venv .venv-proxy || goto :fail
)
".venv-proxy\Scripts\python.exe" -m pip install -q --disable-pip-version-check comfy-api-proxy==%PROXY_VERSION% || goto :fail
".venv-proxy\Scripts\python.exe" patch_proxy.py || goto :fail
if not exist "node_modules" (
    echo Instalando la aplicación...
    call npm ci || goto :fail
)
if not exist ".env.local" copy ".env.example" ".env.local" >nul

rem Build every time, so the app always matches the code (a rebuild takes a few seconds).
echo Compilando la aplicación...
call npm run build || goto :fail

curl -s -o nul -m 3 http://127.0.0.1:8188/queue
if errorlevel 1 echo Esperando a ComfyUI en 127.0.0.1:8188. Inícialo ahora.
:comfy
curl -s -o nul -m 3 http://127.0.0.1:8188/queue
if errorlevel 1 (
    timeout /t 3 /nobreak >nul
    goto :comfy
)

start "Nexusjutsu proxy" ".venv-proxy\Scripts\comfy-api-proxy.exe" run --max-upload-mb 500
start "Nexusjutsu app" cmd /c npm start

echo Iniciando Nexusjutsu...
:app
timeout /t 2 /nobreak >nul
curl -s -o nul -m 30 http://127.0.0.1:3000/
if errorlevel 1 goto :app
start "" http://127.0.0.1:3000
echo Nexusjutsu está en marcha en http://127.0.0.1:3000
echo Para detenerlo, cierra las ventanas "Nexusjutsu proxy" y "Nexusjutsu app".
timeout /t 5 >nul
exit /b 0

:fail
echo La preparación falló; revisa los mensajes anteriores.
pause
exit /b 1
