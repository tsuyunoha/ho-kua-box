@echo off
rem Makes Release\ho-kua-box-windows-x64.zip for other people. Only the files listed here go in.
cd /d "%~dp0"
where dotnet >nul 2>nul || (echo Please install the .NET SDK first: https://dotnet.microsoft.com/download & pause & exit /b 1)
dotnet build src\HoKuaBox.csproj -c Release || (echo Build failed. Close Ho-Kua-Box and try again. & pause & exit /b 1)
set OUT=Release\ho-kua-box
if exist Release rmdir /s /q Release
mkdir %OUT%\docs
for %%f in (HoKuaBox.exe README.md README.en.md) do copy /y %%f %OUT% >nul || goto fail
copy /y docs\demo.png %OUT%\docs >nul || goto fail
xcopy app %OUT%\app /e /i /q >nul || goto fail
"%WINDIR%\System32\tar.exe" -a -c -f Release\ho-kua-box-windows-x64.zip -C Release ho-kua-box || goto fail
rmdir /s /q %OUT%
echo Done: Release\ho-kua-box-windows-x64.zip
pause
exit /b
:fail
echo Packing failed.
pause
exit /b 1
