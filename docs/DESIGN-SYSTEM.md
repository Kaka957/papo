# Design system do PAPO

A fundação visual do aplicativo: identidade, cores, temas, tipografia, tokens, ícones, componentes e regras de acessibilidade.
Vale para o aplicativo web (`papo/public`), as páginas legais e as telas locais do app Desktop (`desktop/pages`). O site (`site/`) tem as próprias folhas e não usa estes arquivos.

| Arquivo | O que tem |
|---|---|
| `papo/public/css/tokens.css` | **Fonte única** de cores, tipografia, espaços, raios, sombras, camadas, movimento e estados, nos três temas |
| `papo/public/css/components.css` | Base (reset, foco, seleção, rolagem) e os componentes reutilizáveis |
| `papo/public/css/app.css` | As telas (layout, conversa, chamada, configurações). Só usa tokens |
| `papo/public/css/frames.css` | Arte das molduras de perfil (cores próprias: são ilustração, não interface) |
| `papo/public/fonts/` | Inter (woff2), licença OFL e `FONTES.txt` |
| `desktop/pages/css/tokens.css`, `desktop/pages/fonts/` | **Cópias idênticas** para as telas locais do Desktop (o teste confere) |

Ordem de carregamento em `index.html`: fonte pré-carregada → `tokens.css` → `components.css` → `app.css` → `frames.css`.

---

## 1. Identidade

O PAPO é **azul**, mas a interface não vira uma superfície azul. A base é um **grafite azulado de baixa saturação**. O azul aparece só onde há ação, seleção, foco ou marca. Princípios:

- **Tecnologia e confiança:** um azul elétrico firme nas ações, superfícies frias e contraste alto no texto.
- **Sofisticação:**
  - camadas de superfície com diferenças sutis;
  - um filete de luz azul no alto de janelas e cartões flutuantes (`--surface-sheen`);
  - sombras suaves.
- **Personalidade própria (Etapa 12):** a marca é só azul. O roxo antigo do logo saiu; o símbolo "Balão-P" usa o gradiente `--blue-400` → `--blue-500` → `--blue-700`. Regras completas da marca: `docs/IDENTIDADE-VISUAL.md`.
- **Logo e avatares novos (Etapa 12):** `img/logo.svg`, `logo-white.svg`, `desktop/pages/logo.svg`, os ícones PNG/ICO e os cinco avatares padrão foram redesenhados (`scripts/gerar-imagens.js` e `scripts/gerar-icones.mjs`).

### Os três azuis

| Papel | Token | Valor | Onde aparece |
|---|---|---|---|
| **Azul principal** (ação) | `--brand-primary` = `--accent` | `#2a6af5` (`--blue-500`) | Botões principais, seleção, item ativo, interruptor ligado, cor padrão do banner de perfil. Branco sobre ele: 4,7:1 |
| **Azul secundário** (marca) | `--brand-secondary` | `#1b50cc` (`--blue-700`, o fundo do gradiente do símbolo) | Logo, gradiente e brilhos de marca (`--brand-gradient`, `--brand-glow-2`) |
| **Azul de destaque** (luz) | `--brand-highlight` = `--focus-ring` | `#6aaeff` (`--blue-400`) | Anel de foco, filete de luz, informação |

Texto azul (links, menções, item ativo) usa `--accent-text` e `--link`: `--blue-300` (`#8fb8ff`) nos temas escuros e `--blue-700` (`#1b50cc`) no Claro.

### Cores semânticas

| Significado | Ícone/borda | Texto | Fundo sólido (texto branco) | Fundo suave |
|---|---|---|---|---|
| Sucesso | `--success` | `--success-text` | `--success-solid` | `--success-soft` |
| Alerta | `--warning` | `--warning-text` | — | `--warning-soft` |
| Erro / perigo | `--danger` | `--danger-text` | `--danger-solid` | `--danger-soft` |
| Informação | `--info` | `--info-text` | `--accent` | `--info-soft` |

Presença: `--status-online`, `--status-idle`, `--status-dnd`, `--status-offline`. Menção a você: `--mention-me-bg` / `--mention-me-text` / `--mention-line` (azul, Etapa 12; a mensagem que menciona você ganha uma faixa azul suave com filetes em cima e embaixo, sem barra lateral).

Cores com significado próprio continuam fora dos tokens de interface:
- arte das molduras (`frames.css`);
- cores dos avatares padrão (distinguem pessoas);
- cor de cargo e cor de perfil escolhidas pelo usuário.

---

## 2. Temas

Os três temas têm a **mesma estrutura**. O Escuro define todos os tokens. Meia-noite e Claro trocam só o que muda, e o teste barra token que exista só em um tema.

| Tema | Atributo | Caráter |
|---|---|---|
| Escuro (padrão) | sem `data-theme` ou `data-theme="dark"` | Grafite azulado: `--bg-0 #0b0e14` → `--bg-2 #151a23` (conversa) → `--bg-elev #181d27` (menus, janelas) |
| Meia-noite | `data-theme="darker"` | Quase preto (OLED): `--bg-0 #000000`, conversa `#0b0e13` |
| Claro | `data-theme="light"` | Superfícies claras e frias: `--bg-0 #e3e7ee`, conversa e janelas brancas; textos escuros |

- O tema fica em `<html data-theme>`, aplicado por `js/appearance.js`. A cor da barra do sistema (`meta theme-color`) vem do token `--theme-color` de cada tema.
- Os blocos de tema também valem para **um trecho** marcado com `data-theme`. É assim que a miniatura de cada tema em Configurações › Aparência mostra as cores daquele tema.
- Camadas de superfície, da mais funda para a mais alta: `--bg-sunken` · `--bg-0` (fundo de campos nos temas escuros, palco da chamada) · `--bg-panel` (doca do usuário) · `--bg-1` (moldura: barra de servidores + barra lateral; painel de busca) · `--bg-2` (palco: conversa e membros) · `--bg-3` (cartões na conversa) · `--bg-elev` (flutuantes, botões da barra de servidores) · `--bg-4`/`--bg-5` (botões secundários).

**Para criar um tema:** acrescente em `tokens.css` um bloco `[data-theme="nome"] { … }` que redefina os mesmos tokens que o Claro redefine. Depois inclua o tema em `THEMES` (`js/appearance.js`) e na lista `THEMES` de `test/e2e/design-system.e2e.mjs`. O teste mede o contraste do tema novo automaticamente.

---

## 3. Tipografia

**Inter** (variável, pesos 100–900, subconjunto latino), servida pelo próprio Papo, sem CDN.

