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
2. servidor escolhido pela pessoa (tela de primeiro uso ou "Trocar servidor" na tela sem conexão; guardado em `%APPDATA%\Papo\config.json`)
3. servidor embutido no instalador (`PAPO_API_URL` no momento do build)

Por segurança, o endereço precisa ser `https://` (`http://` só é aceito em `localhost`, para testes).

## Desenvolvimento
- `npm install` e depois `npm start` — abre o servidor configurado (pergunta se não houver).
- `npm run start:local` — sobe o servidor da pasta `papo/` neste PC (PGlite, só para desenvolvimento) e abre nele. Não existe em app instalado.
- `npm test` — testes da validação de endereço.
- `npm run dist:dir` — empacota sem gerar instaladores (mais rápido).

## Administração (Papo Plus etc.)
É feita **no servidor** (onde está o banco de dados), não no app. Veja `papo/LEIAME.md` e `docs/`.

## Menu do dono (Alt) e ferramentas de desenvolvedor
Para quem instala o Papo, a janela **não tem menu**: apertar Alt não mostra nada, e F12/Ctrl+Shift+I não abrem nada.
O menu (Arquivo, Exibir, Ajuda) e as ferramentas de desenvolvedor existem só para o dono:
1. Crie uma senha longa só sua e gere o hash: `npm run chave-dono -- SuaSenhaSecreta123`
2. Gere o instalador com o hash: `set PAPO_ADMIN_KEY_HASH=<hash impresso>` e depois `build.bat`
   (só o hash vai no instalador; ele não revela a senha).
3. Para abrir o app instalado com o menu: `set PAPO_ADMIN_KEY=SuaSenhaSecreta123` e abra o Papo.exe nesse mesmo terminal.
   Com `npm start` (rodando do código-fonte) o menu do dono já vem ligado.

Limite honesto: ninguém consegue impedir 100% quem controla o próprio computador. Por isso nada sensível
(administração, Papo Plus, segredos) fica no app: tudo isso fica no **servidor**.

## Notificações (Windows, Mac, celular)
- **App de Windows:** avisa na área de trabalho a cada mensagem recebida (quando você está em outra janela). Ao fechar a janela (X) o Papo
  continua na **bandeja** perto do relógio para seguir avisando; para encerrar de verdade: botão direito no ícone > "Sair do Papo".
  Lá também há "Iniciar com o Windows".
- **Celular, Mac e navegadores:** Web Push, funciona com o Papo fechado. Precisa de HTTPS no servidor (já é o caso em produção).
  Em *Configurações > Notificações* a pessoa ativa, escolhe "Todas as mensagens" (padrão), "Só diretas e menções" ou "Nenhuma" e pode enviar um teste.
  **iPhone/iPad:** só funciona com o Papo adicionado à Tela de Início (Compartilhar > Adicionar à Tela de Início). Mac: Safari 16.4+/Chrome/Edge/Firefox.
- Servidor: as chaves VAPID são geradas sozinhas; veja `papo/config.env.exemplo` para fixá-las. Depois de atualizar, o servidor aplica a migration 003 sozinho.
