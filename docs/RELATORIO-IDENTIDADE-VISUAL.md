# Relatório da Etapa 12: reconstrução da identidade visual do PAPO

Data: 29/12/2026. Branch `atualizacao-final-papo`, sem commit, sem push, sem deploy, sem instalador novo.
O guia da marca que resultou desta etapa está em `docs/IDENTIDADE-VISUAL.md`; o inventário de recursos de terceiros, em
`docs/ATIVOS-DE-TERCEIROS.md`.

Legenda usada nas tabelas:
- **FEITO E TESTADO**: alterado e conferido por teste automático e por captura de tela.
- **FEITO MAS NÃO TESTADO COMPLETAMENTE**: alterado, mas falta alguma conferência (indicada).
- **PENDENTE**: não foi feito nesta etapa.
- **NÃO FOI POSSÍVEL VERIFICAR**: depende de algo que não está ao alcance daqui (por exemplo, busca jurídica).

---

## 1. Problemas apontados na auditoria de originalidade

| Código | Problema encontrado | Risco | O que foi feito | Situação |
|---|---|---|---|---|
| A1 | Cor do logo `#6b62f6`, muito próxima da cor de marca de outro aplicativo de conversa | Alto | Marca passou para o azul `#2a6af5` (gradiente `#6aaeff` → `#2a6af5` → `#1b50cc`). O roxo saiu do aplicativo, do Desktop, dos e-mails e dos emojis do Plus. Um teste recusa o roxo antigo em qualquer arquivo do app | FEITO E TESTADO |
| A2 | Símbolo: figura branca com rosto dentro de um quadrado arredondado | Alto | Símbolo novo "Balão-P", sem rosto e sem personagem (seções 2 e 3) | FEITO E TESTADO |
| A3 | Avatares padrão eram o próprio logo sobre fundos coloridos | Alto | Cinco padrões geométricos novos, cada um com cor e desenho próprios | FEITO E TESTADO |
| A4 | Sinais de presença em lua, círculo com traço e anel vazado | Alto | Família nova: círculo, pausa, quadrado arredondado e traço | FEITO E TESTADO |
| A5 | Composição da tela principal muito parecida (faixa de servidores, lista, conversa, membros) | Alto | Coluna de servidores virou uma **doca** recuada com o seu avatar e os controles de áudio no pé; seleção por traço **debaixo** do ícone; lateral, grupos de membros, conversa e chamada redesenhados (seção 4). A divisão em colunas continua, porque é a função do produto | FEITO E TESTADO (o risco que sobra está na seção 12) |
| M1 | Configurações em tela cheia com X dentro de um círculo e "ESC" embaixo | Médio | Janela grande centrada, com barra de título própria (ícone, "Configurações / seção", tecla Esc e Fechar). Clicar fora fecha. No celular, tela cheia | FEITO E TESTADO |
| M2 | Cartão de perfil com banner, avatar sobreposto e balão de pensamento | Médio | Cartão de visita: banner baixo, avatar ao lado do nome sem sobrepor, status numa etiqueta (sem balão) | FEITO E TESTADO |
| M3 | Amigos: abas soltas e coluna lateral "Ativo agora" | Médio | Controle segmentado (Online, Todos, Pendentes, Bloqueados), "Adicionar amigo" à parte e faixa "Acontecendo agora" no alto da lista | FEITO E TESTADO |
| M4 | Textos com cara de tradução ("Que bom te ver", "Bem-vindo(a) a #geral! Este é o começo do canal", "Tudo tranquilo por aqui…") | Médio | Textos reescritos em português do Brasil (seção 4.7) | FEITO E TESTADO |
| M5 | Documentação chamando o PAPO de "Discord 2.0" | Médio | Documentação corrigida; um teste recusa a expressão nos documentos | FEITO E TESTADO |

---

## 2. Três conceitos de símbolo

Os três foram desenhados do zero, sem rosto, nos azuis da paleta nova, e comparados lado a lado em 16, 24, 32, 48, 96
e 160 px, sobre grafite, sobre branco e sobre azul, e como ícone de aplicativo. Prancha:
`docs/identidade/conceitos-do-simbolo.png`.

### Conceito A: "Balão-P"
A letra **P** desenhada como um **balão de fala**: a perna do P é a ponta do balão e o miolo vazado é o "o" de "papo".
- **A favor:** liga direto ao nome; diz "conversa" sem precisar de rosto; uma forma só, que funciona em uma cor; o miolo
  continua aberto em 16 px (medido em teste).