- **Licença:** SIL Open Font License 1.1. Pode ser usada, embutida e redistribuída, inclusive em produto comercial, desde que a licença vá junto (`fonts/LICENSE-Inter-OFL.txt`) e a fonte não seja vendida sozinha.
- **Origem:** `@fontsource-variable/inter` 5.3.2. É o mesmo arquivo do site, byte a byte (o teste confere).
- Se a fonte não carregar, a pilha cai para Segoe UI Variable / system-ui.
- Código usa `--mono` (Cascadia Mono, Consolas…), sem arquivo extra.

| Nível | Token | Tamanho / peso | Uso |
|---|---|---|---|
| Destaque | `--type-display` | 28px / 700, espaçamento −0,022em | Boas-vindas do canal, títulos de página legal |
| Título | `--type-title` | 22px / 700 | Títulos de tela e de seção de configurações |
| Subtítulo | `--type-heading` / `--type-subheading` | 18px / 700 · 15,5px / 600 | Títulos de bloco e de janela; nomes em listas |
| Texto normal | `--type-body` | 14,5px / 400, entrelinha 1,4 | Interface |
| Mensagens | `--chat-fs` | 15px (12–20, escolha do usuário) | Texto das conversas |
| Secundário | `--type-secondary` | 13px / 400 | Descrições, texto de apoio |
| Informação pequena | `--type-caption` / `--type-overline` | 12px / 500 · 12px / 700 caixa-alta +0,05em | Horas e etiquetas muito curtas (ex.: "PAPO PLUS", cabeçalho de tabela). Rótulos de campo e títulos de grupo usam 13px / 600 em **caixa normal** (Etapa 12) |
| Botões | `--type-button` / `--type-button-sm` | 14,5px / 600 · 13px / 600 | Botões e elementos interativos |

Escalas soltas para casos especiais: `--fs-2xs … --fs-2xl`, `--fw-regular … --fw-heavy`, `--lh-tight … --lh-relaxed`, `--ls-tight`, `--ls-snug`, `--ls-caps`.

---

## 4. Tokens: referência rápida

| Categoria | Tokens |
|---|---|
| Superfícies | `--bg-sunken`, `--bg-0`, `--bg-panel`, `--bg-1`, `--bg-2`, `--bg-3`, `--bg-elev`, `--bg-4`, `--bg-5`, `--scrim`, `--media-bg`, `--overlay-media` |
| Texto | `--text-strong`, `--text`, `--muted`, `--faint`, `--disabled`, `--on-accent`, `--on-solid`, `--on-media` |
| Bordas e divisores | `--line` (divisor), `--line-2` (borda de cartão), `--line-3` (hover), `--control-border` (campos: ≥ 3:1), `--field-bg` |
| Ação | `--accent`, `--accent-hover`, `--accent-active`, `--accent-soft(-2/-3)`, `--accent-text`, `--link`, `--selected` |
| Estados | `--hover`, `--active`, `--msg-hover`, `--focus-ring`, `--focus-shadow`, `--focus-width`, `--focus-offset`, `--disabled-opacity`, `--disabled-cursor` |
| Espaço | `--space-0-5` (2px) · `-1` (4) · `-1-5` (6) · `-2` (8) · `-2-5` (10) · `-3` (12) · `-4` (16) · `-5` (20) · `-6` (24) · `-8` (32) · `-10` (40) · `-12` (48) · `-16` (64) |
| Raio | `--radius-xs` 4 · `-sm` 6 · `--radius` 8 · `-lg` 12 · `-xl` 16 · `-2xl` 22 · `-full` |
| Altura de controle | `--control-h-xs` 24 · `-sm` 32 · `--control-h` 38 · `-lg` 44 |
| Bordas | `--border-w` 1px, `--border-w-strong` 2px |
| Elevação | nível 1 `--shadow-1` (cartões) · nível 2 `--shadow-2` (barras flutuantes, dicas) · nível 3 `--shadow-3` (menus, janelas, avisos) · `--shadow-drawer` |
| Camadas (z) | `--z-raised` 3 · `--z-drawer` 60 · `--z-settings` 400 · `--z-modal` 500 · `--z-popover` 1000 · `--z-tooltip` 2000 · `--z-lightbox` 2500 · `--z-toast` 3000 · `--z-banner` 9999 |
| Marcações sobre vídeo (Etapa 10) | `--annot-1` a `--annot-6` (azul, âmbar, verde, vermelho, índigo, grafite claro: uma cor por pessoa na tela compartilhada), `--annot-halo` (contorno escuro para ler sobre qualquer imagem), `--warning-on-media` (aviso sobre vídeo) |
| Movimento | `--ease`, `--ease-out`, `--ease-in`; `--t-fast` 110ms (cor, hover) · `--t` 170ms · `--t-slow` 260ms; animações em `components.css` (`fade`, `rise`, `pop-in`, `modal-in`, `tip-in`, `shimmer`, `spin`…) |

**Regras:**
- Folhas de telas e componentes **não têm cor solta**: só `var(--token)`. Use `color-mix(in srgb, var(--x) N%, transparent)` para tons.
- Componentes usam os **tokens semânticos**, nunca os primitivos (`--blue-500`, `--red-400`…).
- Ao mudar `tokens.css`, copie para o Desktop: `cp papo/public/css/tokens.css desktop/pages/css/tokens.css`. O teste do Desktop falha se as cópias divergirem.
- A cor da janela do Electron antes de a página pintar (`WINDOW_BG` em `main.js`) acompanha `--bg-0` e `--bg-2` (também testado).

---

## 5. Ícones

- Conjunto próprio em `js/icons.js`: grade 24×24, traço 2px, pontas e junções arredondadas, `currentColor`.
- Uso: `icon(nome, tamanho)` e `iconBtn(nome, rótulo, ação)` (`js/dom.js`). O ícone herda a cor do texto ao redor, então segue o tema e os estados.
- Tamanhos usuais: 14 (dentro de listas), 16 (botões pequenos), 18–20 (barras), 22–24 (controles de chamada).
- **Emojis não são ícones de interface.** As abas do seletor de emoji usam ícones do conjunto (`smile`, `hand`, `heart`, `leaf`, `apple`, `ball`, `bulb`, `shapes`). Emojis aparecem só como conteúdo: mensagens, reações e o próprio seletor.
- Botão só com ícone sempre tem `aria-label` e dica (`data-tip`).

---

## 6. Componentes

Todos em `components.css`, com os tokens do tema e os estados de hover, ativo, foco, desabilitado e ocupado.

