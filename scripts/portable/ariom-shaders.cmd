@echo off
rem Optional, once: translates every shader of the game ahead of time, so the
rem first play does not stop to translate them. Takes a few minutes and uses
rem every core. Run it from the game's folder, like ariom-play.cmd.
setlocal
if not exist "%~dp0ariom.exe" (
    echo ariom.exe is not in this folder.
    pause
    exit /b 1
)
call "%~dp0ariom-settings.cmd"
pushd "%~dp0"
"%~dp0ariom.exe" shaders
popd
echo Done. Now run ariom-play.cmd.
pause
endlocal