- **Contra:** "P" dentro de balão é uma ideia que outras marcas também já usaram; lembra de leve um marcador de mapa;
  branco sobre placa azul quadrada pode lembrar a placa de estacionamento.

### Conceito B: "Eco"
Um ponto (quem fala) com duas ondas de voz.
- **A favor:** fala de voz e chamada; muito simples.
- **Contra:** é praticamente o desenho universal de "som", "Wi-Fi" ou "transmitir". Se confundiria com os ícones de
  volume do próprio aplicativo, não tem ligação com o nome e seria difícil de proteger como marca, por ser genérico.

### Conceito C: "Aspas"
Duas gotas em forma de aspas de abertura, como duas falas.
- **A favor:** remete a citação e diálogo; tem personalidade tipográfica.
- **Contra:** aspas são um sinal tipográfico comum, usado por muitos sites de citações e blogs. Em 16 px as duas gotas
  quase se juntam e viram um borrão, e o desenho também pode ser lido como "66".

### Comparação

| Critério | A · Balão-P | B · Eco | C · Aspas |
|---|---|---|---|
| Distância de outros aplicativos de conversa | Boa | Boa | Boa |
| Distância de ícones genéricos | Boa | **Fraca** (ícone de som) | Média (sinal tipográfico) |
| Ligação com o nome "Papo" | **Forte** (P + "o" + balão) | Nenhuma | Fraca |
| Legível em 16 px | **Sim** (medido) | Sim | Fraca |
| Funciona em uma cor | Sim | Sim | Sim |
| Potencial de registro como marca | Médio a bom (precisa de busca) | Fraco | Fraco |

---

## 3. Conceito escolhido: "Balão-P"

Escolhido o **Conceito A**, porque é o único dos três que:
1. carrega o nome (P de Papo, com o "o" no miolo) e a função (balão de fala) numa forma só, sem rosto;
2. continua legível em 16 px, tamanho de favicon e da barra de tarefas. O teste
   `papo/test/e2e/identidade.e2e.mjs` desenha o símbolo em 16, 24, 32 e 64 px e confere que o miolo fica vazado e que o
   anel e a perna aparecem;
3. não se confunde com os ícones do próprio aplicativo (ao contrário do "Eco").

Cuidados tomados contra os pontos fracos:
- **Placa de estacionamento:** o ícone de aplicativo usa o símbolo azul sobre placa **grafite**, nunca o P branco sobre
  quadrado azul. O guia registra essa regra.
- **Marcas parecidas no mercado:** não foi feita busca de anterioridade (é jurídica e externa). Ver seções 11 e 12.

Onde o símbolo novo foi aplicado: aba do navegador, tela de entrada, botão "Início" da doca, ícones do PWA (192 e
512), ícone do Windows e do instalador (`build/icon.ico` com 16 a 256 px, `build/icon.png`) e páginas do Desktop
("Conectando ao Papo" e "Não foi possível conectar"). Os e-mails não levam o símbolo, mas passaram a usar as cores
novas. Uma prancha com todos os tamanhos e os três temas está em `docs/identidade/marca-e-avatares.png`.

---

## 4. Alterações feitas

### 4.1 Logo e ícones (§3 do pedido)
- Traçado único do símbolo em `papo/scripts/gerar-imagens.js` (`MARK`), que gera `logo.svg`, `logo-white.svg` e a
  cópia do Desktop.
- Gerador novo `papo/scripts/gerar-icones.mjs` (sem dependência nova; usa o Chrome que os testes já usam): PNGs do PWA,
  `build/icon.png` e `build/icon.ico`. Abaixo de 24 px o símbolo cresce dentro da placa para continuar legível. Ele
  não gera instalador e não escreve em `dist/` (um teste confere).

### 4.2 Avatares padrão (§4)
Cinco padrões geométricos: Horizonte (azul), Facetas (grafite), Correnteza (verde-azulado), Mosaico (âmbar) e Losango
(rosa). Cada um tem cor **e** desenho próprios, então dois vizinhos se distinguem até em escala de cinza (prancha). Em
24 px a menor distância de cor média entre dois deles é 79 (o teste pede pelo menos 40). Fotos enviadas pelas pessoas
não mudam.

### 4.3 Presença (§5)
| Estado | Antes | Depois |
|---|---|---|
| Online | círculo verde | círculo cheio verde |
| Ausente | lua âmbar | círculo âmbar com duas barras vazadas (pausa) |
| Não perturbe | círculo vermelho com traço | quadrado arredondado vermelho |
| Invisível / Offline | anel cinza | traço horizontal cinza |