| Padrão | Classes | Estados e variações |
|---|---|---|
| Botão | `.btn` + `.primary` · `.secondary` · `.success` · `.danger` · `.danger-outline` · `.link` · `.active-tool` · `.plus-cta` | `.small`, `.tiny`, `.block`; `:disabled`; `aria-busy="true"` troca o texto por um indicador girando depois de 300ms (as janelas do `ui.js` marcam sozinhas) |
| Botão de ícone | `.icon-btn` (+ `.round`, `.round.hangup`, `.round.off`, `.red`, `.tiny`) | Dica obrigatória |
| Campo de texto | `.field` › `.label` + `.input` (+ `.help`) | Foco: borda azul + halo; `aria-invalid="true"` em vermelho; `:disabled` |
| Lista de opções | `select.input` | Mesmo visual do campo |
| Escolha em cartão | `.radio-card` (com `<input type=radio>`); `.choice-cards` › `.choice-card` (`role=radio`, setas) | Escolhido: borda e fundo de seleção + marca |
| Interruptor | `.switch` (+ `.toggle-row` / `.toggle-group`) | Desligado com trilho ≥ 3:1; ligado no azul |
| Controle deslizante | `.range-row` › `.range` | Parte preenchida em azul; botão com borda visível |
| Abas | `.settings-tab`, `.friends-tab`, `.admin-tab`, `.emoji-tab`, `.pk-tab` (Desktop) | Ativa: fundo de seleção azul (`--selected`) ou sublinhado azul |
| Campo de busca | `.header-search`, `.friends-search`, `.find-btn`, `.settings-search-wrap`, `.friend-add-row` (ou `.input`) | Borda `--control-border` (≥ 3:1), lupa, hover `--control-border-hover`, foco com borda azul + halo |
| Cartões | `.bg-3` + `--line-2` + `--radius-lg` (ex.: `.account-card`, `.activity-now-box`); flutuantes com `--bg-elev` + `--shadow-3` | — |
| Janela (modal) | `ui.modal()` / `ui.confirmDialog()` → `.modal-backdrop` › `.modal` (`.modal-head`, `.modal-body`, `.modal-foot`) | Esc fecha; o foco começa no primeiro campo (ou na janela), o Tab circula só dentro dela e, ao fechar, volta para quem abriu; perigo com `.btn.danger` |
| Dica | `[data-tip]` (`ui.js`) → `.tooltip` | Com o mouse e também com o foco do teclado; some quando o foco sai |
| Selos | `.badge` (contador), `.live-badge` ("AO VIVO"), `.kbd`, `.lock-tag`, `.plus-badge` | Branco sobre vermelho sólido: ≥ 4,7:1 |
| Menu | `ui.popout()` → `.popout` › `.menu-item` (+ `.danger`, `.menu-check`) | Setas, Enter e Esc; ícone à esquerda do texto; passar o mouse = cinza neutro; foco do teclado = azul suave com anel (Etapa 12) |
| Alertas | `.info-box` (+ `.warn`, `.danger`), `.warning-box` | Ícone + texto com as cores semânticas |
| Aviso rápido (toast) | `ui.toast(texto, 'info' \| 'success' \| 'error')` → `.toast` | Ícone com fundo suave da cor do tipo |
| Navegação | barra de servidores (`.rail`), barra lateral (`.sidebar`, `.channel`, `.dm-item`, `.sb-nav-item`), `.settings-nav` | Selecionado: fundo `--selected` + ícone `--accent-text`; mouse em cima: `--hover`; não lidos em negrito com um ponto à esquerda (seção 7) |
| Estado vazio | `.empty` (+ `.empty-art`) | Ilustração + título + texto de apoio |
| Carregamento | `.skeleton` / `.sk-*`, `.loading`, `.spinner` (Desktop) | Sem animação com movimento reduzido |
| Erro | `.form-error`, `.error-text`, `.ok-text`; erros de rede e de servidor em `js/errors.js` | Texto com `--danger-text` (≥ 4,5:1) |

---

## 7. Estrutura da interface (moldura e palco)

Desde a Etapa 4, a tela principal tem duas camadas: uma **moldura** de navegação e um **palco** onde fica o conteúdo.

| Parte | Como é | Classes |
|---|---|---|
| **Moldura** | Barra de servidores e barra lateral numa superfície só (`--bg-1`), separadas por um filete (`--rail-edge`) | `.layout`, `.rail`, `.sidebar` |
| **Palco** | Cabeçalho, conversa, chamada e membros num painel recuado `--stage-gap` (8px) da moldura, com filete `--line-2`, raio `--radius-xl` e sombra nível 1 | `.main` |
| Cabeçalho da lateral | Mesma altura do cabeçalho do palco: o nome do servidor (ou "Buscar conversas") fica na linha do título | `.sb-header`, `.server-name-btn` |
| Doca (Etapa 12) | Cartão vertical recuado, irmão do palco: servidores rolam em cima; no pé, microfone, fone e engrenagem empilhados e o seu avatar (abre o painel do usuário ao lado). Em voz, o cartão "Na chamada" aparece no pé da lateral | `.rail` › `.rail-dock` › `.rail-scroll` + `.user-panel`; `.voice-panel` |
| Membros | Dentro do palco, na superfície da conversa, separados por um filete (não por outra cor) | `.members` |

Medidas (em `app.css`): `--rail-w` 72px · `--side-w` 256px · `--members-w` 248px · `--header-h` 52px · `--stage-gap` 8px.

**Padrões:**
- **Seleção é azul.** Canal aberto, conversa aberta, "Amigos", aba ativa, seção das configurações e botão ligado (ex.: lista de membros) usam fundo `--selected` e ícone ou texto `--accent-text`. Passar o mouse continua neutro (`--hover`).
- **Barra de servidores:**
  - quadrados de 44px com raio fixo (`--radius-lg`), que não viram círculo;
  - indicador à esquerda, solto da borda: ponto = não lido, traço = mouse em cima, barra azul = servidor aberto;
  - Início sempre com o gradiente da marca; aberto ganha anel azul;
  - "+" com contorno tracejado neutro. É borda, não `outline`, para o anel de foco do teclado continuar aparecendo.
- **Campos de busca:** todos com borda `--control-border` (≥ 3:1), fundo `--field-bg`, ícone de lupa e foco com borda azul + halo. Valem para `.header-search` (com `.header-search-wrap`), `.friends-search`, `.find-btn`, `.settings-search-wrap` e `.friend-add-row`; as outras buscas usam `.input`.
- **Ação principal da tela** em azul sólido (`--accent`), como "Adicionar amigo". Desde a Etapa 5, as abas de Amigos ficam no próprio cabeçalho do palco; no tablet e no celular elas descem para a segunda linha do cabeçalho e "Adicionar" vai para a linha do título (nada cobre o contador de "Pendentes").
- **Menu do servidor:** o botão com o nome do servidor tem `aria-haspopup="menu"` e `aria-expanded`. Quem abre um `ui.popout()` a partir de um botão com `aria-haspopup` recebe `aria-expanded` automaticamente.

