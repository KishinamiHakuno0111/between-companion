@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "comfyRoot=%~dp0..\..\AIdraw\ComfyUI"
node -e "fetch('http://127.0.0.1:8188/system_stats',{signal:AbortSignal.timeout(2000)}).then(r=>r.json()).then(s=>process.exit(s.system?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 (
    if not exist "%comfyRoot%\.venv\Scripts\python.exe" (
        echo Local ComfyUI was not found. Configure your server under Settings in Between.
    ) else (
        start "ComfyUI - Between" /D "%comfyRoot%" "%comfyRoot%\.venv\Scripts\python.exe" main.py --listen 127.0.0.1 --port 8188 --disable-auto-launch
    )
)
call "%~dp0Start.bat" %*
set "result=%errorlevel%"
popd
exit /b %result%
