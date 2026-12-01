@echo off
chcp 65001 >nul
cd /d %~dp0
echo 正在启动卖家后台...
start "" http://127.0.0.1:8788
node admin-server.mjs
pause
