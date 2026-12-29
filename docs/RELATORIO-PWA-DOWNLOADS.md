# Relatório da etapa final: PWA e central oficial de downloads

Data: 29/12/2026. Branch `atualizacao-final-papo`, sem commit, sem push, sem deploy, sem release e sem instalador
distribuído. Tudo o que está aqui existe só nesta máquina.

**Resumo em linguagem simples.** O PAPO agora pode ser instalado de três jeitos, sem loja de aplicativos:

1. **Windows:** o instalador `.exe` que já está publicado no GitHub (versão 2.1.0).
2. **Android:** pelo navegador (Chrome), com o botão "Instalar o PAPO" ou pelo menu do Chrome.
3. **iPhone e iPad:** pelo Safari, em Compartilhar → Adicionar à Tela de Início.

O app instalado no celular (o que se chama de **PWA**: um site que se instala como aplicativo) é o próprio aplicativo
web do PAPO, com a mesma conta. O site institucional ganhou cartões de Android e iPhone na central de downloads, que
levam à nova página de instalação do app. Os testes automáticos passaram, mas **nenhum teste foi feito num celular de
verdade**: isso é obrigatório antes de anunciar (seção 8).

Legenda das tabelas:
- **FEITO E TESTADO**: feito e conferido por teste automático num navegador real (Chrome e Edge) ou no app do Windows.
- **FEITO MAS NÃO TESTADO COMPLETAMENTE**: feito, mas falta uma conferência, indicada na linha.
- **PENDENTE**: não foi feito nesta etapa.
- **NÃO FOI POSSÍVEL VERIFICAR**: depende de algo fora do alcance daqui (celular físico, domínio, publicação).

---

## 1. O que foi implementado

### 1.1 Qual aplicação vira o app instalado

O pedido avisava para não presumir que o site institucional e o aplicativo web são a mesma coisa. E não são:

| | Site institucional | Aplicativo web |
|---|---|---|
| Pasta | `site/` | `papo/public/` (servido por `papo/server`) |
| Endereço hoje | `https://paposite-bay.vercel.app` (Vercel) | `https://papo-api-u1wu.onrender.com` (Render) |
| O que tem | apresentação, central de downloads, perguntas frequentes | login, servidores, conversas, chamadas, a API e o tempo real |
| Conta e sessão | não tem | tem (cookie de sessão no próprio endereço) |

**O PWA é o aplicativo web.** É ele que tem a conta, as conversas e a API no mesmo endereço; um app instalado a partir
do site institucional abriria uma página sem login. O site continua sendo só a vitrine: os botões de Android e iPhone
levam à página de instalação do app (`/instalar`). As duas aplicações continuam separadas, cada uma no seu domínio,
sem misturar arquivos.

### 1.2 Itens

| Item | O que foi feito | Situação |
|---|---|---|
| Manifesto (`manifest.webmanifest`) | Nome e nome curto "PAPO"; `id` e `start_url` `/app` (abre direto nas conversas, ou no login se não houver sessão); `scope` `/`; `display: standalone` (janela própria, sem barra do navegador); cores de fundo e tema `#0b0e14`, o grafite da identidade oficial; idioma `pt-BR`; categorias social e comunicação | FEITO E TESTADO |
| Ícones | Gerados pelo mesmo script da identidade visual (`papo/scripts/gerar-icones.mjs`), com o símbolo oficial "Balão-P". Comuns, com cantos arredondados transparentes: 192 e 512 px. "Maskable", com o fundo inteiro para o Android recortar no formato do aparelho: 192 e 512 px. iPhone (`apple-touch-icon`): 180 px, opaco. Os ícones que já existiam saíram **idênticos byte a byte** ao rodar o script de novo. Nenhum ícone genérico, provisório ou com outra identidade | FEITO E TESTADO |
| Service Worker (`sw.js`) | Ver 1.3 | FEITO E TESTADO |
| Página "Sem conexão" (`/offline.html`) | Aparece só quando não há internet. Mostra o símbolo, "Sem conexão com a internet" e "Tentar de novo". Volta sozinha às conversas quando a internet volta. Não mostra nenhum dado de conta | FEITO E TESTADO |
| Página de instalação (`/instalar`) | Ver seções 3 e 4. Abas Android, iPhone e iPad, e Computador; escolhe a aba pelo aparelho, ou pelo endereço (`?aparelho=android`, `iphone` ou `computador`), que os botões do site usam | FEITO E TESTADO |
| Aviso de versão nova | Quando o servidor recebe uma versão nova do app, quem está com o PAPO aberto (no navegador ou instalado) vê "Uma versão nova do PAPO está disponível.", com "Atualizar" e "Depois". Durante uma chamada, "Atualizar" pede confirmação, porque recarregar encerra a chamada. Nunca recarrega sozinho | FEITO E TESTADO |
| Opção de instalar dentro do app | Configurações → Aplicativo e sistema → "Instalar o PAPO": botão "Instalar" só quando o navegador oferece a instalação; senão, "Como instalar" (abre `/instalar`). Some no app do Windows e quando o PAPO já está instalado. Na tela de entrada pelo celular: "Quer o PAPO na tela inicial? Veja como instalar" | FEITO E TESTADO |
| Links do app para a central | No computador, a tela de entrada mostra "Prefere o aplicativo? Veja como instalar" quando o servidor não tem instalador próprio, como o oficial, que publica no GitHub. Em Configurações, o grupo "App para Windows" dizia "Ainda não há instalador publicado neste servidor" no servidor oficial, embora a 2.1.0 esteja publicada; agora leva à página oficial de versões. Num servidor com instalador próprio (`/downloads/latest.json`), continua como antes | FEITO E TESTADO |
| Central de downloads no site | Ver seção 5 | FEITO E TESTADO |
| Instalador Windows de teste | Gerado fora do projeto, aberto e conferido. Ver seção 6 | FEITO MAS NÃO TESTADO COMPLETAMENTE (o instalador NSIS em si não foi executado, para não substituir o PAPO instalado nesta máquina) |

