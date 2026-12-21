# Papo — servidor e aplicativo web

O **Papo** é uma plataforma de comunicação em tempo real: servidores, canais de texto e de voz, mensagens diretas, **amigos**, chamadas
com câmera e compartilhamento de tela, e o **Papo Plus**. Esta pasta (`papo/`) é o **servidor central** (Node.js + PostgreSQL) e o
**aplicativo web** que ele serve. O app Windows e o site institucional ficam em outras pastas do projeto.

> Nome, logo, cores, ícones, avatares e emojis são próprios do Papo. Ele não usa nada de outros aplicativos. A única ligação com
> serviços de terceiros é o **STUN público** usado nas chamadas (Google/Cloudflare, só para cada aparelho descobrir o próprio endereço
> público; áudio e vídeo não passam por eles) — troque por um seu ou desligue com `STUN_URLS` (veja `config.env.exemplo`).

## Mapa do projeto

| Pasta | O que é | Documento |
|---|---|---|
| `papo/` (esta) | servidor + app web | este arquivo |
| `../` (raiz) | app desktop (Electron) | [../docs/DESKTOP.md](../docs/DESKTOP.md) |
| `../site/` | site institucional (estático) | [../docs/PUBLICACAO.md](../docs/PUBLICACAO.md) |
| `../deploy/` | Docker Compose, nginx, systemd, coturn, backup | [../docs/PUBLICACAO.md](../docs/PUBLICACAO.md) |

Leia também: [Arquitetura](../docs/ARQUITETURA.md) · [Segurança e LGPD](../docs/SEGURANCA.md) · [Testes](../docs/TESTES.md) · [Auditoria inicial](../docs/AUDITORIA.md)

> **Estado honesto:** o software está pronto e testado nesta máquina, mas **nada foi publicado na internet**. Para isso você precisa de
> domínio, VPS, SMTP e bucket S3 — passo a passo em [../docs/PUBLICACAO.md](../docs/PUBLICACAO.md).

## Sumário

