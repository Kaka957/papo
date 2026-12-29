# Papo Desktop (Windows)

O aplicativo é uma janela (Electron) que abre o **servidor central** do Papo. Não há banco nem servidor dentro do instalador
(`resources/` contém só o `app.asar`, ~2 MB). Sua conta, amigos e mensagens ficam no servidor.

## Qual servidor o app abre

Para quem instala, o fluxo é: **abrir → entrar → usar**. Não existe tela para digitar endereço (a antiga tela "Conectar ao servidor
do Papo" / "Trocar servidor" foi removida, inclusive do primeiro uso e do menu do dono).

Ordem de prioridade (`desktop/appurl.js`):

1. variável de ambiente `PAPO_API_URL` (ou `PAPO_APP_URL`): testes automáticos/administração;
2. servidor embutido no instalador no momento do build (`app-config.json`, via `PAPO_API_URL` no build) — configuração de publicação;
3. o **servidor oficial**: `https://papo-api-u1wu.onrender.com` (`OFFICIAL_SERVER` em `desktop/appurl.js`).

Um servidor salvo por versões antigas em `%APPDATA%\Papo\config.json` (`appUrl`) **não é mais lido** e é apagado na abertura.

Ao abrir, o app mostra **"Conectando ao Papo…"** e consulta `/api/health` antes de abrir o site. O servidor oficial fica no plano
gratuito do Render, que **dorme** depois de 15 minutos sem uso e leva até ~1 minuto para acordar: o app tenta de novo por até
100 segundos (avisando que o servidor está acordando) e só então mostra **"Não foi possível conectar"**, com a explicação,
**"Tentar de novo"** e "Sair".
`PAPO_CONNECT_WAIT_MS` muda o tempo de espera (usado nos testes).

**Regras de segurança do endereço:** só `https://` (`http://` apenas em `localhost`/`127.0.0.1`, para testes); sem usuário/senha na URL;
só a origem é guardada.

## Gerar o instalador

```bat
rem build oficial (servidor oficial + atualização automática pelo GitHub Releases do projeto): nenhuma variável
npm install
npm run dist

rem opcionais:
set PAPO_API_URL=https://app.SEU-DOMINIO                 (embute outro servidor; a atualização fica desligada, veja abaixo)
set PAPO_LOCK_SERVER=1                                   (o app só abre esse servidor, mesmo com PAPO_API_URL no ambiente)
set PAPO_UPDATE_URL=https://SEU-DOMINIO/downloads        (busca atualizações nesse endereço; "off" desliga)
```

Saída em `dist/`: `Papo-Setup-<versão>.exe` (NSIS; atalho, desinstalador), `Papo-portatil-<versão>.exe`, `.blockmap` e
`latest.yml` (quando a atualização automática está ligada). `npm run dist:dir` só empacota (mais rápido, para testes). O script
restaura `app-config.json` ao final, então os endereços não ficam gravados no repositório. O build baixa sozinho a cópia do
Electron que vai no instalador; não depende do `npx install-electron` da seção Desenvolvimento.

**Publicar no canal oficial (GitHub Releases de `Kaka957/papo`)** — é de lá que o botão do site baixa o instalador e de onde os
apps instalados buscam versões novas:

1. aumente `version` no `package.json` e gere com `npm run dist`;
2. crie a release `v<versão>` como **rascunho** e anexe `Papo-Setup-<versão>.exe`, `Papo-Setup-<versão>.exe.blockmap`,
   `latest.yml` e `Papo-portatil-<versão>.exe`;
3. publique a release como **Latest** (não como pré-lançamento). Só então ela passa a valer para o site e para os apps.

Sem o `latest.yml` na release marcada como Latest, os apps não acham a versão nova (o erro fica só no log; nada quebra).

**Publicar no seu próprio servidor:** `node scripts/publicar-instalador.js --out <pasta de /downloads>` copia os arquivos, calcula
SHA-256 e tamanho e escreve o `latest.json` **por último** (o botão do site nunca aponta para um arquivo ainda ausente). Para os
apps se atualizarem dali, gere com `PAPO_UPDATE_URL=https://SEU-DOMINIO/downloads`.

## Segurança do app

- Janela com `contextIsolation`, `sandbox`, sem `nodeIntegration`.
- Navegação só dentro do servidor configurado e das telas locais; qualquer outro endereço abre no navegador do sistema.
- Câmera, microfone, compartilhamento de tela e notificações **só** para o servidor do Papo aberto (nunca para outro site nem para telas locais).
- A ponte `window.papoDesktop` (usada só nas telas locais) **não existe** no site remoto, e o processo principal ainda confere que
  o pedido vem de uma tela local.
- Certificados inválidos **não** são ignorados.

## Compartilhar tela com o som do computador (Friend-PC, Etapa 10)

- O seletor do Papo (`desktop/pages/picker.*`) mostra telas e janelas com miniaturas reais e, no Windows 10 versão 2004 ou mais
  recente (build ≥ 19041), o interruptor **"Incluir o som do computador"** (a escolha fica salva neste computador). Em Windows
  mais antigo ele aparece desligado com o motivo.
- O som vem do dispositivo `loopbackWithoutChrome` do Chromium: a captura por processo do Windows (WASAPI *process loopback*)
  que **deixa de fora tudo o que o próprio Papo toca** — as vozes da chamada não voltam para quem falou. Nunca usamos o
  "loopback" puro. Medido aqui (Windows 10 build 19045): som de outro programa chega a −24 dB; a voz da chamada tocada pelo
  Papo não aparece acima do ruído de fundo.
- O site pergunta ao app se ele sabe fazer isso (`papoNative.screen.caps()`); o app antigo não responde e o site não pede
  som (avisa para atualizar). Só o servidor do Papo aberto na janela pode perguntar.
- Fechar a janela compartilhada encerra a transmissão na hora (medido: menos de 30 ms) e avisa o motivo.
- Nenhuma entrada de teclado ou mouse e nenhum comando chegam ao computador de quem compartilha: o ponteiro e as marcações dos
  amigos são só uma camada sobre o vídeo deles (`docs/FRIEND-PC.md`).

## Atividade automática (Rich Presence)

Ligada **por padrão** numa instalação nova (Configurações → Atividades); quem desligou continua desligado (a escolha fica salva no
aparelho). Detecta, nesta ordem de prioridade:

1. **Jogos** — lista de executáveis conhecidos + os que a pessoa adicionar (`desktop/activity.js`, `KNOWN_GAMES`), lendo a lista
   de processos a cada 15 s. Jogos do catálogo ganham a **capa oficial** da loja (servida pelo servidor do Papo).
2. **Música** — sessões de mídia do Windows (as mesmas dos controles de mídia): faixa, artista, álbum, posição quando o app
   informa e a **capa do álbum** (lida do Windows uma vez por faixa, reduzida para 128 px). Navegadores só com permissão.
   Sem duração informada, não aparece tempo nem barra.
3. **Aplicativos** — alguns programas em que "estar aberto" diz o que a pessoa faz (VS Code, IDEs, Blender, Photoshop, OBS…;
   `KNOWN_APPS`): "Programando no Visual Studio Code", "Usando Blender". O título das janelas nunca é lido.

Jogo/aplicativo levam o **ícone do próprio programa** (`app.getFileIcon`). Opções: Jogos, Música, nome da música, navegadores,
Aplicativos, Mostrar imagens. A lista de processos nunca sai do PC. Consumo: um `tasklist` a cada 15 s e um PowerShell aberto
enquanto a música estiver ligada (lê as sessões a cada 5 s).

## Atualização automática

`desktop/updater.js` usa `electron-updater` e só liga quando: app instalado (não portátil, não dev) **e** o instalador foi gerado
com um endereço de atualização (`updateUrl` em `app-config.json`, gravado pelo build). De onde vem esse endereço
(`resolveBuildUpdateUrl`):

| Build | Atualização |
|---|---|
| oficial (sem `PAPO_API_URL`) | **canal oficial**: `https://github.com/Kaka957/papo/releases/latest/download` (`OFFICIAL_UPDATE_URL`) |
| com `PAPO_API_URL` (outro servidor) | **desligada**: a versão oficial, instalada por cima, trocaria o servidor embutido |
| com `PAPO_UPDATE_URL=https://...` | nesse endereço (pasta com `latest.yml` + instalador) |
| com `PAPO_UPDATE_URL=off` | desligada |

Fluxo: o app instalado checa 15 s após abrir; se houver versão nova, baixa sozinho, confere o SHA-512 do `latest.yml` e pergunta
se reinicia (ou instala ao fechar). **Ajuda → Verificar atualizações** (modo do dono) força a checagem. Pré-lançamentos e versões
mais antigas nunca são instalados. A versão portátil não se atualiza sozinha. A atualização troca o app inteiro, inclusive
o `app-config.json`: gere cada versão com as mesmas variáveis da anterior.

> **A versão 2.1.0 foi gerada sem endereço de atualização** (`updateUrl` vazio no pacote publicado). Quem tem a 2.1.0 precisa
> instalar a próxima versão **uma vez** pelo site; dali em diante as atualizações chegam sozinhas.

Testado (dez/2026): o pacote gerado com Electron 45 liga o atualizador sozinho e consulta o canal oficial ("2.1.0 is not
available" com a 2.1.0); um app 2.0.0 encontra a 2.1.0 no canal oficial com o `electron-updater` de verdade; o link do
instalador chega ao arquivo publicado (mesmo tamanho) e o SHA-512 publicado confere com o instalador gerado. **Não testado:**
baixar e instalar uma versão nova num app instalado (exige publicar duas versões).

## Assinatura de código (Windows SmartScreen)

Os instaladores gerados aqui **não são assinados**: o Windows mostrará "O Windows protegeu o computador" na primeira execução
(Mais informações → Executar assim mesmo). Para remover o aviso é preciso um certificado de assinatura de código (OV/EV) emitido
para você/sua empresa, e então configurar o electron-builder (`CSC_LINK`/`CSC_KEY_PASSWORD`, ou `win.certificateSubjectName`).
Sem assinatura, a atualização automática ainda funciona, mas os avisos do SmartScreen continuam. O site mostra o aviso e o SHA-256.

## Desenvolvimento

O app usa o **Electron 45** (o 37, usado até a 2.1.0, ficou sem correções de segurança em jan/2026; o Electron mantém só as
três versões principais mais recentes, e sai uma nova a cada ~8 semanas). Desde o Electron 42 o `npm install` **não** baixa mais
o Electron sozinho: rode `npx install-electron` uma vez depois do `npm install` (o `npm start` também baixa na primeira vez). Os
testes `npm run test:e2e*` precisam dele.

| Comando | O que faz |
|---|---|
| `npm start` | abre o servidor configurado (o oficial, se não houver outro) |
| `npm run start:local` | sobe `papo/` neste PC (PGlite, só desenvolvimento) e abre nele; não existe em app instalado |
| `npm test` | testes unitários (escolha do servidor, detector de atividade, atualização automática) |
| `npm run test:e2e` | testa o app em Electron de verdade (abre direto no oficial, sem tela de endereço; endereço antigo ignorado; servidor dormindo; offline com "Tentar de novo"; `PAPO_API_URL`) |
| `npm run test:e2e:friendpc` | Friend-PC com hardware real: seletor com som, som de outro programa chega, a voz da chamada não volta, som desligado, marcação pelo canal de dados, fechar a janela compartilhada (toca dois tons curtos nos alto-falantes; compartilha só uma janela de teste criada pelo próprio teste) |

## Auditoria da Etapa 11 (2026-12-29)

Conferido no código e ao vivo (Electron 45.8.2, código-fonte, servidor local; nada foi empacotado nem publicado):

| Item | Resultado |
|---|---|
| Isolamento | `contextIsolation` e `sandbox` ligados, `nodeIntegration` desligado; na página, `window.require` e `window.process` não existem; a ponte `papoNative` só tem `activity`, `focus` e `screen` |
| IPC e permissões | mensagens do preload conferem a origem; câmera, microfone e tela só para a origem do Papo; navegação para fora abre no navegador do sistema |
| Comandos no sistema | só leitura: `tasklist` e a sessão de mídia do Windows (atividade) e o ícone de um programa já aberto (nome validado antes de ir ao PowerShell); nenhum teclado, mouse, arquivo ou comando vindo da página ou de outra pessoa |
| Abertura | janela em 1,9 s; site carregado em 2,8 s; app pronto 0,44 s depois da navegação |
| Processos e memória | 6 processos (principal, GPU, 3 utilitários, página); 570 MB de conjunto de trabalho somando todos, 225 MB de memória privada; CPU parada 0,8% |
| Numa chamada (sozinho) | CPU 1,4%; 219 MB de memória privada |
| Fechar | 0,18 s; nenhum `electron.exe` sobra |
| Atualização automática | código não mudou nesta etapa; o próximo instalador precisa de um número de versão maior que 2.1.0 (decisão da equipe) |

Os números são desta máquina (i7-4770, 15 GB, Windows 10) e servem para comparar versões, não como requisito mínimo.