### 1.3 Service Worker: o que ele faz e o que ele nunca faz

O Service Worker é um pequeno programa que o navegador guarda junto com o app instalado. O do PAPO segue regras
estritas:

- **Páginas sempre vêm da internet.** Ele não guarda páginas do app. Só quando a internet falha é que ele mostra a página
  "Sem conexão".
- **Nunca responde por `/api/`, `/files/` nem `/downloads/`**, nem por pedidos que não sejam de leitura (GET), nem por
  outros endereços, nem dentro do app do Windows. Esses pedidos vão direto para o servidor, exatamente como antes:
  sessão, CSRF, CORS, cache `no-store` da API e permissões não mudaram.
- **O único cache tem 6 arquivos públicos**: a página "Sem conexão", o CSS e o script dela, os tokens de cor, o símbolo e a
  fonte Inter. São baixados sem cookies (`credentials: 'omit'`). Mensagens, conversas, arquivos, fotos e dados de login
  nunca passam por ele.
- **Sair, sessão expirada e sessão encerrada em outro aparelho continuam valendo na hora**, porque o servidor confere
  cada pedido e nenhuma página com dados fica guardada.
- **Atualização controlada.** O nome do cache leva a versão (`papo-offline-v1`). Uma versão nova do Service Worker se
  instala sozinha, apaga os caches antigos do PAPO e passa a valer na próxima página aberta. Para os arquivos do app, a
  versão é um resumo do conteúdo de `public/` que o servidor informa em `/api/health` (`build`). Quando muda, aparece o
  aviso com "Atualizar". `PAPO_BUILD_ID`, opcional, substitui o resumo.
- **Notificações push** continuam como antes (o código de push e do toque na notificação não mudou).
- A CSP do app **não mudou**: `worker-src 'self'` e `manifest-src 'self'` já existiam. As páginas novas não têm script
  nem estilo embutido no HTML. A página mínima que o Service Worker mostra quando nem a cópia de "Sem conexão" existe
  usa a CSP mais fechada possível (`default-src 'none'`).

O `sw.js` publicado hoje no servidor oficial só cuida das notificações e não guarda nada, então, depois do deploy, não
há conteúdo antigo a limpar.

---

## 2. Arquivos criados e alterados

Nenhum arquivo foi apagado. Nada fora do necessário foi tocado: o código do app do Windows (`main.js`, `desktop/`),
`package.json`, a CSP do servidor (`papo/server/http.js`), o banco, as migrations, `site/vercel.json` e `site/config.js`
ficaram como estavam.

**Criados**

| Arquivo | Para quê |
|---|---|
| `papo/public/offline.html`, `papo/public/css/offline.css`, `papo/public/js/offline.js` | Página "Sem conexão" |
| `papo/public/instalar.html`, `papo/public/css/instalar.css`, `papo/public/js/instalar.js` | Página de instalação (Android, iPhone e iPad, Computador) |
| `papo/public/js/pwa.js` | Registro do Service Worker, convite de instalação do navegador, aviso de versão nova |
| `papo/public/img/icon-any-192.png`, `icon-any-512.png`, `apple-touch-icon.png` | Ícones comuns e do iPhone |
| `site/img/app-icon.png` | Ícone do app mostrado nos cartões de celular do site (cópia do `apple-touch-icon.png`) |
| `papo/test/pwa.test.js` | 21 testes de servidor e de lógica do PWA |
| `papo/test/e2e/pwa.e2e.mjs` | Teste em navegador real do PWA e da página `/instalar` |
| `papo/test/e2e/site-downloads.e2e.mjs` | Teste em navegador real da central de downloads do site |
| `docs/RELATORIO-PWA-DOWNLOADS.md` | Este relatório |

**Alterados**