As formas são máscaras (`--sig-*` em `components.css`) e a cor vem dos tokens, então a forma não depende da cor. O
contraste das quatro cores sobre a doca foi medido nos três temas: no pior caso (tema Claro) fica entre 3,73:1 e
4,8:1, acima do mínimo de 3:1 para sinais gráficos.

### 4.4 Tela principal (§6)
- **Doca:** a faixa de servidores virou um cartão recuado, irmão do palco. Servidores rolam em cima. No pé ficam o
  trilho com microfone, fone e engrenagem, e por último o seu avatar, que abre o painel de status, perfil e
  configurações (o painel abre para a direita).
- **Seleção:** traço azul **debaixo** do ícone, mais anel azul. Ponto = não lido; traço curto = passar o mouse. A
  pílula à esquerda saiu.
- **Lateral:** miniatura do servidor antes do nome; categorias em caixa normal com a seta **depois** do nome; ponto de
  não lido no fim da linha do canal.
- **Grupos de membros:** "Online" + contador numa etiqueta, no lugar de "ONLINE — 3". Dono do servidor com **chave**
  (a coroa fica para a administração do Papo).
- **Chamada:** barra de controles flutuante (cartão com sombra), botões em quadrado arredondado e "desconectar" como
  pílula vermelha. Cartão "Na chamada" com filete verde no pé da lateral (âmbar enquanto conecta, vermelho se falhar).

### 4.5 Telas (§7)
- **Configurações** (do usuário e do servidor): janela grande centrada sobre a tela escurecida, com barra de título
  própria (ícone, "Configurações / seção aberta", tecla Esc e botão Fechar). Clicar fora ou apertar Esc fecha. No
  celular, tela cheia com Fechar na barra. As duas telas usam a mesma peça (`settingsShell` em `ui.js`).
- **Perfil:** sem balão de pensamento; o status personalizado vira uma etiqueta. O avatar fica abaixo do banner, ao lado
  do nome, sem sobrepor. "Servidores em comum" ganha um contador ao lado do título.
- **Amigos:** controle segmentado com as quatro listas, "Adicionar amigo" à parte e a faixa "Acontecendo agora" no alto
  (sem a coluna lateral). Sem atividade, a faixa fica discreta, numa linha.

### 4.6 Revisão dos demais elementos (§9)
| Elemento | Antes | Depois |
|---|---|---|
| Divisor de novas mensagens | linha com etiqueta vermelha "NOVAS" à direita | etiqueta azul "Novas mensagens" no centro, com filetes dos dois lados |
| Mensagem que menciona você | fundo âmbar com barra à esquerda | faixa azul suave com filetes em cima e embaixo |
| Resposta | linha curva em "L" ligando à mensagem respondida | barra de citação reta e curta |
| Aviso de entrada no servidor | seta verde | selo redondo com ícone de pessoa |
| Menus | ícone à direita; primeiro item em azul | ícone à esquerda; passar o mouse = cinza neutro; foco do teclado = azul suave com anel |
| Rótulos de campo e títulos de seção | CAIXA ALTA ("NOME DE USUÁRIO", "STATUS") | caixa normal ("Nome de usuário", "Status") em formulários, janelas, painel do usuário, emojis, atalhos, busca e configurações |
| Campo de mensagem | "Conversar em #geral" | "Escreva em #geral" |

Ficaram como estavam, por não terem semelhança relevante: cabeçalhos de tabela e etiquetas curtas ("DONO", "AO VIVO",
"PAPO PLUS"), janelas de confirmação, avisos (toasts), busca e central de denúncias. Só herdaram as cores novas e os rótulos em
caixa normal.

