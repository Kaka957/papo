@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 22 LTS em https://nodejs.org e rode de novo. & pause & exit /b 1)

rem Sem variaveis: build oficial (servidor oficial + atualizacao automatica pelo GitHub Releases do projeto).
rem Opcional: set PAPO_API_URL=https://papo.seudominio.com.br   (embute outro servidor; a atualizacao automatica fica desligada)
rem Opcional: set PAPO_UPDATE_URL=https://papo.seudominio.com.br/downloads   (busca atualizacoes nesse endereco; "off" desliga)
rem Opcional: set PAPO_LOCK_SERVER=1   (o app so abre esse servidor)
if "%PAPO_API_URL%"=="" echo Build oficial: o app abre o servidor oficial e se atualiza pelo GitHub Releases do projeto.

call npm install || (echo Falha no npm install. & pause & exit /b 1)
call npm run dist || (echo Falha no build. & pause & exit /b 1)
echo.
echo Pronto! Os arquivos .exe estao na pasta "dist".
explorer dist
pause