| Arquivo | O que mudou |
|---|---|
| `papo/public/manifest.webmanifest` | Reescrito (seção 1.2); saiu a entrada do ícone SVG |
| `papo/public/sw.js` | Reescrito com as regras da seção 1.3; push e notificação iguais |
| `papo/public/index.html` | Ícone do iPhone novo e as marcações de app da Tela de Início (nome "PAPO", barra de status) |
| `papo/public/js/main.js` | Registra o Service Worker e mostra o aviso de versão nova |
| `papo/public/js/settings.js` | Grupo "Instalar o PAPO"; "· app instalado" em "Você está usando"; link para a página oficial de versões do Windows |
| `papo/public/js/auth.js` | Tela de entrada: "Veja como instalar" no celular e, sem instalador no servidor, no computador |
| `papo/public/css/app.css` | Estilo do aviso de versão nova (só tokens) |
| `papo/server/app.js` | Rota `/instalar`; `build` em `/api/health` |
| `papo/server/config.js` | Leitura de `PAPO_BUILD_ID` (só letras, números, `.`, `-`, `_`; até 64) |
| `papo/config.env.exemplo` | Explicação de `PAPO_BUILD_ID` (comentada, opcional) |
| `papo/scripts/gerar-icones.mjs` | Gera também os ícones comuns e o do iPhone |
| `papo/test/e2e/run.mjs` | Inclui os dois testes novos na regressão |
| `site/index.html` | Só a seção `#baixar` (cartões de Android e iPhone, rodapé e perguntas da central) e a pergunta "Existe aplicativo para celular?" |
| `site/css/site.css` | Estilos dos cartões de celular (as regras antigas de "em breve" saíram, porque não eram mais usadas) |
| `site/js/site.js` | Aviso de "abra no Safari" para quem está no iPhone fora do Safari |
| `docs/TESTES.md`, `docs/ARQUITETURA.md`, `docs/SEGURANCA.md`, `docs/PUBLICACAO.md` | Resultados, arquitetura, regras de segurança do PWA e passos de publicação |

Conferência do site: comparando o resumo SHA-256 de cada arquivo de `site/` antes e depois, mudaram só `index.html`,
`css/site.css` e `js/site.js`, e entrou `img/app-icon.png`. As outras 35 páginas e arquivos estão idênticos.

---

## 3. Instalação no Android

**Como funciona para a pessoa**
1. No site, "Instalar no Android" abre `/instalar` do app, já na aba Android.
2. No Chrome, quando o navegador oferece a instalação, aparece o botão **"Instalar o PAPO"**. Tocar nele abre a confirmação
   do próprio Chrome. O botão só aparece quando funciona de verdade: sem o convite do navegador, ele não existe.
3. Sem o botão, ficam os 4 passos pelo menu do Chrome (⋮ → Instalar app; em algumas versões, "Adicionar à tela inicial").
4. Outros navegadores para Android: a página avisa que a opção pode ter outro nome ou não existir, e indica o Chrome.
5. Depois de instalado: "Pronto! O PAPO foi instalado." e "Abrir o PAPO".

| Requisito | Como foi verificado | Situação |
|---|---|---|
| Critérios de instalação | O próprio navegador (Chrome 159 e Edge 159, perfil normal) respondeu **nenhum impedimento** de instalação em `/instalar` e em `/entrar`. Em janela anônima, o único impedimento é ser anônima, o que é esperado | FEITO E TESTADO (Chrome e Edge no computador) |
| Nome e ícone | O manifesto lido pelo Chrome tem nome "PAPO"; os 4 ícones e o do iPhone carregam nos tamanhos declarados; os comuns têm cantos transparentes e os "maskable" têm fundo inteiro (teste confere os pixels) | FEITO E TESTADO |
| Abrir em janela própria | `display: standalone` no manifesto, lido sem erros pelo Chrome | FEITO MAS NÃO TESTADO COMPLETAMENTE: abrir o app instalado num Android não foi feito |
| Inicialização | `start_url` `/app`: abre nas conversas com sessão, ou no login sem ela; o id do app (`/app`) foi conferido pelo Chrome | FEITO E TESTADO (no navegador do computador) |
| Navegação e login | Mesmo endereço e mesmo cookie do navegador. Sair, voltar no histórico, sessão encerrada por outro aparelho e outra pessoa entrando no mesmo navegador foram testados | FEITO E TESTADO (no navegador do computador) |
| Atualizações | Service Worker v1 → v2: instala sozinho e apaga o cache antigo; aviso "versão nova" com "Atualizar" e "Depois" | FEITO E TESTADO |
| Tamanhos de tela | `/instalar` e "Sem conexão" sem rolagem lateral em 360, 390, 430, 768, 1024, 1366, 1440 e 1920 px | FEITO E TESTADO (simulação de largura no Chrome e no Edge) |
| Num Android de verdade | Ícone na tela inicial, abertura sem barra, teclado, notificações | NÃO FOI POSSÍVEL VERIFICAR (sem aparelho; ver seção 8) |

Observação: no Android, o Chrome transforma o PWA num aplicativo de verdade (WebAPK) usando um serviço do Google, que
precisa conseguir ler o manifesto e os ícones num endereço HTTPS público. Por isso, isso só pode ser visto com o app
publicado. Quando o WebAPK não pode ser criado, o Chrome usa um atalho com o mesmo ícone.

---

## 4. Instalação no iPhone

