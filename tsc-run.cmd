@echo off
npx tsc --noEmit > tsc-d1d3-check.log 2>&1
echo TSC-EXIT=%ERRORLEVEL% >> tsc-d1d3-check.log