### 4.7 Textos (§8)
| Onde | Antes | Depois |
|---|---|---|
| Tela de entrada | "Que bom te ver" | "De volta ao papo" / "Entre com o seu usuário para retomar as conversas de onde parou." |
| Começo de um canal | "Bem-vindo(a) a #geral!" / "Este é o começo do canal #geral." | "Canal de texto" (em azul) / "Aqui começa o #geral" / "Tudo o que for conversado aqui fica guardado a partir desta linha. Que tal puxar o primeiro assunto?" |
| Começo de um canal privado | "Bem-vindo(a) a #cofre!" / "Este é o começo do canal privado #cofre. Só quem foi liberado vê o que é conversado aqui." | "Canal privado" / "Este canal privado só aparece para quem foi liberado. Tudo fica guardado a partir desta linha." |
| Começo de uma conversa | "Este é o começo do seu histórico de mensagens diretas com @fulano." | "Aqui começa a sua conversa com @fulano. O que vocês mandarem fica guardado a partir daqui." |
| Avisos de entrada | "chegou. Diga oi!", "Que bom te ver, …!", "entrou no servidor.", "Abram espaço: … está aqui!", "acabou de puxar uma cadeira." | "acabou de puxar uma cadeira." (só uma vez), "chegou na roda.", "entrou no papo.", "Tem gente nova por aqui: …", "já está na conversa." |
| Amigos | "Ativo agora" / "Tudo tranquilo por aqui…" | "Acontecendo agora" / "Nada rolando agora. Quando um amigo estiver jogando, ouvindo música ou numa chamada de voz, aparece aqui." |
| Cartão de voz | "Voz conectada" | "Na chamada" |

### 4.8 Papo Plus (§10)
- Os 22 emojis do Plus trocaram o lilás e o violeta da marca antiga pelos azuis da paleta, e os traços do rosto passaram
  de violeta escuro para azul-marinho. Desenhos, nomes, animações e quantidade são os mesmos (um teste confere os 22
  nomes e a ausência das cores antigas). O troféu trocou o roxo da base pelo azul.
- As telas do Plus já usavam azul e grafite; herdaram o gradiente novo da marca e os rótulos em caixa normal.
- **Não mudaram** preços, regras de assinatura, permissões, benefícios nem a lógica de pagamento. Nenhum arquivo do
  servidor ligado ao Plus foi alterado nesta etapa (`papo/server/plus.js`, rotas e banco de dados ficaram como
  estavam; ver a seção 5).

### 4.9 Documentação (§11)
- `docs/IDENTIDADE-VISUAL.md` (novo): guia da marca com conceito, logo, paleta, tipografia, avatares, presença,
  ícones, componentes, temas, uso correto e uso incorreto.
- `docs/ATIVOS-DE-TERCEIROS.md` (novo): inventário de recursos de terceiros e licenças.
- `docs/REDESIGN.md`, `docs/CANAIS-AVANCADOS.md`, `docs/DESIGN-SYSTEM.md`: tiradas as referências a "Discord 2.0" e ao
  visual de outro aplicativo; o PAPO é descrito como produto independente; o DESIGN-SYSTEM foi atualizado para os
  componentes novos.

### 4.10 O que não mudou (§13)
Nenhum contrato de API, regra de negócio, permissão, limite ou estrutura do banco foi alterado. Nenhuma dependência
foi adicionada. A única mudança no servidor é a paleta dos e-mails (`papo/server/mailer.js`: fundo, texto e botão nas
cores novas). Os identificadores usados pelos testes (`data-testid`) foram mantidos.

---

## 5. Arquivos modificados nesta etapa

Levantamento feito no fim da etapa: todos os arquivos com data de modificação posterior ao início da Etapa 12 (fora
`node_modules/`, `.git/` e `dist/`). Nada em `site/`.

**Criados nesta etapa**
- Documentação: `docs/IDENTIDADE-VISUAL.md`, `docs/ATIVOS-DE-TERCEIROS.md`, `docs/RELATORIO-IDENTIDADE-VISUAL.md`
  (este) e `docs/identidade/` (14 pranchas: 11 de antes × depois, conceitos do símbolo, marca e avatares, emojis do
  Plus).
- Gerador: `papo/scripts/gerar-icones.mjs`.
- Testes: `papo/test/identidade-visual.test.js` e `papo/test/e2e/identidade.e2e.mjs`.

**Regenerados (imagens)**
- Símbolo: `papo/public/img/logo.svg`, `papo/public/img/logo-white.svg`, `desktop/pages/logo.svg`.
- Ícones: `papo/public/img/icon-192.png`, `papo/public/img/icon-512.png`, `build/icon.png`, `build/icon.ico`.
- Avatares: `papo/public/img/avatar-0.svg` a `avatar-4.svg`.
- Emojis do Plus: os 22 arquivos de `papo/public/emoji/plus/` foram regravados pelo gerador. Mudaram de cor os que
  usavam lilás ou violeta, e o troféu trocou o roxo da base pelo azul; coração, coroa, estrela, fogo e "ok" saíram
  iguais.

