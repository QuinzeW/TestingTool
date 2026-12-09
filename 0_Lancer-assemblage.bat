@echo off
setlocal

echo Verification de ffmpeg...

where ffmpeg >nul 2>&1
if %errorlevel% neq 0 (
    echo ffmpeg n'est pas present sur le systeme. Installation via winget...
    where winget >nul 2>&1
    if %errorlevel% neq 0 (
        echo Erreur : winget n'est pas disponible. Installez ffmpeg manuellement puis relancez ce script.
        pause
        exit /b 1
    )
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
    if %errorlevel% neq 0 (
        echo Echec de l'installation de ffmpeg.
        pause
        exit /b 1
    )
    :: Recharge le PATH de la session courante si winget a ajoute ffmpeg
    for /f "tokens=2*" %%A in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v Path 2^>nul') do set "SYS_PATH=%%B"
    for /f "tokens=2*" %%A in ('reg query "HKCU\Environment" /v Path 2^>nul') do set "USR_PATH=%%B"
    set "PATH=%SYS_PATH%;%USR_PATH%"
) else (
    where winget >nul 2>&1
    if %errorlevel% equ 0 (
        winget list --id Gyan.FFmpeg --upgrade-available 2>nul | findstr /i "Gyan.FFmpeg" >nul
        if %errorlevel% equ 0 (
            echo Une mise a jour de ffmpeg est disponible. Mise a jour en cours...
            winget upgrade --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
        ) else (
            echo ffmpeg est deja present et a jour.
        )
    )
)

powershell -NoExit -NoProfile -ExecutionPolicy Bypass -File "%~dp00_assembler.ps1"
