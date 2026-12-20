@echo off
rem Sohbet sunucusunu baslatir. Node.js dev-tools altindaki tasinabilir surumle calisir.
setlocal
set NODE=C:\Users\Hp\dev-tools\node-v20.18.0-win-x64\node.exe
if not exist "%NODE%" set NODE=node
cd /d "%~dp0server"
echo Sohbet sunucusu baslatiliyor...
echo Tarayicidan acin: http://localhost:8080
"%NODE%" server.js
pause