**Como funciona para a pessoa**
1. No site, "Abrir no Safari do iPhone" abre `/instalar` do app, já na aba iPhone e iPad.
2. No Safari, os 4 passos, com os desenhos dos botões do próprio Safari: Compartilhar (quadrado com seta para cima; se não
   aparecer, tocar antes em "⋯"), **Adicionar à Tela de Início**, conferir o nome PAPO e tocar em **Adicionar**, e
   deixar ligada a opção "Abrir como App Web" se ela aparecer.
3. **Em outro navegador do iPhone** (Chrome, Firefox, Edge, Opera) **ou no navegador de dentro de um app** (Instagram,
   Facebook, WhatsApp, TikTok e outros): a página avisa para abrir no Safari e oferece "Copiar endereço". Nenhum passo do
   Chrome aparece como se valesse para o Safari. O site faz o mesmo aviso no cartão do iPhone.
4. Não existe botão "Instalar" no iPhone: o Safari não permite que um site peça a instalação. Por isso, só os passos.

**Limite honesto do botão do site:** nenhum site consegue forçar a abertura do Safari. Quem toca em "Abrir no Safari do
iPhone" dentro de outro navegador continua nele, e é por isso que a página mostra o aviso com o endereço para copiar.

| Requisito | Como foi verificado | Situação |
|---|---|---|
| Ícone | `apple-touch-icon` de 180 px, opaco (o iPhone preenche de preto o que é transparente), gerado do símbolo oficial; o teste confere o tamanho e que o canto é opaco | FEITO E TESTADO (o arquivo); a aparência na Tela de Início não foi vista |
| Nome | `apple-mobile-web-app-title` "PAPO" | FEITO E TESTADO (a marcação) |
| Abrir como app | `apple-mobile-web-app-capable` e `mobile-web-app-capable`; barra de status preta | FEITO MAS NÃO TESTADO COMPLETAMENTE (sem iPhone) |
| Área segura (entalhe e barra de gestos) | O app já usava `viewport-fit=cover` e margens `safe-area-inset` antes desta etapa. As páginas novas também usam, e `/instalar` cobre as laterais com o iPhone deitado | FEITO MAS NÃO TESTADO COMPLETAMENTE (sem iPhone) |
| Teclado | O ajuste ao teclado do app (`visualViewport` em `shell.js`) já existia e não mudou | Sem mudança nesta etapa; NÃO FOI POSSÍVEL VERIFICAR no iPhone |
| Navegação e login | Iguais ao navegador; a sessão dura 30 dias e se renova com o uso. **Atenção:** no iPhone, o app da Tela de Início pode guardar os dados separados do Safari; nesse caso, a pessoa entra na conta **uma vez dentro do app instalado** e a sessão continua dali em diante | FEITO MAS NÃO TESTADO COMPLETAMENTE (sem iPhone) |
| Atualizações | Mesmo Service Worker e mesmo aviso de versão nova | FEITO E TESTADO (no Chrome e no Edge); no Safari, NÃO FOI POSSÍVEL VERIFICAR |
| Instruções visuais | Passos com os desenhos do Safari; aviso para outros navegadores e para os navegadores de dentro de apps | FEITO E TESTADO (com a identificação de iPhone simulada no Chrome e no Edge) |
| Notificações no iPhone | O iPhone só permite notificações de sites para o app instalado na Tela de Início (iOS 16.4 ou mais novo). A página avisa para abrir sempre pelo ícone | NÃO FOI POSSÍVEL VERIFICAR |

**Importante:** o motor do Safari (WebKit) não foi usado em nenhum teste. Os testes de iPhone usam o Chrome com a
identificação de um iPhone, o que prova a lógica da página, mas não o comportamento do Safari.

---

## 5. Central de downloads do site

Só a seção `#baixar` e uma pergunta frequente mudaram. O topo, as outras seções, as outras páginas, as cores e o logo do
site ficaram como estavam.

| Parte | O que mostra | Situação |
|---|---|---|
| Windows | Continua lendo, na hora, a última versão publicada no GitHub Releases (Kaka957/papo): nome do arquivo, versão, "Windows 10 ou 11, 64 bits", tamanho e SHA-256, com o instalador e a versão portátil. Se o GitHub não responder, vira um link para a página oficial de versões, sem inventar números | FEITO E TESTADO (com uma resposta simulada do GitHub e com o GitHub fora do ar) |
| Situação na navegação da central | Android: "Pelo navegador"; iPhone: "Pelo Safari" (antes: "Em desenvolvimento"/"Em preparação") | FEITO E TESTADO |
| Cartão Android | "Disponível", 3 passos, botão "Instalar no Android" (abre `/instalar?aparelho=android` do app) e nota sobre outros navegadores. Sem Play Store | FEITO E TESTADO |
| Cartão iPhone e iPad | "Disponível", 3 passos do Safari, botão "Abrir no Safari do iPhone" (abre `/instalar?aparelho=iphone`), aviso para outros navegadores do iPhone. Sem App Store | FEITO E TESTADO |
| Rodapé dos cartões | Ícone do app com o nome PAPO, o endereço oficial do app escrito por extenso e o aviso "não está na Play Store nem na App Store" | FEITO E TESTADO |
| Perguntas frequentes | Novas: "Como instalo no celular?" e "O PAPO no celular se atualiza sozinho?". "Existe aplicativo para celular?" agora responde "Sim, sem loja de aplicativos." | FEITO E TESTADO |
| Larguras | 360, 390, 430, 768, 1024, 1366, 1440 e 1920 px sem rolagem lateral; nenhum erro de JavaScript nem de CSP (com os cabeçalhos reais de `site/vercel.json`) | FEITO E TESTADO |
| Links | Âncoras internas existem; os botões levam ao endereço do app de `site/config.js` (`appUrl`); imagens carregam | FEITO E TESTADO |

