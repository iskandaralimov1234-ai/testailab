@echo off
chcp 65001 >nul
if not exist "%~dp0install.ps1" goto zip
if not exist "%~dp0bots\settings.lua" goto zip
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
exit /b
:zip
echo Сначала распакуйте архив: правая кнопка по dota-bot.zip, "Извлечь все".
echo Потом откройте новую папку и запустите install.bat из неё.
pause