**Movimento:**
- trocar de conversa ou de aba: esmaecer curto (`fade`, 110 a 170ms);
- passar o mouse e selecionar: transição de cor em `--t-fast`;
- pressionar: leve redução de tamanho (`scale(.94)` a `scale(.97)`);
- o indicador da barra de servidores cresce com `--ease-out`;
- a busca do cabeçalho alarga ao receber o foco.

Tudo usa `--t*`: com "reduzir movimento", as durações vão a zero.

**Responsivo:**

| Largura | Comportamento |
|---|---|
| Acima de 1100px | Moldura + palco, com a lista de membros ao lado da conversa |
| 761 a 1100px (tablet) | Palco recuado; membros e resultados da busca viram gavetas à direita |
| Até 760px (celular) | O palco ocupa a tela toda e desliza para mostrar a navegação (botão ou gesto). A doca encosta mais nas bordas e a busca vira um botão |

### Servidores, canais e conversas (Etapa 5)

**Barra lateral do servidor**
- **Canal privado:** cadeado pequeno (`.ch-lock`, `--muted`) depois do nome, e "privado" no nome acessível. O selo vem do servidor (`private`, só leitura: o canal está fechado para o cargo Membro) e só chega a quem já vê o canal. Não diz quem foi liberado.
- **Categoria recolhida** não esconde novidade: nome em destaque e um ponto (`.cat-dot`) quando há não lidas, ou o total de menções (`.badge`). O canal aberto continua à vista.
- **Nome cortado** por reticências ganha a dica com o nome inteiro (`data-tip`, só quando está cortado).
- **Servidor sem canal visível:** quem gerencia vê "Criar canal"; os outros, "Nenhum canal disponível para você ainda".

**Menus de contexto** (`ui.contextMenu`)
- Só as ações que a conta pode usar; o servidor confere cada uma de novo. Separadores sobrando (no começo, no fim ou repetidos) somem sozinhos.
- Ordem: as ações do dia a dia primeiro, depois as de gestão, as destrutivas (`danger`) por último e "Copiar ID" no fim. Todo item tem ícone, menos "Recolher/Expandir categoria" (um ícone de seta ali pareceria um submenu).
- "Mover para cima" não aparece no primeiro item e "Mover para baixo" não aparece no último. "Mover para categoria…" abre uma lista das outras categorias (e "Sem categoria"); o canal vai para o fim dela.
- **Folha no celular e em telas só de toque** (`max-width: 760px` ou `hover: none` + `pointer: coarse`): o menu sobe do pé da tela (`.popout.sheet`) sobre a camada `--scrim`, com alça, título do que está sendo mexido (`.sheet-title`) e itens de 48px. Tocar fora fecha. No menu da mensagem, as reações rápidas ficam no topo (`.sheet-reactions`). Em qualquer tela de toque, `.menu-item` tem pelo menos 44px.

**Mensagens**
- Hierarquia: avatar 40px, nome (`--text-strong`, cor do cargo quando houver), selo DONO/MOD, horário em `--faint`; conteúdo em `--text`. Mensagens seguidas do mesmo autor (até 7 minutos) se agrupam sem repetir o cabeçalho. **Sem caixas em volta das mensagens**: o destaque é só o fundo de menção (`--mention-bg` + filete) e o fundo ao passar o mouse.
- Mensagens próprias ficam no mesmo alinhamento das outras (conversa em grupo lê melhor assim); o que muda é o menu (Editar, Apagar).
- "(editado)" e o selo **fixada** (`.msg-pin`, alfinete em `--accent-text`) ficam no fim do texto. Só emoji: 44px.
- A referência de uma resposta é um **botão** (`.msg-reply`) que leva à mensagem original.
- **Teclado:** a lista de mensagens entra no Tab; ↑ ↓ Home End andam entre as mensagens (`.msg:focus-visible` com o anel de foco); a barra de ações aparece na mensagem em foco; Enter (ou a tecla de menu, ou Shift+F10) abre as ações; Esc volta para o campo de mensagem.

**Campo de mensagem** (`.composer-frame`)
- Uma moldura só para resposta, anexos e campo, com divisórias finas (`--line-2`) entre as partes. Borda `--control-border` (≥ 3:1 sobre o palco nos três temas), fundo `--bg-3`; ao passar o mouse, `--control-border-hover`; em foco, borda `--accent` + `--focus-shadow`, como os outros campos.
- **Sem permissão para escrever:** cadeado no lugar dos botões (que não fariam nada) e o motivo no próprio campo; a moldura fica neutra.
- **Resposta:** "Respondendo a Fulano" + trecho; o botão "@ Notificar / Sem notificar" é liga/desliga (`aria-pressed`).
- **Menções:** sugestões em lista (`role="listbox"`), setas e Enter escolhem, e o leitor de tela acompanha (`aria-activedescendant`).
- **Celular:** cartões de anexo menores; o teclado virtual encolhe a página (`interactive-widget=resizes-content`), e onde isso não existe (iPhone) a altura visível vira a altura do app (`--app-h`, em `shell.js`).

**Cabeçalho**
- Conversa direta: foto, nome (abre o perfil) e o status por extenso.
- Boas-vindas do canal com atalhos só para quem pode usar ("Convidar pessoas", "Editar canal"); da conversa direta, "Ver perfil".

**Imagem em tela cheia** (`ui.lightbox`): janela (`aria-modal`) com nome do arquivo, "Baixar original" e "Fechar" (40px) no topo; o foco começa em "Fechar", o Tab fica dentro dela e, ao fechar (botão, clique fora ou Esc), volta para a imagem da conversa.

### Perfis (Etapa 6)

Uma apresentação só (`profileView` em `profile.js`) para o **cartão** (ancorado; folha no celular e em telas de toque), o **perfil completo** (janela) e a **prévia** da edição. O banner é um componente único (`profileBanner` em `ui.js`) usado também no painel do usuário e em "Minha conta".