Conferência do Windows feita **uma vez, à mão, só leitura** (API pública do GitHub): a release v2.1.0 está publicada
(Latest, não rascunho, de 21/12/2026) com `Papo-Setup-2.1.0.exe` (100.526.396 bytes, 95,9 MB, SHA-256
`bd1e2e2d5b64c38a583e32d2a7c6f2dbf89e6c66dbc9423017d41cc4779ff951`), `Papo-portatil-2.1.0.exe` (92.569.111 bytes,
88,3 MB, SHA-256 `9fee9824b69cfe430a0a8d90f7601773d055f3de31d90fc709b8f97396d8c3f1`) e `latest.yml`. Os arquivos de
`dist/` desta máquina têm exatamente esses SHA-256. O link da central é real e não foi inventado nenhum número.

**Logo do site (corrigido na preparação do lançamento):** `site/img/logo.svg` e `icon-192.png` passaram a ser o símbolo
oficial, igual ao do app (teste em `pwa.test.js`). As cores gerais do site e as capturas de tela da apresentação continuam
as anteriores; refazê-las é uma melhoria futura. Ver [LANCAMENTO.md](LANCAMENTO.md).

---

## 6. Situação do instalador Windows

| Item | O que foi visto | Situação |
|---|---|---|
| Instalador oficial publicado | **Existe:** v2.1.0 no GitHub Releases (seção 5). A central aponta para ele | FEITO E TESTADO |
| Sistema de atualização automática | **Não foi alterado.** Continua no GitHub Releases (`https://github.com/Kaka957/papo/releases/latest/download`) | Sem mudança |
| Instalador de teste local | Gerado com `--publish never` numa pasta temporária **fora do projeto** (nunca em `dist/`), com a configuração oficial. `dist/` e `app-config.json` foram conferidos depois, por SHA-1, e estão intactos | FEITO E TESTADO |
| O que foi gerado | `Papo-Setup-2.1.0.exe` (121.970.513 bytes), `Papo-portatil-2.1.0.exe` (110.949.948 bytes), `.blockmap`, `latest.yml` e a pasta `win-unpacked` | — |
| Nome, versão e ícone | Propriedades do arquivo: produto "Papo", versão 2.1.0, empresa "Papo". Ícone extraído do `Papo.exe` e do instalador: o símbolo novo, azul, sobre grafite | FEITO E TESTADO |
| Conteúdo | `app.asar` com `main.js`, `package.json` (2.1.0), `app-config.json` (endereço de atualização oficial), ícone e `desktop/` com as páginas; **nenhum arquivo de teste**; só a dependência de atualização. O instalador contém o mesmo `app.asar` | FEITO E TESTADO |
| Abre? | O `Papo.exe` empacotado foi aberto contra um servidor de teste local, com perfil temporário e atualização desligada: abre a tela de entrada, nome Papo, versão 2.1.0, login funciona, e não mostra "Veja como instalar" (que é só do navegador). Perfil temporário apagado e nenhum `Papo.exe` deixado aberto | FEITO E TESTADO |
| Executar o instalador NSIS | **Não executado**: instalaria por cima do PAPO que está instalado nesta máquina (`%LOCALAPPDATA%\Programs\Papo`). Numa etapa anterior, o instalador foi testado em silêncio (instalar, abrir, desinstalar) | FEITO MAS NÃO TESTADO COMPLETAMENTE |
| Assinatura digital | **Não assinado** (igual à 2.1.0 publicada). O Windows SmartScreen pode avisar; o site já explica | Depende de certificado |

**Por que o instalador de teste é maior que o publicado:** o código atual usa o Electron 45.8.2; a 2.1.0 publicada foi
gerada com o Electron 37. O de teste também usa o número 2.1.0, que já está publicado. **Ele não deve ser distribuído:**
com o mesmo número, a atualização automática não o oferece a ninguém. A próxima versão precisa de um número maior
(por exemplo, 2.2.0), escolhido pela equipe. Lembrete de `docs/DESKTOP.md`: a 2.1.0 publicada foi gerada sem endereço
de atualização, então quem a tem precisa instalar a próxima manualmente uma vez.

O instalador de teste está só na pasta temporária desta sessão
(`C:\Users\CAIXA 2\AppData\Local\Temp\claude\s\415609441334\scratchpad\e13\instalador-teste`), que pode ser apagada.

---

## 7. Testes executados e resultados