**Editados (já existiam)**
- Estilos: `papo/public/css/tokens.css` (e a cópia idêntica `desktop/pages/css/tokens.css`),
  `papo/public/css/components.css`, `papo/public/css/app.css`, `desktop/pages/pages.css`.
- Interface: `papo/public/js/layout.js`, `userPanel.js`, `profile.js`, `friends.js`, `chat.js`, `settings.js`,
  `serverSettings.js`, `ui.js`, `auth.js`, `voice.js`, `icons.js` (ícone `key`) e `activity.js` (só um comentário).
- Gerador: `papo/scripts/gerar-imagens.js`.
- Servidor: `papo/server/mailer.js` (só as cores do modelo de e-mail).
- Testes: `papo/test/design-tokens.test.js`; `papo/test/e2e/run.mjs` (inclui o teste novo), `frames.e2e.mjs`,
  `social.e2e.mjs`, `perfis.e2e.mjs`, `redesign.e2e.mjs`; `desktop/test/desktop.e2e.mjs` (aceita o título novo da tela
  de entrada).
- Documentação: `docs/REDESIGN.md`, `docs/CANAIS-AVANCADOS.md`, `docs/DESIGN-SYSTEM.md`.

**Não mudaram:** rotas e regras do servidor, banco e migrações, `papo/server/plus.js`, `package.json` e
`package-lock.json` (nenhuma dependência nova), `desktop/*.js` (processo principal do Desktop), `site/`.

Os arquivos que já estavam alterados antes da etapa (146 entradas no `git status`) foram preservados; os listados
acima foram editados por cima, sem apagar trabalho anterior.

---

## 6. Comparação: identidade anterior × nova

| Elemento | Anterior (até a Etapa 11) | Nova (Etapa 12) |
|---|---|---|
| Cor da marca | Roxo-azulado `#6b62f6` | Azul `#2a6af5`, gradiente `#6aaeff` → `#2a6af5` → `#1b50cc` |
| Símbolo | Figura branca com rosto num quadrado arredondado com ponta de balão | "Balão-P": P em forma de balão de fala, sem rosto |
| Ícone do aplicativo | Símbolo roxo | Símbolo azul em placa grafite |
| Avatares padrão | O logo (com rosto) sobre cinco cores | Cinco padrões geométricos |
| Presença | Círculo, lua, círculo com traço, anel | Círculo, pausa, quadrado arredondado, traço |
| Coluna de servidores | Faixa colada à borda; pílula à esquerda do ícone | Doca recuada; traço debaixo do ícone e anel |
| Seu perfil e áudio | Faixa no pé da lista de canais (avatar, nome e três botões) | No pé da doca: trilho vertical de áudio e engrenagem, e o avatar |
| Categorias e grupos | CAIXA ALTA; seta antes; "ONLINE — 3" | Caixa normal; seta depois; "Online" + contador |
| Dono do servidor | Coroa | Chave |
| Configurações | Tela cheia; X num círculo e "ESC" | Janela centrada com barra própria |
| Cartão de perfil | Avatar sobreposto ao banner; balão de pensamento | Avatar ao lado do nome; etiqueta de status |
| Amigos | Abas soltas; coluna "Ativo agora" | Controle segmentado; faixa "Acontecendo agora" |
| Chamada | Botões redondos soltos | Barra flutuante; botões em quadrado arredondado; desconectar em pílula |
| Novas mensagens / menção | Etiqueta vermelha à direita / âmbar com barra lateral | Etiqueta azul centrada / faixa azul com filetes |
| Textos | Traduções de frases conhecidas | Voz própria em português do Brasil |
| Emojis do Plus | Balões lilás e violeta | Balões nos azuis da marca |

---

## 7. Evidências antes e depois

Pranchas lado a lado em `docs/identidade/`. O "antes" são as capturas da regressão final da Etapa 11; o "depois",
as da regressão final desta etapa, com os mesmos roteiros de teste e os mesmos dados.

