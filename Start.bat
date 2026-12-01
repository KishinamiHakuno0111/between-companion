@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo 运行此间源码需要 Node.js 24 或更高版本。
    pause
    exit /b 1
)
if /i "%~1"=="--no-open" (
    node "server.js"
) else (
    node "server.js" --open
)
set "result=%errorlevel%"
popd
if not "%result%"=="0" pause
exit /b %result%