**Hierarquia (Etapa 12, "cartão de visita"):** banner baixo → abaixo dele, sem sobrepor, o avatar (com moldura) e, ao lado, nome (título `h2`), @usuário, presença por extenso, etiqueta de status e selos → conteúdo num painel recuado (`.pc-body`, `--bg-1`) → ações.
- **Banner:** a imagem da pessoa, ou uma "aura" feita da **cor do perfil** (`--pc-color`; sem cor, `--brand-gradient`) com dois feixes de luz finos. Alturas: cartão 116px, perfil completo 196px (136px no celular), painel 76px, conta 120px.
- **A cor do perfil só decora** (banner, contorno do cartão). Texto nunca fica na cor escolhida — a única exceção é o nome de quem tem Plus (cor do nome), e o auditor de contraste conta isso como "cor do usuário".
- **Selos** (`.pc-chip`): cargo no servidor aberto ("Dono do servidor", "Moderador do servidor"), "Você" e a relação com quem olha ("Amigos", "Pedido enviado", "Quer ser seu amigo", "Bloqueado"). Só o que a pessoa já sabe pelo próprio lado.
- **Campos vazios:** "Sobre mim" vazio só aparece no perfil completo ("Nada por aqui ainda.") e no seu próprio cartão (com "Escrever agora"). O cartão de quem não preencheu nada continua com nome, presença, datas e servidores em comum.
- **Dados:** só o que o servidor manda para quem olha (`publicUser`). Sem e-mail, preferências, validade do Plus ou cargo de administração. O "Sobre mim" é texto puro (as quebras de linha ficam).

**Ações** (`.pc-actions`): a principal em azul ("Enviar mensagem", ou "Editar perfil" no seu), a de amizade ao lado (Adicionar amigo / Cancelar pedido / Aceitar pedido / Desbloquear) e o resto em **"Mais ações"** (`.pc-more`, lista no próprio cartão; no perfil completo flutua): Recusar pedido, Remover amigo, Copiar nome de usuário, Bloquear (por último, em vermelho). Setas, Home e End andam na lista; Esc fecha só a lista. Confirmações (bloquear, remover amigo) fecham o cartão antes de abrir, para não ficarem atrás dele. Com bloqueio, "Enviar mensagem" some — e o servidor recusa mesmo assim.
- No cartão (340px) a ação principal ocupa a linha inteira; amizade e "Mais ações" ficam embaixo. No perfil completo ficam na mesma linha, ao lado do avatar; no celular, embaixo do nome, em largura total.

**Edição** (Configurações › Perfil): grupos com título e ícone (`.pe-group`): **Imagens**, **Identidade**, **Cores**, **Moldura**; prévia fixa ao lado ("Como os outros veem você" + "Nas conversas"); no tablet e no celular a prévia vai para baixo.
- **Imagens** (`.media-field`): miniatura real (avatar redondo, banner na largura do grupo), formatos e limite em MB, "Enviar/Trocar" e "Remover", progresso e mensagens no próprio campo. Imagem parada passa pela **janela de recorte** (`.crop-modal`): arrastar, roda do mouse, controle de aproximação, setas (Shift = passo maior) e + / −; o foco começa na área de recorte. O recorte é gerado de novo no aparelho (WebP; sem os dados escondidos da foto) com no máximo 512px (avatar) ou 1200px (banner). GIF e WebP/PNG animados vão sem recorte (recortar tiraria a animação); o servidor só aceita animado com Plus.
- **Textos:** contador (fica âmbar perto do limite), erro no campo (`.field-error`, `aria-invalid`) e "Limpar" no status.
- **Cores:** amostras redondas (`.swatch`, grupo de opção única: setas escolhem) + "Outra cor". Cor do nome sem Plus: amostras desabilitadas com o selo "Papo Plus". Com cor clara ou escura demais, aviso dizendo em qual tema o nome fica com menos de 3:1.
- **Salvar:** barra fixa no pé (`.save-bar`) só quando há alteração: "Descartar" e "Salvar alterações" (ocupado durante o envio). Erro fica na barra e o rascunho continua. Sair com alteração (Esc, X, outra aba ou fechar a página no navegador) pergunta **"Descartar alterações?"**, com o foco em "Continuar editando".
- **Papo Plus:** faixa no topo. Sem Plus: "Tudo aqui é gratuito, menos o que tem o selo Plus…" + "Conhecer o Papo Plus". Com Plus: "Papo Plus ativo · até …". Os benefícios citados são os que o servidor já confere (cor do nome, molduras exclusivas, avatar e banner animados); nada é liberado só pela interface.

**Toque:** com `max-width: 760px` ou `pointer: coarse`, ações, botões das imagens, barra de salvar, "Ver perfil completo", servidores em comum e itens de "Mais ações" têm 44px; amostras de cor, 44px; fechar o perfil, 40px.

### Configurações (Etapa 7)

A central fica em `papo/public/js/settings.js` (o perfil continua em `profile.js`). Grupos da navegação: **Conta** (Minha conta, Perfil, Privacidade e segurança, Dispositivos e sessões, Atividade, Papo Plus), **Aplicativo** (Aparência, Acessibilidade, Notificações, Voz e vídeo, Aplicativo e sistema) e **Administração** (só para quem administra).

- **Navegação** (`.settings-tab`): ícone num quadrado (`.st-icon`, azul na seção atual), nome (`.st-name`, quebra linha em vez de cortar) e, no celular, a descrição (`.st-desc`, que também quebra linha) e a seta (`.st-chevron`). A busca filtra por nome, descrição e palavras relacionadas. No celular a navegação vira lista (itens ≥ 60px, com o "X" de fechar no topo) e cada seção desliza por cima, com "voltar"; o painel fechado fica `visibility: hidden` (fora do Tab). O painel desliza com `left`, não com `transform`: um `transform` prenderia o "X" (`position: fixed`) ao painel fora da tela.
- **Página:** cabeçalho (`.settings-head`: `h2` + `.settings-lead`) e grupos (`.set-group`: título pequeno em caixa normal `.set-group-title`, ajuda opcional `.set-group-help`, status ou ação à direita). O conteúdo do grupo fica num cartão (`.set-card`, `--bg-1` com filete) ou solto (`.set-plain`, para cartões de escolha e listas).
- **Linha** (`.set-row`): rótulo (`.set-row-label`, semibold, `--text-strong`) e explicação (`.set-row-help`) à esquerda, controle à direita (`.set-row-control`). No celular o controle desce e selects ocupam a largura toda. Blocos com rótulo acima do controle: `.set-block` / `.set-field`. Um rótulo dentro do cartão nunca usa o estilo de sobrelinha (`.label`), que é do título do grupo.
- **Selos** (`.set-chip` + `ok`/`warn`/`info`): estado curto ao lado do rótulo ("Confirmado", "Ativa", "Este aparelho"). **Status de gravação** (`.set-status`, `role="status"`): "Salvando…", "Salvo" (some sozinho) ou o erro; escolhas recusadas pelo servidor voltam para o valor anterior.
- **Estados:** carregando (`.skeleton-row` com `.sk-icon`/`.sk-row-line`, `.sk-hero`), vazio (`.set-empty`: título + frase) e erro (`.set-error`, `role="alert"`, com "Tentar de novo").
- **Contraste alto** (`:root[data-contrast="high"]`) e **links sublinhados** (`:root[data-links="underline"]`) só trocam tokens: `--muted` e `--faint` passam a `--text`, os filetes sobem um degrau, a borda de controle usa a de foco/hover e `--focus-width` vai a 3px. Valem nos três temas.
- Alvos de toque no celular: itens da lista 60px; botões e selects nunca abaixo de 30px (conferido em `configuracoes.e2e.mjs` a 360px).
- **Coluna que encolhe** (Etapa 11): `.settings-content` tem `min-width: 0`. Sem isso, uma linha comprida (ex.: a prévia de uma
  mensagem denunciada) não deixava a coluna encolher e empurrava o botão de fechar ("ESC") para fora da janela entre 768 e
  1024px. Conteúdo novo nas Configurações deve encolher (texto com reticências ou quebra), nunca alargar a coluna.