Máquina: Windows 10 (build 19045), Node 24, Chrome 159, Edge 159, Electron 45.8.2. Todos os testes rodam contra um PAPO
temporário local, com PostgreSQL embutido e descartável. Nenhum teste acessou o servidor oficial nem o site publicado.

### 7.1 Resultados

| Conjunto | Resultado | Tipo de teste |
|---|---|---|
| Servidor (`cd papo && npm test`) | **358/358**, com os 21 novos de `pwa.test.js` | Automático, com PostgreSQL de verdade, descartável |
| Navegador, Chrome 159: regressão completa, 26 arquivos (`cd papo && npm run test:e2e`) | **1124/1124** verificações: os 24 arquivos que já existiam (1018, o mesmo número da Etapa 12), `pwa.e2e.mjs` (81) e `site-downloads.e2e.mjs` (25) | Real (navegador de verdade); celulares simulados |
| Navegador, Edge 159: Friend-PC, PWA e central de downloads | **123/123 · 81/81 · 25/25** | Real; celulares simulados |
| App do Windows: unidade (`npm test` na raiz) | **33/33** | Automático |
| App do Windows em Electron real: atividade automática, compartilhar tela, Friend-PC | **22/22 · 20/20 · 21/21** | Real, contra servidor local |
| `Papo.exe` empacotado de teste (seção 6) | abre; nome, versão e ícone certos; login funciona | Real, contra servidor local |
| `desktop.e2e.mjs` (abre o app no servidor oficial) | não rodado nesta etapa; deu 13/13 numa execução autorizada à parte, no mesmo dia, antes desta etapa | — |
| Volta da internet na página "Sem conexão" | 10 s no Chrome e 10,5 s no Edge (o teste aceita até 25 s) | Real; a falta de internet é simulada pelo navegador |

Durante a etapa, a regressão completa falhou duas vezes no teste novo do PWA, por um limite do servidor de teste (seção 9).
Os números acima são da execução seguinte, completa, com a correção. Nenhum teste foi desligado ou afrouxado.

### 7.2 O que os testes novos conferem

**`pwa.test.js` (21 testes, servidor e lógica):** manifesto (nome, id, escopo, cores da identidade, ícones e propósitos);
pixels dos ícones (cantos transparentes nos comuns, fundo inteiro nos "maskable", iPhone opaco); o Service Worker
executado isolado, com cache e rede falsos: cache só dos 6 arquivos, nunca responde por `/api/`, `/files/`,
`/downloads/`, POST, outros endereços nem pelo app do Windows; páginas da rede e "Sem conexão" só quando a rede falha;
caches antigos apagados ao ativar; página mínima com CSP fechada; `/instalar` e `/offline.html` com a CSP do app e sem
script embutido; tipos de `sw.js` e do manifesto; `build` em `/api/health` e `PAPO_BUILD_ID` filtrado.

**`pwa.e2e.mjs` (navegador real, Chrome e Edge):** Service Worker ativo e controlando a página; manifesto sem erros para o
navegador; critérios de instalação do próprio navegador sem impedimentos (perfil normal, em `/instalar` e `/entrar`); id `/app`; ícones;
cache com só os arquivos da página "Sem conexão"; nenhuma resposta da API vinda do Service Worker; sem internet: página
"Sem conexão" sem dados, "Tentar de novo" e volta sozinha quando a internet volta; sair, voltar no histórico, sair e
ficar sem internet, fila e rascunhos apagados, outra pessoa no mesmo navegador sem ver nada da anterior; sessão
encerrada por outro aparelho volta para "Entrar" e a API responde 401; aviso de versão nova (cabe em 360 e 390 px,
"Depois" não insiste, não recarrega sozinho, "Atualizar"); Service Worker v1 → v2 por um servidor de teste que entrega
um `sw.js` alterado; `/instalar` com identificação de Android (com e sem convite do navegador), iPhone no Safari, iPhone
no Chrome e no Instagram, computador; `?aparelho=`; tela de entrada no celular e no computador; grupo das
Configurações; link do Windows nas Configurações; 8 larguras; nenhum erro de JavaScript.

**`site-downloads.e2e.mjs` (navegador real, Chrome e Edge):** a pasta `site/` servida com os cabeçalhos de `site/vercel.json`; API do
GitHub trocada por uma resposta de teste (e depois por uma falha); bloco do Windows, situações da navegação, cartões,
botões, âncoras, endereço do app, imagens, perguntas, clique em "Instalar no Android" abrindo `/instalar` na aba certa,
aviso do Android, aviso do iPhone fora do Safari, 8 larguras, nenhum erro de JavaScript nem de CSP.

### 7.3 Separação entre real, simulado e não feito

| Tipo | O quê |
|---|---|
| **Real, automático** | Chrome 159 e Edge 159 no Windows, com o app e o site rodando localmente; Electron real (app do Windows pelo código-fonte e pelo `Papo.exe` empacotado de teste); critérios de instalação calculados pelo próprio Chrome e pelo próprio Edge |
| **Simulado** | Celulares: largura de tela e identificação (Android, iPhone no Safari, iPhone no Chrome e no Instagram) dentro do Chrome e do Edge. O convite de instalação do Android foi um evento sintético. A resposta da API do GitHub no teste do site. Sem internet: modo offline do navegador |
| **Não feito** | Nenhum celular físico; nenhum Safari ou WebKit; instalação real do PWA no sistema (o Chrome criaria atalhos no Windows desta máquina); o modo "app instalado" (`display-mode: standalone`) não pôde ser emulado nestas versões do Chrome e do Edge, e o teste avisa em vez de fingir que passou |

