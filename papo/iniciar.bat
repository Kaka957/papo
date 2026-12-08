@echo off
rem Inicia o Papo em modo de desenvolvimento neste computador (banco PGlite embutido).
rem Para publicar na internet, veja ..\docs\PUBLICACAO.md
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale a versao LTS em https://nodejs.org e tente de novo.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instalando dependencias ^(so na primeira vez^)...
  call npm install
  if errorlevel 1 (
    echo Falha no npm install.
    pause
    exit /b 1
  )
)
echo Abra http://127.0.0.1:3000 no navegador. Ctrl+C para parar.
call npm start
pause