| Prancha | O que mostra |
|---|---|
| `conceitos-do-simbolo.png` | O símbolo antigo e os três conceitos novos em 16 a 160 px, sobre grafite, branco e azul, e como ícone |
| `marca-e-avatares.png` | O ícone do Windows (cada tamanho como está no `.ico`), o PWA, o símbolo e a versão branca nos três temas, os avatares antigos e os novos, e o teste de escala de cinza |
| `emojis-plus-antes-depois.png` | Os 22 emojis do Plus antes e depois da troca de cor |
| `antes-depois-tela-principal-escuro.jpg`, `-claro.jpg`, `-meia-noite.jpg` | Tela principal em 1440 px nos três temas |
| `antes-depois-celular-390.jpg` | Conversa no celular (390 px) |
| `antes-depois-celular-navegacao-360.jpg` | Navegação aberta no celular (360 px): doca e lateral |
| `antes-depois-amigos.jpg` | Amigos: controle segmentado e "Acontecendo agora" |
| `antes-depois-configuracoes.jpg` | Configurações › Aparência: tela cheia antes, janela com barra própria depois |
| `antes-depois-cartao-de-perfil.jpg` | Cartão de perfil: avatar sobreposto e balão antes; cartão de visita depois |
| `antes-depois-perfil-completo.jpg` | Perfil completo |
| `antes-depois-chamada.jpg` | Chamada de voz: barra de controles e cartão "Na chamada" |
| `antes-depois-plus.jpg` | Página do Papo Plus |

Limite destas evidências: as capturas foram feitas em navegador automatizado (Chrome sem janela, com câmera e
microfone simulados). Ninguém usou o aplicativo com as mãos para produzir estas imagens.

O conjunto completo de capturas (todas as larguras e os três temas) ficou na pasta temporária desta sessão e não foi
copiado para o repositório para não pesar: `C:/Users/CAIXA 2/AppData/Local/Temp/claude/s/415609441334/scratchpad/e12/depois` (rodada final) e `C:/Users/CAIXA 2/AppData/Local/Temp/claude/s/415609441334/scratchpad/e12/depois-identidade` (teste de identidade).

---

## 8. Testes e resultados

### 8.1 Resultado final, comparado com a linha de base da Etapa 11

| Suíte | Como roda | Etapa 11 | Etapa 12 | Situação |
|---|---|---|---|---|
| Servidor (`cd papo && npm test`) | Servidor de verdade com PostgreSQL temporário | 309 | **337/337** (309 + 28 novos de identidade) | FEITO E TESTADO |
| Navegador, 24 arquivos (`cd papo && npm run test:e2e`) | Chrome de verdade, automatizado, câmera e microfone simulados | 957 (23 arquivos) | **1018/1018** (957 + 61 do teste novo `identidade.e2e.mjs`) | FEITO E TESTADO |
| Friend-PC no Edge | Edge de verdade, automatizado | 123 | **123/123** | FEITO E TESTADO |
| Desktop, unidade (`npm test` na raiz) | Node | 33 | **33/33** | FEITO E TESTADO |
| Electron: compartilhar tela (`screen.e2e.mjs`) | Electron de verdade + servidor local | 20/20 | **20/20** | FEITO E TESTADO |
| Electron: Friend-PC com som real (`friendpc.e2e.mjs`) | Electron de verdade, som real do Windows nos alto-falantes | 21/21 | **21/21** | FEITO E TESTADO |
| Electron: atividade automática (`activity.e2e.mjs`) | Electron de verdade + música tocada no Chrome | 22/22 | **22/22** | FEITO E TESTADO |
| Electron: abertura e tela sem conexão (`desktop.e2e.mjs`) | Electron de verdade, **conecta ao servidor oficial** | 13/13 | **não rodado** | NÃO FOI POSSÍVEL VERIFICAR (ver 8.4) |

Nenhum teste de navegador ou do Electron saiu da máquina: o servidor de teste troca a loja de capas da Steam por uma
loja falsa local, e os testes do Electron usam um servidor local.

### 8.2 O que o teste novo de navegador confere (`papo/test/e2e/identidade.e2e.mjs`, 61 verificações)
- Símbolo desenhado em 16, 24, 32 e 64 px: o miolo continua vazado e o anel e a perna aparecem.
- Avatares padrão em 24 px: os cinco se distinguem.
- Tela de entrada com o título novo e o símbolo novo (vista por quem ainda não entrou).
- Divisor "Novas mensagens" centrado; menção em faixa azul; boas-vindas com o texto novo.
- **7 larguras (360, 390, 820, 1024, 1366, 1440 e 1920 px) × 3 temas (Escuro, Meia-noite, Claro):** sem rolagem
  lateral, doca com controles e avatar no pé, traço de seleção centrado debaixo do ícone, e contraste das quatro cores
  de status ≥ 3:1 sobre a doca (no tema Claro, de 3,73:1 a 4,8:1). Uma captura de cada combinação.
