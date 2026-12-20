@echo off
rem Sohbet'i baslatir: sunucuyu calistirir ve tarayicida acar.
set NODE=C:\Users\Hp\dev-tools\node-v20.18.0-win-x64\node.exe
if not exist "%NODE%" set NODE=node
cd /d "%~dp0server"
rem Sunucuyu kucuk pencerede baslat (zaten calisiyorsa ikincisi kapanir)
start "Sohbet Sunucu" /min "%NODE%" server.js
rem Sunucunun ayaga kalkmasi icin kisa bekleme
ping -n 3 127.0.0.1 >nul
rem Tarayicida ac
start "" http://localhost:8080
