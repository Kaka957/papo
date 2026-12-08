@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 22 LTS em https://nodejs.org e rode de novo. & pause & exit /b 1)

rem Endereco do servidor central do Papo (sem isso o app pergunta no primeiro uso).
rem Exemplo: set PAPO_API_URL=https://papo.seudominio.com.br
rem Opcional: set PAPO_UPDATE_URL=https://papo.seudominio.com.br/downloads   (liga a atualizacao automatica)
rem Opcional: set PAPO_LOCK_SERVER=1   (o app so abre esse servidor)
if "%PAPO_API_URL%"=="" echo AVISO: PAPO_API_URL nao definido. O app vai pedir o endereco do servidor no primeiro uso.

call npm install || (echo Falha no npm install. & pause & exit /b 1)
call npm run dist || (echo Falha no build. & pause & exit /b 1)
echo.
echo Pronto! Os arquivos .exe estao na pasta "dist".
explorer dist
pause