### Papo Plus (Etapa 8)

Identidade própria do Plus em **azul e grafite**, sem cor nova: o violeta e o rosa antigos saíram. A página fica em `papo/public/js/plusPage.js` (classes `pl-`; o prefixo `pp-` continua sendo da prévia do perfil).

- **Tokens** (`tokens.css`): `--plus-1`/`--plus-2` e `--plus-solid-1`/`--plus-solid-2` apontam para o azul do app (`--blue-400/600`, `--blue-500/700`); `--plus-text` e `--plus-ring` (`--blue-300` no escuro, `--blue-700`/`--blue-600` no claro); painel grafite `--plus-bg` → `--plus-bg-2` (primitivos `--graphite-050…950`, neutros, quase sem o azul das superfícies), `--plus-surface`, `--plus-glow` (luz azul), `--plus-line` e `--plus-sheen` (filete). **Vitrine** das prévias: `--plus-stage*`, grafite escuro **nos três temas** (as cores de nome e as molduras aparecem como no app escuro); o texto dentro dela usa só `--plus-stage-text`, `--plus-stage-muted` e `--plus-stage-accent`.
- **Apresentação** (`.pl-hero`): painel grafite com filete e luz azul; selo `.pl-eyebrow` (azul sólido, branco ≥ 4,7:1), título `.pl-title`, texto e uma ação só (sem pressão: "Como conseguir o Plus" / "Ver planos" / "Personalizar meu perfil"). À direita, a **prévia** (`.pl-preview` > `.pl-stage`): o avatar da pessoa com a moldura escolhida, nome com o selo e as 5 molduras exclusivas (`.pl-pick`, 44px, `aria-pressed`); a legenda é anunciada (`aria-live`).
- **Benefícios** (`.pl-perks` > `.pl-perk`): ícone, título, selo (Plus / Ativo), prévia na vitrine (`.pl-perk-preview`: molduras de verdade, nome nas cores, selo, emojis do pacote, "de → para" dos limites; a única ilustração diz "Ilustração"), texto, Grátis × Plus (`.pl-perk-cmp`) e atalho para o grupo certo do Perfil (`data-anchor` nos grupos do editor).
- **Comparação** (`.pl-compare`): tabela com `caption` para leitor de tela; abaixo de 560px vira cartões (cada valor com o rótulo "Grátis"/"Plus" na frente) — nada de tabela vazando.
- **Planos** (`.pl-plans` > `.pl-plan`): só quando o servidor diz que a assinatura existe; preço e prazo vindos do servidor; "Pagamento único: não renova sozinho" × "Renova sozinho; cancele quando quiser".
- **Situação, pagamentos e histórico:** linhas das configurações (`.set-row`, `.set-chip`), `.pl-payment`, linha do tempo `.pl-history` (ponto azul = pagamento, cinza = equipe). Estados: carregando (`.pl-sk-*`), erro (`.set-error` com "Tentar de novo"), vazio ("Nada por aqui ainda.").
- **Apresentação no Perfil** (`openPlusShowcase`, ao tocar numa moldura exclusiva sem Plus) usa os mesmos tokens azuis e o texto depende de a assinatura existir.

### Central de denúncias, fila de envio e registro de atividades (Etapa 9)

Nenhum token novo: tudo usa os tokens e componentes que já existiam (botões, `set-chip`, `info-box`, `admin-log`, esqueletos). Funcionamento e regras em `docs/MODERACAO.md`.

- **Central de denúncias** (`papo/public/js/reports.js`, classes `dn-`), dentro das Configurações:
  - **Filtros** em pílulas (`.dn-filter`, `aria-pressed`; 44px de altura no celular), com contador vermelho sólido (`.dn-count`, o mesmo do contador de menções).
  - **Casos** como cartões-botão (`.dn-item`). Filete à esquerda na cor da situação: âmbar "Na fila", azul "Em análise". Trecho em até 2 linhas, lugar, data curta ("Hoje às 16:08", com a data completa na dica), autor e motivo.
  - **Detalhe** em blocos (`.dn-block`) numa grade que vira uma coluna em telas estreitas: mensagem denunciada (`.dn-bubble`), quem denunciou, decisão, autor e histórico do caso.
  - **Formulário de decisão** com contador de caracteres e caixa "Apagar a mensagem da conversa". Ela fica desabilitada com o motivo quando a conta não pode apagar.
  - **Estados:** carregando (esqueleto), vazio ("Nenhuma denúncia esperando análise.") e erro com "Tentar de novo".
  - **Foco:** ao abrir um caso, o foco vai para o título.
- **Contadores da equipe:**
  - na engrenagem do painel do usuário (`.dn-gear-badge`, com o número também no rótulo acessível);
  - ao lado de "Denúncias" no menu das Configurações (`.dn-nav-count`).
- **"Suas denúncias"** (Privacidade e segurança): linhas `.set-row` com selo de situação (`.set-chip`). Novo selo `.set-chip.danger`.
- **Fila de envio e rascunhos** (classes `ob-`):
  - na lista de canais e conversas, alerta vermelho (`.ob-flag.unsent`, `--danger-text`) para mensagem não enviada e lápis discreto (`.ob-flag.draft`, `--muted`) para rascunho;
  - os dois têm dica e texto para leitor de tela.
- **Registro de atividades** (`serverSettings.js`, classes `ra-`):
  - filtros em pílulas iguais às da central;
  - cada entrada com ícone do tipo, frase com quem fez e o alvo em destaque, detalhe em texto secundário e a data curta;
  - entradas da Moderação do Papo com o ícone em azul;
  - no celular, a data desce para baixo da frase.

### Friend-PC: transmissão de tela e interação (Etapa 10)

Funcionamento e regras em `docs/FRIEND-PC.md`. Só três grupos de token novos (cores das marcações, acima); o resto usa botões,
pílulas e menus que já existiam. O PAPO não foi redesenhado: a transmissão ganhou uma barra e uma camada.

