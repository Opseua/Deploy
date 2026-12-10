@echo off
rem if not defined VIA_CONHOST ( set "VIA_CONHOST=1" & start "MeuNovoTitulo" conhost.exe cmd /k "%~f0" %* & exit /b )

rem varLetra: "D" | varPathCompleto: "D:\PASTA A\PASTA B\FILE.bat" | varArquivo: "FILE" | varPathLocal: "D:\PASTA A\PASTA B" | varPastaAtual: "PASTA B" | varPathPastaAnterior: "D:\PASTA A" | varTim:1776972707|varMes: 01|varDia: 01
@chcp 65001 & @echo off & setlocal enabledelayedexpansion
set "varLetra=%~d0" & set "varPathCompleto=%~f0" & set "varPathLocal=%~dp0"
set "varPathLocal=%varPathLocal:~0,-1%" & set "varArquivo=%~n0" & set "varLetra=%varLetra:~0,1%"
for %%A in ("%varPathLocal%") do set "varPastaAtual=%%~nxA" & set "varPathPastaAnterior=%%~dpA"
set "varPathPastaAnterior=%varPathPastaAnterior:~0,-1%" & set "argString=%*" & set "arg1=%~1" & set "arg2=%~2" & set "arg3=%~3"

rem AVISO PARA USAR O ATALHO COM PARAMENTROS
rem if "!arg1!" == "" ( !3_BACKGROUND! /NOCONSOLE "cmd.exe /c !fileMsg! "[!varPathCompleto!]\\n\\nNENHUM PARAMETRO PASSADO"" & exit )
rem NET SESSION > nul 2>&1 & if !errorlevel! neq 0 ( set "varAdm=NAO" ) else ( set "varAdm=SIM" )
rem echo WScript.Echo(new Date().getTime()); > !temp!\time.js & for /f "delims=" %%a in ('cscript //nologo !temp!\time.js') do set "varTim=%%a" & set "varTim=!varTim:~0,-3!" & set "varMes=!DATE:~3,2!" & set "varDia=!DATE:~0,2!"
rem ---------------------------------------------------------------------------------------

rem LOCAL DO TERMINAL (MUDAR)
cd /d !varPathLocal!

set "NOME=Functions"
set "ORIGEM=!fileProjetos!\!NOME!\src\!NOME!"
set "DESTINO=!varPathLocal!\!NOME!"

if exist "!DESTINO!" rmdir "!DESTINO!" 2>nul

mklink /J "!DESTINO!" "!ORIGEM!"


