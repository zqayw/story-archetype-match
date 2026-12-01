@echo off
chcp 65001 >nul
cd /d %~dp0

rem 优先使用豆包运行时自带的 node；若不存在则回退系统 PATH 里的 node
set "NODE=C:\Users\PC\AppData\Local\Doubao\User Data\sandbox_runtime\bases\fa694f517e5995233c80a9a8db5212c2\node\node.exe"
if not exist "%NODE%" set "NODE=node"

echo Starting seller panel...
start "" http://127.0.0.1:8788
"%NODE%" admin-server.mjs
pause