- **Barra de quem compartilha** (`.fpc-sharebar`, dentro do palco, acima dos blocos): cartão `--bg-2` com borda `--line-2` e
  sombra nível 1. Da esquerda para a direita: ponto vermelho pulsante + "Ao vivo" + o que é compartilhado; pílulas
  (`.fpc-btn`, `--bg-4`) para som (`.warn` em âmbar quando pausado por risco de eco, `.na` quando não há som), interação
  (interruptor `.fpc-switch` azul quando ligada), quem está vendo (`.fpc-count`), qualidade (com o que sai de verdade em
  `.fpc-now`), trocar e limpar; **Parar** em vermelho sólido sempre à direita. Pedidos para interagir aparecem como uma linha
  `.fpc-request` logo abaixo ("Permitir" em azul, "Agora não" discreto). Consulta de contêiner: a 880px os rótulos viram só
  ícones (com dica e nome acessível), a 520px a barra quebra em duas linhas sem cortar nada.
- **Bloco da tela de quem assiste**: o rótulo ganha a foto de quem transmite (`.fpc-label-avatar`), o selo AO VIVO, o estado do
  som (`.fpc-audio-ind`, alto-falante riscado = sem som) e a qualidade recebida (`.fpc-q`).
- **Ferramentas sobre o vídeo** (`.fpc-tools`, canto superior esquerdo, fundo `--overlay-media` com desfoque): ponteiro,
  desenhar, destacar área, apontar; separador; limpar as minhas, limpar de todos (só o dono), esconder; "Sair". Aparecem ao
  passar o mouse, em destaque ou com uma ferramenta ligada; em blocos com menos de 560px as ações secundárias vão para "⋯".
  Ferramenta ligada em azul (`.fpc-tool.on`). Sem interação: chip "Interação desligada" + "Pedir para interagir".
- **Camada de marcações** (`.fpc-layer` + `<canvas>`): só desenha sobre a área real da imagem (sem as faixas pretas). Traços
  arredondados (a partir de 2,5px, proporcionais ao tamanho da imagem), destaque em retângulo com preenchimento leve (16%),
  sinal em anéis que se expandem (estático com movimento
  reduzido), ponteiro em seta com o nome da pessoa numa etiqueta. Todas as marcas têm halo escuro para ler sobre telas claras
  e escuras. As cores são as mesmas nos três temas, porque ficam sobre a imagem compartilhada, não sobre a interface.
- **Quem está vendo** (popover `.fpc-viewers`): foto, nome, "vendo agora" / "não está olhando" e o interruptor "Pode interagir"
  por pessoa.
- **Estados**: "Conectando…" e "Sem conexão com X" no bloco; aviso do motivo ao parar sozinho; som pausado explicado na dica.
- **Aviso "Você está compartilhando a tela inteira"** (prévia escondida): em blocos baixos o texto some e fica só o botão
  "Mostrar prévia", sem encostar na legenda (consulta de contêiner `tile-off`).

---

## 8. Acessibilidade

| Regra | Como |
|---|---|
| Contraste AA | Texto ≥ 4,5:1 (≥ 3:1 a partir de 24px, ou 18,66px em negrito); bordas de campo, anel de foco, ícones e indicadores ≥ 3:1, nos três temas |
| Foco visível | `:focus-visible` com anel de 2px `--focus-ring` e afastamento de 2px; campos usam borda azul + halo; itens de menu usam fundo azul |
| Teclado | Tab percorre os controles na ordem da tela; Esc fecha janelas, menus e configurações; setas nos grupos de opções e menus; nas janelas o Tab não escapa para trás e o foco volta para quem abriu |
| Desabilitado | `:disabled` com `--disabled-opacity` (0,5) e cursor `not-allowed`; texto desabilitado é isento de contraste mínimo |
| Movimento reduzido | `prefers-reduced-motion` do sistema ou "Reduzir" em Configurações › Acessibilidade zeram as durações (`--t*` = 0) e encurtam animações para 1ms |
| Legibilidade | Inter com espaçamento negativo só em títulos; corpo 14,5px; mensagens ajustáveis de 12 a 20px; escala geral de 80% a 130% (Configurações › Acessibilidade) |
| Contraste alto | Opção em Acessibilidade (Etapa 7): textos secundários na cor do texto, filetes e bordas mais fortes, anel de foco de 3px; salvo na conta (ou só no aparelho) |
| Links | "Sempre sublinhar links" (Etapa 7): links reconhecíveis sem depender só da cor |
| Responsivo | Tablet (≤ 1100px) e celular (≤ 760px) em `app.css` (seção 7); sem rolagem lateral de 360 a 1920px |

Limites conhecidos:
- ~~Campos de busca sem borda de 3:1.~~ Resolvido na Etapa 4: todos os campos de busca têm borda `--control-border` (medido de 3,3:1 a 4,1:1 nos três temas por `redesign.e2e.mjs`).
- ~~O campo de mensagem (`.composer`) ainda tem filete discreto (`--line`).~~ Resolvido na Etapa 5: moldura com `--control-border` (medido de 3,3:1 a 4,1:1 nos três temas por `conversas.e2e.mjs`).

---

## 9. Testes