1. [Instalar o Node.js](#1-instalar-o-nodejs)
2. [Rodar no seu computador (desenvolvimento)](#2-rodar-no-seu-computador-desenvolvimento)
3. [Usando o Papo](#3-usando-o-papo)
4. [Papo Plus e comandos de administrador](#4-papo-plus-e-comandos-de-administrador)
5. [Testes automáticos](#5-testes-automáticos)
6. [Publicar na internet](#6-publicar-na-internet)
7. [Segurança](#7-segurança)
8. [Jurídico: leia com atenção](#8-jurídico-leia-com-atenção)
9. [Estrutura das pastas](#9-estrutura-das-pastas)
10. [Problemas comuns](#10-problemas-comuns)

---

## 1. Instalar o Node.js

1. Acesse **https://nodejs.org** e baixe a versão **LTS** (precisa ser **22.13 ou mais nova**).
2. Instale com as opções padrão.
3. Confira no PowerShell: `node -v` (algo como `v24.x.x` ou `v22.13.x`).

## 2. Rodar no seu computador (desenvolvimento)

**Jeito fácil (Windows):** dê dois cliques em **`iniciar.bat`**. Na primeira vez ele roda `npm install`.

**Pelo terminal**, dentro da pasta `papo/`:

```
npm install        (só na primeira vez)
npm start
```

Abra **http://127.0.0.1:3000**, clique em **Criar conta**. Para testar com duas pessoas, abra uma **janela anônima** e crie outra conta.
Para parar: **Ctrl+C**.

**Onde ficam os dados no desenvolvimento:** sem `DATABASE_URL`, o Papo usa o **PGlite** (um PostgreSQL embutido) em `data/pgdata/`.
Os arquivos enviados (avatares, banners, anexos) ficam **dentro do banco** (`STORAGE=db`, o padrão; tabelas `file_objects` e
`file_chunks`), então nada depende do disco do servidor — por isso avatares e banners não somem mais no Render, que apaga o disco
a cada reinício. Arquivos de versões antigas em `data/uploads/` são copiados para o banco ao iniciar. Isso é **só para desenvolvimento**: em produção o servidor exige PostgreSQL de verdade
(`DATABASE_URL`) e recusa iniciar sem ele. Para fazer backup do que está em `data/`, copie a pasta com o Papo parado ou use `npm run backup`.

**Usar um PostgreSQL de verdade no desenvolvimento:** defina `DATABASE_URL=postgres://usuario:senha@127.0.0.1:5432/papo`
(o banco precisa existir e ser **UTF-8**). As tabelas são criadas sozinhas (migrations versionadas).

**Configuração:** copie `config.env.exemplo` para `config.env` e edite (cada opção está explicada). Reinicie o Papo depois de mudar algo.

**Com amigos na mesma rede Wi-Fi:** `HOST=0.0.0.0` no `config.env` e passe `http://IP-DO-SEU-PC:3000`. Texto e arquivos funcionam;
**câmera, microfone e tela não**, porque o navegador só os libera em `https://` ou em `localhost`. Para chamadas entre computadores
diferentes, publique com HTTPS (seção 6).

**App Windows apontando para o seu PC:** na raiz do projeto, `npm run start:local` abre o app já ligado a um servidor local de desenvolvimento.

**Vindo de uma versão antiga (SQLite)?** Use a ferramenta de migração validada, que nunca altera nem apaga o SQLite original:
`npm run migrate:sqlite -- --from caminho/papo.db --database-url postgres://… --dry-run` (detalhes em
[../docs/PUBLICACAO.md](../docs/PUBLICACAO.md#6-migrar-dados-de-um-papo-antigo-sqlite-para-o-servidor-central)).

## 3. Usando o Papo

| O que fazer | Como |
|---|---|
| **Criar servidor** | Botão **+** na barra da esquerda → *Criar meu servidor*. Já vem com `#geral` e o canal de voz "Geral". |
| **Convidar** | Clique no nome do servidor (no topo) → *Convidar pessoas* → *Copiar*. O link tem o formato `…/convite/AbCd2345`. |
| **Entrar com convite** | Abra o link, ou use **+** → *Entrar com convite* e cole o código. |
| **Sair do servidor** | Menu do servidor → *Sair do servidor*. O dono precisa antes transferir a posse em Configurações. |
| **Personalizar servidor** | Menu do servidor → *Configurações do servidor*: nome, ícone, banner, descrição, cargos, membros, convites, banimentos. |
| **Canais e categorias** | Botão **+** ao lado de "Canais de texto/voz". Engrenagem do canal para renomear, mudar o tópico ou apagar. **Arraste** para reordenar. |
| **Canal de voz** | **Clique no canal** para entrar. Embaixo à esquerda ficam *Câmera* e *Tela*. No painel da chamada: microfone, ensurdecer, câmera, tela e desligar. **Clique num vídeo** para tela cheia. Cabem até 6 pessoas por sala. |
| **Mensagens** | Enter envia, Shift+Enter quebra a linha. Passe o mouse numa mensagem para **responder, reagir, editar, apagar, fixar ou denunciar**. Use `**negrito**`, `*itálico*`, `` `código` `` e `> citação`. |
| **Menções** | Digite `@` e escolha a pessoa. Quem é mencionado recebe um selo vermelho e um som. |
| **Arquivos e imagens** | Botão ⊕ no campo de mensagem, arraste para o chat, ou cole com Ctrl+V. |
| **Buscar mensagens** | Campo *Buscar* no topo. Filtros: `de:ana`, `tem:imagem`, `tem:arquivo`, `tem:link`. Ignora acentos. |
| **Amigos** | Tela inicial (ícone do Papo, topo à esquerda) → abas **Online · Todos · Pendentes · Bloqueados · Adicionar amigo**. Procure pelo nome de usuário ou nome de exibição (mínimo 3 letras). Também há botões *Adicionar amigo / Bloquear* no perfil de qualquer pessoa. |
| **Bloquear** | No perfil da pessoa → *Bloquear*. Vale nos dois sentidos: sem DM, sem pedido de amizade e sem aparecer na busca. A pessoa **não é avisada**. Desbloqueie na aba *Bloqueados*. |
| **Mensagem direta (DM)** | Perfil da pessoa → *Enviar mensagem*, ou pela lista de amigos. Funciona com amigos e com quem divide um servidor com você (se não houver bloqueio). |
| **Chamada na DM** | Dentro da DM, ícones de telefone e câmera no topo. A outra pessoa vê *Atender/Recusar*. |
| **Perfil** | Engrenagem ao lado do seu nome → *Perfil*: avatar, banner, cor de destaque, "sobre mim", status personalizado. |
| **Presença** | Clique no seu avatar embaixo à esquerda: online, ausente, não perturbe, invisível. |
| **Apelido por servidor** | Menu do servidor → *Alterar apelido*. |
| **Cargos** | Dono, moderador e membro. Em *Configurações → Cargos* o dono escolhe o que cada um pode fazer. |
| **E-mail e recuperação de senha** | O e-mail é **opcional**. Configurações → *Minha conta* → adicione e **confirme** (link enviado por e-mail). Só e-mail confirmado recebe link de "Esqueci a senha". Dá para trocar ou **remover** o e-mail (pede a senha). Se o servidor não tem SMTP configurado, a tela avisa que o recurso está indisponível. |
| **Exportar meus dados** | Configurações → *Privacidade e dados* → *Baixar meus dados* (JSON). |
| **Excluir conta** | Configurações → *Minha conta* → *Excluir conta*. Pede a senha e a palavra EXCLUIR. |

## 4. Painel administrativo, Papo Plus e comandos de administrador

### Proprietário e administradores

- **Proprietário** (a conta dona do Papo): controle total. Defina com `OWNER_USER_ID=<ID da sua conta>` (no Render: Environment)
  ou, com terminal, `npm run admin -- tornar-dono <usuario>`. O ID aparece em Configurações → Minha conta. Nenhum administrador
  consegue banir, excluir ou mudar o cargo da conta proprietária.
- **Administradores**: nomeados pelo proprietário no painel, por `ADMIN_USER_IDS` ou por `npm run admin -- tornar-admin <usuario>`.
  Podem conceder Plus, banir e excluir **contas comuns**; não mexem no proprietário nem em outros administradores.
- Tudo é conferido **no servidor** (`/api/admin/*` responde 404 para quem não é administrador; ações proibidas pela hierarquia
  respondem 403 e ficam registradas como "negada" no histórico).

**Painel (Configurações → Painel administrativo)**, seções:

| Seção | O que tem |
| --- | --- |
| Visão geral | contas, novas na semana, ativas em 24 h, Plus ativos/permanentes/vencendo, banidas, alertas abertos, ações recentes |
| Usuários | busca (nome, nome de exibição, ID), filtros; ao abrir: perfil (banner, foto, bio, status), data de criação, situação, Plus, histórico de banimentos, contas relacionadas, ações |
| Papo Plus | explicação e benefícios, contas com Plus (ativo / vencendo / vencido) |
| Banimentos | ativos ou todos (expirados e retirados), com motivo, datas e quem baniu |
| Exclusão de contas | busca a conta, mostra os dados e exclui com duas confirmações |
| Histórico | registro protegido (só leitura) de todas as ações: quem, o quê, em quem, quando, motivo e resultado |
| Segurança | alertas de possível contorno de banimento, para revisar |

### Banimento (suspensão)

Só existe banimento (não há "expulsar" à parte no painel). Durações: 1, 7 ou 30 dias, número personalizado de dias ou permanente;
**motivo obrigatório**; o painel mostra um resumo antes de confirmar. Ao banir: a pessoa é desconectada na hora em todos os aparelhos,
todas as sessões são encerradas, o login passa a ser recusado (conferido no servidor em todo pedido) e ela vê a tela
**"Sua conta foi suspensa"** com o motivo, a data, a duração e a data de liberação (ou o aviso de permanente). Banimentos
temporários terminam sozinhos; o painel também retira um banimento a qualquer momento. Pelo terminal:
`npm run admin -- dessuspender <usuario> [motivo]`.

**Antibanimento (com privacidade):** o aparelho é identificado por um cookie protegido (o banco guarda só um HMAC, nunca o valor);
um aparelho usado por uma conta banida não cria contas novas enquanto o banimento durar, e cada aparelho cria no máximo
`REGISTER_LIMIT_PER_DEVICE` contas por dia. O IP é só um **sinal extra**: uma conta nova no mesmo IP de uma conta banida gera
apenas um alerta para revisão, **nunca bloqueio automático** (IPs são compartilhados por famílias, escolas e operadoras). Os sinais
são apagados com o tempo (IP: 90 dias; aparelho: 1 ano).

### Exclusão definitiva pelo painel

Mostra os dados da conta, pede o motivo e depois o nome de usuário digitado. Apaga perfil, fotos (também os bytes), mensagens,
servidores próprios, amizades, Plus, sessões e sinais de aparelho/IP; a pessoa é desconectada. O histórico administrativo passa a
mostrar só "conta excluída #ID" e o motivo. Registros de acesso e denúncias seguem a retenção legal (Marco Civil), sem o perfil.

### Papo Plus

O Papo Plus **não tem cobrança embutida** e nenhuma cobrança é simulada: ele fica ligado **à conta** e é concedido por um
administrador — pelo **painel no próprio app** ou pelo terminal. Toda concessão, extensão, mudança de data e remoção fica registrada
(tabela `plus_grants`: quem fez, quando, prazo anterior e novo, motivo). Quando houver pagamento, ele usará esse mesmo registro
(`source = 'payment'`).

**Painel no app (Configurações → Painel administrativo → Usuários ou Papo Plus).** Busca por nome ou ID, filtros (com Plus, vencem em 7 dias,
vencidos), conceder/estender dias, definir a data de término, tornar permanente, remover, motivo e histórico. A pessoa vê a mudança
na hora. Quem pode usar:

- contas marcadas pelo terminal: `npm run admin -- tornar-admin ana_souza` (e `remover-admin`, `admins`); ou
- contas listadas em `ADMIN_USER_IDS` (ex.: `ADMIN_USER_IDS=1`) — útil no Render gratuito, que não tem terminal. O ID da conta
  aparece em Configurações → Minha conta.

A permissão é conferida **no servidor** em cada pedido (`/api/admin/*` responde 404 para quem não é administrador); não existe
senha, token nem chave de administração no aplicativo.

**Pelo terminal**, na pasta `papo/` (funciona com o Papo ligado; a pessoa recebe em até ~15 segundos, sem recarregar). Em produção,
rode dentro do servidor/contêiner (veja [PUBLICACAO.md](../docs/PUBLICACAO.md#5-depois-de-subir)).

```
npm run plus -- conceder ana_souza 30          (30 dias)
npm run plus -- conceder ana_souza permanente
npm run plus -- revogar ana_souza
npm run plus -- listar
```

**Benefícios do Plus** (todos conferidos no servidor; a página Configurações → Papo Plus mostra o estado, os dias restantes, os limites
atuais e o histórico): selo, cor do nome, 22 emojis extras (6 animados), mensagens de até 4.000 caracteres (grátis: 2.000), arquivos
de até 50 MB (grátis: 8 MB), avatar e banner animados, compartilhamento de tela em Full HD 60 fps (grátis: 720p 30 fps).

**Outros comandos:**

```
npm run admin -- tornar-dono ana_souza  define a conta proprietária (só uma)
npm run admin -- dessuspender ana_souza "motivo"   retira um banimento (fica no histórico administrativo)
npm run admin -- senha ana_souza        gera senha temporária (quem esqueceu e não tem e-mail confirmado)
npm run admin -- denuncias              lista as denúncias de mensagens em aberto
npm run admin -- resolver 12            marca a denúncia 12 como resolvida
npm run admin -- usuarios               resumo das contas
npm run admin -- limpar                 apaga arquivos enviados que não são usados
npm run backup                          backup do banco e dos arquivos (veja PUBLICACAO.md, seção 7)
```

> Se um dia você for **cobrar** pelo Plus, precisará de meio de pagamento, nota fiscal e seguir o Código de Defesa do Consumidor
> (direito de arrependimento de 7 dias, informação clara de preço e renovação). Converse com um contador e um advogado antes.

## 5. Testes automáticos

Todos usam bancos e pastas temporários e **não mexem nos seus dados**. Resultados e limites completos em [../docs/TESTES.md](../docs/TESTES.md).

```
npm test                 testes da API, banco, segurança, migrações, moderação, Rich Presence, e-mail, S3 e tempo real (PostgreSQL real embutido)
TEST_DB=pglite npm test  os mesmos em PGlite
npm run test:e2e         navegador de verdade (Chrome/Edge): amigos, perfil, chamadas, Papo Plus, painel administrativo, suspensão, capas de atividade
npm run carga -- --users 100 --seconds 30     teste de carga local (veja ARQUITETURA.md; não é prova de capacidade de produção)
```

Na raiz do projeto: `npm test` (validação do endereço do app desktop) e `npm run test:e2e` (app em Electron de verdade).

## 6. Publicar na internet

Veja **[../docs/PUBLICACAO.md](../docs/PUBLICACAO.md)**: o que você precisa fornecer (domínio, VPS, bucket S3, SMTP), dois caminhos
(**Docker Compose** com Caddy + PostgreSQL + coturn, ou **Ubuntu direto** com systemd + nginx + certbot), migração do SQLite,
backup e restauração, monitoramento, atualização, e a lista de conferência final.

Os arquivos de infraestrutura estão em `../deploy/`. **Eles passaram por revisão e checagem de sintaxe, mas nunca foram executados num
VPS real**: espere pequenos ajustes no primeiro deploy.

## 7. Segurança

Resumo no [../docs/SEGURANCA.md](../docs/SEGURANCA.md), com o que existe, o que **não** existe (sem criptografia de ponta a ponta,
sem 2FA, chamadas expõem o IP entre participantes, limitadores em memória…) e a lista do que fazer antes de abrir ao público.
Testes encontram muitos problemas, mas **não substituem uma auditoria profissional**.

## 8. Jurídico: leia com atenção

`public/legal/termos.html` e `public/legal/privacidade.html` são **MODELOS**: têm um aviso no topo e campos `[ENTRE COLCHETES]`
(nome ou razão social, CPF/CNPJ, endereço, e-mails de contato e de denúncia, encarregado de dados, operadores/hospedagem, foro).
**Só apague o aviso depois da revisão por um advogado.** Mudou o texto de forma relevante? Altere `TERMS_VERSION` para pedir novo aceite.

Cobrem: serviço "como está", conteúdo de usuários, idade mínima de 18 anos, aviso de que **chamadas expõem o IP** e de que **não há
criptografia de ponta a ponta**, e-mail opcional e recuperação, amigos e bloqueios, direitos da LGPD, registros do Marco Civil (6 meses) e backups.

**Sendo honesto:** nenhum texto garante que você não será processado, e algumas cláusulas podem ser anuladas (por exemplo, pelo Código
de Defesa do Consumidor). Pontos para levar ao advogado:

- Pessoa física ou empresa (CNPJ)? Isso muda responsabilidades e obrigações do Marco Civil.
- Encarregado (DPO): pode haver dispensa para pequeno porte, mas um canal para os titulares é obrigatório.
- Conteúdo de usuários: plataformas podem responder por conteúdo de terceiros após notificação. Mantenha o e-mail de denúncias funcionando e **aja rápido** (`npm run admin -- denuncias`).
- Idade mínima: a declaração de 18+ basta diante do **ECA Digital (Lei 15.211/2025)**?
- Ordens judiciais e pedidos de dados: quem responde e como.
- Servidor/operadores fora do Brasil: transferência internacional de dados (LGPD, arts. 33 e seguintes).
- Se cobrar pelo Plus: CDC, arrependimento, nota fiscal, termos de assinatura.
- **Processo de incidentes de segurança** (aviso à ANPD e aos titulares): ainda não está definido.

## 9. Estrutura das pastas

```
papo/
├── iniciar.bat            clique duplo para iniciar no Windows (desenvolvimento)
├── package.json           comandos (npm start, npm test, npm run backup…)
├── config.env.exemplo     modelo de configuração
├── LEIAME.md              este guia
├── server/
│   ├── index.js           ponto de partida (valida a configuração, migra o banco, inicia)
│   ├── app.js             HTTP: rotas, arquivos estáticos, /downloads, /api/health
│   ├── config.js          toda a configuração por variáveis de ambiente
│   ├── db.js              acesso ao PostgreSQL (pg) ou PGlite (dev); transações com retry
│   ├── migrate.js         aplica migrations versionadas com checksum e trava
│   ├── migrations/        001_inicial.sql, 002_social_email.sql
│   ├── auth.js            senhas (scrypt), sessões, CSRF
│   ├── mailer.js          SMTP (desligado e avisado quando não configurado)
│   ├── storage.js         arquivos: local ou S3 privado
│   ├── uploads.js         validação e entrega de arquivos
│   ├── http.js            cabeçalhos, CSP, limites de requisições
│   ├── model.js           permissões e formato dos dados
│   ├── events.js, realtime.js   tempo real (SSE) e presença
│   ├── voice.js           salas de voz, sinalização WebRTC, credenciais TURN
│   └── routes/            contas, servidores, mensagens, voz, social (amigos/bloqueios/busca)
├── public/                app web (JavaScript puro, sem build)
│   ├── index.html, manifest.webmanifest
│   ├── css/, js/, img/, emoji/
│   └── legal/             MODELOS de Termos e Privacidade
├── scripts/
│   ├── admin.js           Plus, senha temporária, denúncias…
│   ├── migrate-sqlite.js  migração SQLite → PostgreSQL validada
│   ├── backup.js          backup do banco e dos arquivos
│   ├── carga.js, carga-local.js   teste de carga
│   └── gerar-imagens.js   gera logo, avatares e emojis
└── test/                  testes do servidor e e2e em navegador (test/e2e)
```

## 10. Problemas comuns

**"A execução de scripts foi desabilitada neste sistema" ao rodar `npm start` no PowerShell.**
Use o `iniciar.bat`, rode `npm.cmd start` ou abra o Prompt de Comando (cmd).

**"A porta 3000 já está em uso".** Feche o outro programa ou coloque `PORT=3001` no `config.env`.

**"O Papo precisa do Node.js 22.13 ou mais novo".** Atualize o Node.js (passo 1).

**O servidor recusa iniciar com `NODE_ENV=production`.** É proposital: ele lista o que falta (`DATABASE_URL`, `SECURE_COOKIES=1` e, só com `STORAGE=local`, `ALLOW_LOCAL_STORAGE=1`).

**"Banco precisa ser UTF-8".** Crie o banco com `CREATE DATABASE papo ENCODING 'UTF8' TEMPLATE template0;`.

**A câmera ou o microfone não funcionam.** Use `http://127.0.0.1:3000` (o próprio computador) ou HTTPS; permita o acesso no cadeado da barra de endereço; escolha o aparelho em Configurações → *Voz e vídeo*.

**A chamada fica em "Conectando…" pela internet.** Falta o servidor TURN (coturn) ou as portas 3478 e 49160–49200/UDP estão fechadas no firewall. Veja [PUBLICACAO.md](../docs/PUBLICACAO.md).

**"Esqueci a senha" não aparece / não chega e-mail.** O servidor não tem SMTP configurado, ou a conta não tem e-mail **confirmado**. Para quem não tem, use `npm run admin -- senha seu_usuario` e depois troque a senha em Configurações → *Minha conta*.

