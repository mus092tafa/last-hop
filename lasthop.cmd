@echo off
rem Start Last Hop:  lasthop   (run `lasthop install` to use it from anywhere)
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS from https://nodejs.org & exit /b 1)
node "%~dp0bin\netgame.mjs" %*
