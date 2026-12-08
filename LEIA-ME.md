# Papo Desktop (Windows)

O app desktop é só a **janela** do Papo: ele abre o servidor central na internet (o mesmo usado pelo navegador e pelo site).
Não existe banco de dados nem servidor dentro do instalador. Sua conta, amigos, servidores e mensagens ficam no servidor central.

## Gerar o .exe
1. Instale o Node.js 22.13+ (LTS): https://nodejs.org
2. (Recomendado) defina o endereço do seu servidor antes de gerar:

       set PAPO_API_URL=https://papo.seudominio.com.br
       build.bat

   Sem `PAPO_API_URL`, o app **pergunta o endereço no primeiro uso** (tela "Conectar ao servidor do Papo").
3. Em `dist/` saem:
   - `Papo-Setup-<versão>.exe` — instalador (atalho na área de trabalho, desinstalador)
   - `Papo-portatil-<versão>.exe` — um único exe, sem instalar
   - `Papo-Setup-<versão>.exe.blockmap` (e `latest.yml` se `PAPO_UPDATE_URL` estiver definido) — usados na atualização automática

Variáveis do build (todas opcionais): `PAPO_API_URL`, `PAPO_LOCK_SERVER=1` (o app só abre esse servidor), `PAPO_UPDATE_URL` (liga a atualização automática).
Detalhes, assinatura de código e publicação do instalador: **docs/DESKTOP.md**.

> Os instaladores gerados **não são assinados**. O Windows SmartScreen mostra "Windows protegeu o computador" até haver um certificado de assinatura de código (veja docs/DESKTOP.md).

## Qual servidor o app abre (ordem de prioridade)
1. variável de ambiente `PAPO_API_URL` (administrador/testes)
2. servidor escolhido pela pessoa (Arquivo > "Trocar servidor…", guardado em `%APPDATA%\Papo\config.json`)
3. servidor embutido no instalador (`PAPO_API_URL` no momento do build)

Por segurança, o endereço precisa ser `https://` (`http://` só é aceito em `localhost`, para testes).

## Desenvolvimento
- `npm install` e depois `npm start` — abre o servidor configurado (pergunta se não houver).
- `npm run start:local` — sobe o servidor da pasta `papo/` neste PC (PGlite, só para desenvolvimento) e abre nele. Não existe em app instalado.
- `npm test` — testes da validação de endereço.
- `npm run dist:dir` — empacota sem gerar instaladores (mais rápido).

## Administração (Papo Plus etc.)
É feita **no servidor** (onde está o banco de dados), não no app. Veja `papo/LEIAME.md` e `docs/`.
