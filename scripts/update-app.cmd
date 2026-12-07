@echo off
rem Rebuilds the web app and restarts the background server so http://localhost:4000 shows the latest code.
cd /d "%~dp0.."
call npm.cmd --prefix client run build || (echo Build failed & pause & exit /b 1)
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":4000 .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1
rem If the background runner isn't active (e.g. first run), start it.
ping -n 5 127.0.0.1 >nul
netstat -ano | findstr /R /C:":4000 .*LISTENING" >nul || wscript "%~dp0start-slotly.vbs"
echo Slotly updated: http://localhost:4000
