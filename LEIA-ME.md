# Papo Desktop (Windows)

O app desktop é só a **janela** do Papo: ele abre o servidor central na internet (o mesmo usado pelo navegador e pelo site).
Não existe banco de dados nem servidor dentro do instalador. Sua conta, amigos, servidores e mensagens ficam no servidor central.

## Gerar o .exe
1. Instale o Node.js 22.13+ (LTS): https://nodejs.org
2. Gere com `build.bat`. O app já usa o **servidor oficial** (`https://papo-api-u1wu.onrender.com`) sozinho: quem instala só abre,
   entra e usa. Para embutir outro servidor:

       set PAPO_API_URL=https://papo.seudominio.com.br
       build.bat
3. Em `dist/` saem:
   - `Papo-Setup-<versão>.exe` — instalador (atalho na área de trabalho, desinstalador)
   - `Papo-portatil-<versão>.exe` — um único exe, sem instalar
   - `Papo-Setup-<versão>.exe.blockmap` e `latest.yml` — usados na atualização automática (anexe os dois na release do GitHub)

Variáveis do build (todas opcionais): `PAPO_API_URL`, `PAPO_LOCK_SERVER=1` (o app só abre esse servidor), `PAPO_UPDATE_URL` (outro endereço de atualização, ou `off`).
Sem variáveis, o app instalado se atualiza sozinho pelo **GitHub Releases** do projeto (o mesmo de onde o site baixa o instalador);
com `PAPO_API_URL`, a atualização automática fica desligada, a menos que você defina `PAPO_UPDATE_URL`.
Detalhes, assinatura de código e publicação do instalador: **docs/DESKTOP.md**.

> Os instaladores gerados **não são assinados**. O Windows SmartScreen mostra "Windows protegeu o computador" até haver um certificado de assinatura de código (veja docs/DESKTOP.md).

## Qual servidor o app abre
O app abre direto o **servidor oficial** (`https://papo-api-u1wu.onrender.com`): abrir → entrar → usar. **Não existe tela para digitar
endereço** (nem no primeiro uso), e um servidor salvo por versões antigas ("Trocar servidor") é ignorado e apagado.
Só para publicação/testes: servidor embutido no build (`PAPO_API_URL` na hora do build) ou a variável de ambiente `PAPO_API_URL`.

Ao abrir, o app mostra "Conectando ao Papo…" e espera o servidor (o Render gratuito leva até ~1 minuto para acordar). Se não
conectar, aparece "Não foi possível conectar" com a explicação e o botão **Tentar de novo**.

Por segurança, o endereço precisa ser `https://` (`http://` só é aceito em `localhost`, para testes).

## Desenvolvimento
- `npm install` e depois `npm start` — abre o servidor configurado (o oficial, se não houver outro). O Electron 45 não é baixado
  pelo `npm install`: o `npm start` baixa na primeira vez (ou rode `npx install-electron`, necessário para os testes `test:e2e*`).
- `npm run start:local` — sobe o servidor da pasta `papo/` neste PC (PGlite, só para desenvolvimento) e abre nele. Não existe em app instalado.
- `npm test` — testes da validação de endereço, do detector de atividade e da atualização automática.
- `npm run dist:dir` — empacota sem gerar instaladores (mais rápido).

## Administração (Papo Plus etc.)
A permissão é sempre conferida **no servidor**. Contas de administrador (definidas no servidor: `ADMIN_USER_IDS` ou
`npm run admin -- tornar-admin`) veem **Configurações → Administração** no app (web ou desktop) para conceder e remover o
Papo Plus. Nenhuma senha ou chave de administração fica no app. Veja `papo/LEIAME.md`, seção 4.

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