| Teste | O que garante |
|---|---|
| `papo/test/design-tokens.test.js` (suíte do servidor) | Tokens obrigatórios por categoria e estrutura igual nos três temas; nenhuma cor solta nem cor antiga; toda `var()` definida; fonte local com licença e igual à do site; ordem das folhas; o roxo antigo do logo em lugar nenhum (Etapa 12); abas de emoji com ícones. Etapa 4: campos de busca com a borda de controle e o foco padrão, moldura e palco, seleção em azul, nenhum `outline` fixo na barra de servidores, `aria-expanded` no menu do servidor. Etapa 5: moldura do campo de mensagem, folha do celular com itens de toque, teclado virtual, selo do canal privado vindo do servidor, abas de Amigos sem nada cobrindo o contador e emoji grande. Etapa 6: perfil sem HTML de texto, toda classe do perfil com estilo, cor do perfil só como decoração, alvos de toque de 44px, números do Plus vindos do catálogo e proteção de alterações não salvas. Etapa 7: configurações sem HTML de texto e sem `append` nativo (que escreveria "null"), toda classe nova com estilo, contraste alto só com tokens, sessões sem código interno na tela, nenhum botão de 2FA. Etapa 9: central de denúncias e fila sem HTML de texto, toda classe `dn-`, `ra-` e `ob-` com estilo, fila por conta apagada ao sair, fila mais curta que o nonce do servidor. Etapa 10: Friend-PC sem HTML de texto e sem itens vazios no `append` nativo, toda classe `fpc-` com estilo, protocolo e limites, nada gravado e nenhum comando ao sistema, som do app sem o "loopback" puro, cores das marcações só por tokens |
| `papo/test/e2e/design-system.e2e.mjs` (navegador) | Contraste medido no Chrome em todo texto e ícone das telas reais nos três temas, com controle negativo; matriz de tokens; componentes seguindo o tema; foco visível; Esc; desabilitado; movimento reduzido; Inter carregada; celular 360/390px; botão ocupado; central de denúncias, detalhe do caso e registro de atividades (Etapa 9); nenhum erro de JavaScript |
| `papo/test/e2e/redesign.e2e.mjs` (navegador) | Interface principal em 1920, 1440, 1366, 1024, 820, 390 e 360px: sem rolagem lateral, palco recuado (ou tela cheia no celular), cabeçalhos alinhados, nome do usuário sem corte, membros ao lado ou em gaveta; campos de busca ≥ 3:1 nos três temas; seleção em azul; menus, busca, Ctrl+K e gavetas funcionando; anel de foco na barra de servidores; "Adicionar amigo" à vista no celular; movimento reduzido; nenhum erro de JavaScript |
| `papo/test/e2e/conversas.e2e.mjs` (navegador, Etapa 5) | Quatro contas (dono, moderadora, membro liberado, membro sem acesso): cadeado do canal privado e isolamento; menus só com as ações permitidas; criar, renomear, mover e excluir categoria e canal pela interface, com o servidor recusando quem não pode; categoria recolhida com menção; teclado na lista de mensagens; responder sem notificar; fixar; emoji grande; moldura do campo ≥ 3:1 e foco nos três temas; campo sem permissão; imagem em tela cheia; cabeçalho da conversa direta; celular 390/360 com toque de verdade (folha, itens ≥ 44px, reações rápidas); nenhum erro de JavaScript |
| `papo/test/perfis.test.js` (suíte do servidor, Etapa 6) | O que os outros veem (nenhum dado privado), quem pode ver (404 sem servidor, conversa ou amizade em comum), "Invisível" como offline, ninguém edita o perfil de outra pessoa, imagem de outra pessoa ou de outro tipo recusada, WebP do recorte aceito, animado só com Plus, validação dos campos, bio como texto, cor do nome só com Plus (e some quando o Plus acaba), o gratuito continua gratuito, limites de 8/16 MB |
| `papo/test/e2e/perfis.e2e.mjs` (navegador, Etapa 6) | Cinco contas (comum, visitante, Plus, sem permissão e administração): cartão e perfil completo, amizade, "Mais ações" pelo teclado, bloquear e desbloquear (o servidor recusa conversa), estranho sem acesso; edição com validação, prévia, cores, recorte (Aplicar, Cancelar, teclado, arquivo quadrado e 5:2), GIF recusado sem Plus, erro ao salvar sem perder o rascunho, "Descartar alterações?" por Esc, X e troca de aba; Plus com cor do nome vista pelos outros e aviso de contraste; 1920 a 360px; contraste AA nos três temas; movimento reduzido; nenhum erro de JavaScript |
| `papo/test/configuracoes.test.js` (suíte do servidor, Etapa 7) | Sessões: lista sem token, hash ou CSRF; encerrar uma, "todas as outras", não encerrar a atual por ali, sessão de outra pessoa ou já vencida dá 404; o aparelho encerrado perde o acesso e recebe `session_end` na hora; troca de senha derruba os outros na hora; uso e renovação. Privacidade de pedidos de amizade e de conversas novas conferida no servidor (antes do bloqueio); validação das configurações novas e ninguém vê as de outra pessoa; nível de notificação por servidor só para membros |
| `papo/test/e2e/configuracoes.e2e.mjs` (navegador, Etapa 7) | Ordem das seções, cabeçalho de cada página, nada de "null" na tela, busca, endereço antigo "atalhos", foco pelo teclado; e-mail mascarado; encerrar sessões desconecta o outro aparelho na hora (vai para /entrar com aviso) e o cookie dele deixa de valer; erro com "Tentar de novo"; privacidade vale no servidor e volta sozinha se o servidor recusar; desbloquear; notificação por servidor e tipos de aviso gravados; contraste alto e links sublinhados mudam o CSS e ficam salvos; celular 360px em todas as seções; Administração só para quem administra; nenhum erro de JavaScript |
| `papo/test/design-tokens.test.js` › Papo Plus (Etapa 8) | Tokens do Plus em azul e grafite (nenhum violeta/rosa no app e no Desktop); vitrine grafite nos três temas; página sem HTML de texto nem `append` nativo; toda classe `pl-` com estilo; nada de preço, número de assinantes ou depoimento escrito à mão; pagamento só por endereço devolvido pelo servidor; nenhum segredo de pagamento no app |
| `papo/test/e2e/plus.e2e.mjs` (navegador, Etapa 8) | Página do Plus sem e com assinatura (provedor de teste), prévia, atalhos, teclado, movimento reduzido, manipulação pelo cliente, ativação ao vivo, cancelamento, administração; 1920 a 360px sem nada vazando (comparação em cartões no celular); contraste AA medido no painel, na vitrine, nos benefícios e na comparação nos três temas |
| `papo/test/e2e/friendpc.e2e.mjs` (navegador, Etapa 10) | Barra de quem compartilha e ferramentas sobre o vídeo em 1920, 1440, 1280, 1024, 768, 390 e 360px sem rolagem lateral, sem corte e sem texto quebrado ("null"); contraste AA medido na barra e nas ferramentas sobre o vídeo nos três temas; o resto do comportamento em `docs/FRIEND-PC.md` |
| `papo/test/e2e/auditoria-final.e2e.mjs` (navegador, Etapa 11) | 12 telas (conversas, amigos, perfil, Configurações, Plus, Denúncias, Painel, Registro de atividades, palco da chamada) × 1920, 1440, 1366, 1280, 1024, 820, 768, 390 e 360px × três temas: sem rolagem lateral na página nem em áreas internas (só barras de abas e código podem rolar de lado), nenhum controle cortado pela borda, nenhum texto cortado sem reticências, nada de "undefined/null/NaN" na tela, contraste AA de todo texto e ícone, nenhum erro de JavaScript; e 25 repetições de trocar canal, Configurações e perfil sem acumular ouvintes, nós, intervalos ou memória |
| `desktop/test/design-tokens.test.js` | Cópias de tokens e fonte do Desktop idênticas; CSP com `font-src 'self'`; cor das janelas do Electron igual aos tokens |

Capturas de cada tela em cada tema: `SHOTS=pasta npm run test:e2e -- design-system.e2e.mjs redesign.e2e.mjs`.