- Presença: quatro máscaras diferentes; o sinal solto cabe no próprio quadradinho.
- **Teclado:** o Tab percorre a doca até os controles de áudio e o avatar, com anel de foco visível.
- Menu do servidor com ícone à esquerda; configurações com barra própria, seção aberta, Fechar, clique fora e Esc;
  amigos com controle segmentado e "Acontecendo agora" no alto; configurações em tela cheia no celular.
- Nenhum erro de JavaScript na página.

Os testes de unidade novos (`papo/test/identidade-visual.test.js`, 28) conferem nos arquivos: o traçado único do
símbolo, os ícones PNG/ICO, os avatares, as formas de presença, a estrutura da tela, os textos novos, os emojis do
Plus sem o violeta antigo, e a documentação (guia, inventário e ausência de "Discord 2.0"). O teste de tokens recusa o
roxo antigo `#6b62f6` em todo o aplicativo, no Desktop, nos geradores e no e-mail.

### 8.3 Falhas encontradas no caminho e corrigidas
- **Primeira rodada completa do navegador:** 954 de 957. Duas falhas de contraste no tema Claro (a seta das categorias
  ficava em 2,88:1; subiu para 4,2:1) e uma de texto (as boas-vindas do canal privado precisavam dizer "canal
  privado"). Corrigidas e conferidas.
- **Teste novo:** dois erros do próprio teste (a tela de entrada era aberta com a sessão já iniciada; e os avisos 401
  de quem ainda não entrou contavam como erro). Corrigidos no teste.
- **Mudanças durante a rodada final:** duas frases de aviso de entrada e as cores dos emojis do Plus mudaram enquanto a
  rodada final rodava. Os 15 arquivos que tinham rodado antes da mudança rodaram de novo: **483/483**, o mesmo total.
- **Friend-PC no Electron:** a primeira tentativa foi interrompida por um reinício da sessão de trabalho; a segunda
  parou em 14 de 15 porque o seletor de telas não listou a janela de teste em 10 segundos (o seletor não mudou nesta
  etapa; oscilação de tempo de máquina já registrada em etapas anteriores). Rodando sozinho logo depois: **21/21**.

### 8.4 O que não foi testado, e por quê
- **`desktop.e2e.mjs`** não rodou porque abre o aplicativo apontado para o servidor oficial, e esta etapa proíbe
  qualquer operação externa. A única mudança nele é aceitar o título novo da tela de entrada. As páginas do Desktop
  ("Conectando ao Papo" e "Não foi possível conectar") foram abertas no Chrome, sem rede, e mostram o símbolo e as
  cores novas. Pode rodar quando a equipe autorizar o acesso ao servidor oficial.
- **Ícone do Windows instalado** (barra de tarefas, atalho, instalador): os arquivos `build/icon.ico` e
  `build/icon.png` foram gerados e conferidos em todos os tamanhos (prancha), mas sem instalador novo (proibido nesta
  etapa) não dá para vê-los no Windows instalado. **FEITO MAS NÃO TESTADO COMPLETAMENTE.**
- **E-mails:** o modelo com as cores novas roda nos testes de recuperação de conta e foi aberto no Chrome; não foi
  visto em clientes de e-mail reais (Gmail, Outlook). **FEITO MAS NÃO TESTADO COMPLETAMENTE.**
- **Uso por uma pessoa:** todas as verificações acima são automáticas. As capturas foram tiradas por navegador
  automatizado. Ninguém usou a interface nova com mouse, teclado e leitor de tela de verdade, nem em celular físico.
  Os testes automáticos não substituem esse teste físico.

---

## 9. Pasta `site/`

**Intacta.** No início da etapa foi tirado o SHA-256 dos 38 arquivos de `site/`; no fim, os 38 conferem, e não há
arquivo novo nem apagado. As entradas de `site/` que aparecem no `git status` vêm de etapas anteriores.

O que o site precisa acompanhar numa próxima etapa:

| Item | Onde | O que fazer |
|---|---|---|
| Logo antigo (figura com rosto, roxo) | `site/img/logo.svg` (cabeçalho, rodapé e outras passagens de `site/index.html`) | Trocar pelo `papo/public/img/logo.svg` |
| Ícone e favicon | `site/img/icon-192.png` e a referência em `site/index.html` | Trocar pelo `papo/public/img/icon-192.png` |
| Cor roxa da marca | `site/css/site.css` (variáveis com `#6b62f6` e índigo, linha 29) | Trocar pelos tokens azuis do aplicativo |
| Capturas do aplicativo | `site/img/app/*.webp` (amigos, atividade, celular, chamada, conversas, molduras, perfil, plus) e `site/img/app/og-papo.jpg` | Gerar de novo com a interface nova |
| Textos antigos | `site/index.html` (legendas com "Ativo agora", linhas 180, 181 e 261) | Trocar por "Acontecendo agora" e revisar a voz |
| Avatares e presença nas ilustrações | Capturas acima | Saem certos quando as capturas forem refeitas |

---

## 10. Recursos de terceiros e licenças

Resumo; o detalhe está em `docs/ATIVOS-DE-TERCEIROS.md`.
- **Fonte Inter**: SIL Open Font License 1.1, com a licença ao lado de cada cópia. Uso comercial permitido.
- **Bibliotecas**: servidor com 57 pacotes (Apache-2.0, MIT, ISC, MPL-2.0, MIT-0, 0BSD, BSD-3-Clause); Desktop com 16
  pacotes (MIT, BlueOak, ISC, Python-2.0) mais o Electron (MIT, com Chromium). Todas permitem uso comercial.
- **Emojis padrão**: os do sistema de quem usa; o PAPO não distribui essas imagens.
- **Música do site**: Pixabay Content License (só o site usa).
- **Capas de jogos**: vêm do catálogo público da Steam na hora de mostrar a atividade (ver seção 12).
- **Nenhum logo, ícone, som, ilustração ou arquivo de outro aplicativo de conversa** está no projeto.

---

## 11. Pendências de autoria e propriedade intelectual

| Item | Situação | O que falta |
|---|---|---|
| Símbolo "Balão-P" | Desenhado nesta etapa; gerador e histórico no repositório | Busca de anterioridade no INPI (classes 9, 38, 42 e 45) e, se houver plano internacional, no EUIPO/USPTO |
| Nome "PAPO" | Em uso no produto | Busca e pedido de registro no INPI |
| Ícones da interface (`icons.js`) | Escritos no repositório | Comparar com bibliotecas abertas (Lucide, Feather, Tabler); se algum traçado coincidir, registrar a licença (MIT/ISC) ou redesenhar |
| Avatares, emojis do Plus, molduras, sinais de presença | Gerados por código do repositório | Registro formal, se a equipe quiser proteger a arte |
| Trabalho feito com ajuda de ferramentas de IA | Histórico do git na conta do projeto | Avaliação de titularidade e de como declarar autoria |
| Avisos de licença no instalador | O `electron-builder` inclui as licenças do Electron e do Chromium | Conferir no próximo instalador e criar um arquivo único de avisos (`TERCEIROS.txt`) |

Nada nesta etapa foi declarado como de autoria própria sem evidência: a única evidência que existe é o histórico do
repositório e os geradores, e isso está dito assim no inventário.

---

## 12. Pontos para avaliação jurídica

1. **Marcas parecidas com o símbolo:** "P" em balão de fala é uma ideia simples, e outras marcas podem ter algo
   parecido. A busca de anterioridade precisa ser feita antes do lançamento comercial. **NÃO FOI POSSÍVEL VERIFICAR**
   (exige busca externa).
2. **Composição geral da tela:** a organização em colunas (servidores, canais, conversa, membros) continua, porque é a
   função do produto e é comum a vários aplicativos do gênero. A aparência dessa organização mudou (doca, seleção,
   painel do usuário, configurações, perfil, amigos, chamada). Vale um parecer sobre "conjunto-imagem" (*trade dress*)
   comparando a tela atual com a do aplicativo citado na auditoria.
3. **Capas de jogos da Steam** na atividade "Jogando…": imagens de terceiros exibidas para identificar o jogo.
   Confirmar se o uso é coberto pelos termos da Steam e pelo uso informativo.
4. **Detecção de programas abertos** (`desktop/activity.js`): o Desktop reconhece programas pelo nome, inclusive outros
   aplicativos de conversa, para mostrar "Usando…". Não usa logo nem imagem deles. Confirmar se citar o nome do
   programa na atividade é aceitável.
5. **Autoria com ajuda de IA:** definir como declarar a titularidade do código e da arte.
6. **Placa azul com P branco:** lembra a placa de estacionamento, que é sinal público. O ícone do aplicativo evita essa
   combinação, mas o uso em materiais de divulgação deve seguir o guia.
7. **Personagem dos emojis do Plus:** os balões com carinha seguem nos emojis (agora azuis). São personagens de emoji,
   comuns no gênero, e não o símbolo. Ainda assim, confirmar que não se confundem com mascotes de outros produtos.