---

## 8. Testes em aparelho físico que não foram feitos

Nenhum. Antes de anunciar, com o app publicado em HTTPS, faça pelo menos:

**Android (Chrome atualizado, de preferência dois aparelhos de marcas diferentes)**
1. Abrir o site → "Instalar no Android" → aparece "Instalar o PAPO"? Instalar.
2. Ícone e nome "PAPO" na tela inicial e na lista de apps; o ícone não pode ficar cortado nem com borda branca.
3. Abrir pelo ícone: sem barra do navegador, entra no login ou nas conversas.
4. Entrar, mandar mensagem, abrir uma conversa pelo teclado (o campo não pode ficar escondido), entrar numa chamada.
5. Sair da conta e voltar pelo botão "voltar" do Android: não pode aparecer nada da conta.
6. Modo avião: aparece "Sem conexão"; desligar o modo avião: volta sozinho.
7. Publicar uma mudança pequena no app: aparece "Uma versão nova do PAPO está disponível"?
8. Notificações com o app fechado.

**iPhone (Safari, iOS 16.4 ou mais novo; de preferência um com entalhe ou Dynamic Island)**
1. Abrir o site no Safari → "Abrir no Safari do iPhone" → seguir os passos → Adicionar.
2. Ícone e nome "PAPO" na Tela de Início.
3. Abrir pelo ícone: tela cheia, nada escondido atrás do entalhe nem da barra de gestos (de pé e deitado).
4. Entrar (o iPhone pode pedir o login de novo dentro do app instalado), conversar, teclado, chamada.
5. Fechar o app de verdade e abrir de novo: continua com a sessão?
6. Sair da conta: nada da conta aparece ao voltar.
7. Modo avião e volta; aviso de versão nova; notificações.
8. Abrir o site pelo Chrome do iPhone e pelo Instagram: aparece o aviso de "abrir no Safari"?

**Windows**
- Instalar a próxima versão com o instalador NSIS num computador de teste (ou numa máquina virtual), abrir, conferir
  nome, ícone e versão, e desinstalar.

---

## 9. Problemas encontrados

**Corrigidos durante a etapa**

| Problema | Correção |
|---|---|
| Os sinais "⋮" e "⋯" (menus do Chrome e do Safari) apareciam como traços na fonte do site | Trocados por desenhos SVG; nas perguntas, o texto diz "menu de três pontinhos" |
| O aviso de versão nova cobria botões do topo no computador | Passou para o pé da tela, acima da área segura |
| A página mínima do Service Worker usava estilo embutido (exigiria `'unsafe-inline'`) | Estilo removido; CSP `default-src 'none'` |
| O recurso de pré-carregamento de navegação podia baixar duas vezes um arquivo de `/downloads/` | Recurso não usado |
| Nos testes, a volta da internet demorava cerca de 20 s, porque o Chrome do teste não avisa "online" | A página "Sem conexão" testa o servidor antes de recarregar e confere a cada 10 s enquanto está visível (medido depois: 10 s no Chrome e 10,5 s no Edge) |
| Os botões de Android e iPhone do site abriam a aba do aparelho detectado (no computador, a aba Computador) | `?aparelho=android` ou `iphone` abre a aba certa |
| `/instalar` com o iPhone deitado: as laterais não respeitavam o entalhe | Margens `safe-area-inset` nas laterais |
| No servidor oficial, as Configurações diziam "Ainda não há instalador publicado neste servidor", embora a 2.1.0 esteja publicada no GitHub | Link para a página oficial de versões |
| Duas verificações do teste novo eram fixas como "passou" (havia uma espera antes, mas a condição não era explícita) | Trocadas por condições de verdade |
| Na regressão completa, o teste novo do PWA falhou duas vezes em "sessão encerrada em outro aparelho" (rodando sozinho, passava). Uma rodada com registro de cada login mostrou a causa: **429, "Muitas tentativas de login"**. A suíte inteira leva uns 13 minutos e todos os arquivos dividem o mesmo servidor e o mesmo IP (`127.0.0.1`); os 9 logins dos arquivos anteriores mais os 2 deste passavam do limite de 10 por IP em 15 minutos. Era o limite contra força bruta funcionando, não um defeito do app | No teste, cada pessoa e o "outro aparelho" passam a ter o próprio IP, como aparelhos de verdade (o servidor de teste já confia no cabeçalho de IP, como nos testes do servidor). O limite de login continua coberto pelos testes do servidor e não foi alterado |

**Encontrados e não corrigidos (já existiam; fora do escopo)**

