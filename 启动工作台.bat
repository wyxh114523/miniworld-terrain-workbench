@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [沙盒地形工作台] 未检测到 Node.js。
  echo 请先安装 Node.js ^(https://nodejs.org^)，或直接双击 index.html 使用本地库模式。
  echo.
  pause
  exit /b 1
)
node server.js --open
echo.
echo 服务已停止。
pause
