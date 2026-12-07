@echo off
rem Stops the background Slotly server (until next login, or until you run start-slotly.vbs).
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object { $_.CommandLine -like '*slotly-server.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":4000 .*LISTENING"') do taskkill /F /PID %%p >nul 2>&1
echo Slotly stopped.