| Problema | Efeito | Sugestão |
|---|---|---|
| No app do Windows empacotado, "Você está usando" não mostra o número da versão: `settings.js` procura `papo-desktop/` na identificação, mas o app empacotado se identifica como `Papo/2.1.0` | Só falta o número na tela; nada quebra | Aceitar os dois formatos na expressão (`Papo\/` ou `papo-desktop\/`) |
| O app não tem link de volta para o site institucional | A navegação site → app e central → app existe; app → site, não | Depende do domínio final do site; acrescentar depois |
| `/files/` usa `Cache-Control: private, immutable` | Imagens podem ficar no cache do próprio navegador da pessoa (não no Service Worker, e não em caches compartilhados, por causa do `private`) | Avaliar `no-store` para anexos de conversa, se a equipe preferir |
| Pastas temporárias de testes em `%TEMP%` (`papo-test-…`, `papo-tela-e2e-…`, `papo-atividade-e2e-…` e outras), de várias sessões desde 8/12; uma delas, `papo-test-XXJaQb` (51 MB), foi deixada por uma rodada de testes desta etapa que a sessão interrompeu no meio | Só ocupam espaço em disco (algumas têm mais de 200 MB) | Podem ser apagadas; nada foi apagado sem autorização |

---

## 10. O que depende de domínio, HTTPS, hospedagem, certificados ou configuração de produção

| Item | Depende de | Situação hoje |
|---|---|---|
| Instalar no celular | HTTPS no endereço do app (os navegadores só instalam PWAs em HTTPS) | O Render já serve `https://papo-api-u1wu.onrender.com` em HTTPS |
| Endereço do app instalado | O PWA fica preso ao endereço (origem) em que foi instalado | **Se o app mudar para um domínio próprio** (por exemplo, `app.papo.com.br`), quem instalou pelo endereço do Render precisa instalar de novo. Ideal: decidir o domínio final **antes** de divulgar a instalação no celular |
| Botões do site | `appUrl` em `site/config.js` | Aponta para o endereço do Render; trocar ali se o domínio mudar |
| Central do Windows | API pública do GitHub e a release Latest de Kaka957/papo | Funciona hoje; `site/vercel.json` já permite `https://api.github.com` |
| WebAPK no Android | App publicado num endereço HTTPS público | Só depois do deploy |
| Aviso de versão nova | Nada (o servidor calcula sozinho); `PAPO_BUILD_ID` opcional | Pronto |
| Servidor dormindo (plano gratuito do Render) | Plano de hospedagem | O primeiro acesso depois de 15 minutos parado pode levar cerca de 1 minuto, no app instalado como no navegador. O Service Worker não muda isso: a página fica carregando, e "Sem conexão" só aparece quando a rede falha de vez |
| Assinatura do instalador Windows | Certificado de assinatura de código | Sem certificado (igual à 2.1.0) |
| Notificações no iPhone | App instalado na Tela de Início e chaves de push configuradas no servidor | Igual a antes desta etapa |

---

## 11. Passos para colocar no ar

Nada disto foi feito. Cada passo precisa de autorização da equipe.

1. **Revisar e fazer commit** desta etapa (e das anteriores, que também estão sem commit) na branch `atualizacao-final-papo`.
2. **Decidir o domínio final do app**, antes de divulgar a instalação no celular (seção 10).
3. **Deploy do app** (Render): é um deploy comum, sem migration nova e sem variável obrigatória nova. Depois, conferir:
   `/manifest.webmanifest`, `/sw.js`, `/instalar`, `/offline.html` respondendo, e `/api/health` com `build`.
4. **Deploy do site** (Vercel): conferir a central de downloads com a release real do GitHub e os botões levando a
   `<appUrl>/instalar`.
5. **Testes em aparelho físico** da seção 8, com o app já publicado.
6. **Recomendado:** trocar o logo do topo do site pelo símbolo oficial.
7. **Windows (quando a equipe quiser publicar o código novo do app do Windows):** escolher um número maior que 2.1.0,
   gerar o instalador com `npm run dist`, testar a instalação num computador de teste e publicar no GitHub Releases o
   instalador, o `latest.yml` e o `.blockmap`. A central do site passa a mostrar a versão nova sozinha. Quem tem a 2.1.0
   instala essa próxima manualmente uma vez.

---

## 12. Confirmação de que nada foi publicado

- **Nenhum commit e nenhum push.** O último commit continua `f93c9be`; tudo está como alterações locais.
- **Nenhum deploy** do app ou do site; **nenhuma configuração de produção** alterada.
- **Nenhuma release** criada e **nenhum instalador** enviado para lugar algum. O instalador de teste está só numa pasta
  temporária fora do projeto; `dist/` está intacta (conferida por SHA-1).
- **Nenhum banco de produção** acessado; nenhuma migration executada fora dos bancos de teste descartáveis.
- **Nenhuma regra, preço ou pagamento do PAPO Plus** alterado.
- **Nenhuma dependência nova** (o PWA usa só o que o navegador já tem).
- **Nenhum comando Git destrutivo**; nenhum arquivo ou trabalho anterior apagado.
- **Acesso externo nesta etapa:** uma consulta de leitura à API pública do GitHub, para conferir a release 2.1.0.
