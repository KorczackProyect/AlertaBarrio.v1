@echo off
setlocal
set "PILOTO_PWSH=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not exist "%PILOTO_PWSH%" set "PILOTO_PWSH=pwsh.exe"

echo Alerta Barrio - Piloto con datos ficticios
echo [E] Encender   [A] Apagar   [V] Ver estado   [S] Salir
choice /C EAVS /N /M "Elige una opcion: "
set "PILOTO_OPCION=%ERRORLEVEL%"
set "PILOTO_ACCION="
if "%PILOTO_OPCION%"=="4" exit /b 0
if "%PILOTO_OPCION%"=="3" set "PILOTO_ACCION=Estado"
if "%PILOTO_OPCION%"=="2" set "PILOTO_ACCION=Apagar"
if "%PILOTO_OPCION%"=="1" set "PILOTO_ACCION=Encender"
if not defined PILOTO_ACCION exit /b 1
"%PILOTO_PWSH%" -NoProfile -File "%~dp0Piloto.ps1" %PILOTO_ACCION%
set "PILOTO_RESULTADO=%ERRORLEVEL%"
pause
exit /b %PILOTO_RESULTADO%
