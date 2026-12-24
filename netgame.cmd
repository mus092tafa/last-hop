@echo off
rem The game's old name; it is called Last Hop now (see lasthop.cmd).
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS from https://nodejs.org & exit /b 1)
node "%~dp0bin\netgame.mjs" %*
