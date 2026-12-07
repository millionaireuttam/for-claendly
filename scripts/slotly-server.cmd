@echo off
rem Runs the Slotly app on http://localhost:4000 and restarts it if it ever stops.
cd /d "%~dp0.."
if not exist data mkdir data

rem Already running? Then don't start a second copy.
netstat -ano | findstr /R /C:":4000 .*LISTENING" >nul && exit /b 0

:loop
echo [%date% %time%] starting Slotly >> data\server.log
node --env-file-if-exists=.env --disable-warning=ExperimentalWarning server\index.js --port=4000 >> data\server.log 2>&1
rem wait ~3 seconds, then restart
ping -n 4 127.0.0.1 >nul
goto loop
