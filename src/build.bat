@echo off
cd /d "%~dp0"
where dotnet >nul 2>nul || (echo Please install the .NET SDK first: https://dotnet.microsoft.com/download & pause & exit /b 1)
dotnet build HoKuaBox.csproj -c Release || (pause & exit /b 1)
echo Done. HoKuaBox.exe is in the parent folder.
pause
