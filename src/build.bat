@echo off
cd /d "%~dp0"
where dotnet >nul 2>nul || (echo Please install the .NET SDK first: https://dotnet.microsoft.com/download & pause & exit /b 1)
dotnet build media-library-viewer.csproj -c Release || (pause & exit /b 1)
echo Done. media-library-viewer.exe is in the parent folder.
pause
