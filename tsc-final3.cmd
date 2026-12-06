@echo off
cd /d e:\real-estate-management-system
node node_modules\typescript\bin\tsc --noEmit 1> tsc-final3-out.txt 2> tsc-final3-err.txt
echo DONE %ERRORLEVEL% > tsc-final3-code.txt
