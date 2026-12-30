# Identidade visual do PAPO

Guia da marca e da aparência do PAPO, criado na Etapa 12 (dezembro de 2026). Vale para o aplicativo web, o aplicativo de
Windows e, numa próxima etapa, para o site. Os valores técnicos (cores exatas, tamanhos) moram em
`papo/public/css/tokens.css`; este guia explica **o que** cada peça é e **como** usar.

O PAPO é um produto independente. Ele tem a mesma função de outros aplicativos de conversa (servidores, canais, voz),
mas a aparência, o símbolo, os textos e a organização das telas são próprios. Ao criar algo novo, siga este guia e não
copie a aparência de outro aplicativo.

---

## 1. Conceito da marca

**"Conversa boa, sem barulho."** O PAPO é um lugar para conversar com os amigos e com a comunidade, com cara de produto
sério e bem acabado, mas sem frieza.

| Atributo | Na prática |
|---|---|
| **Profissional e calmo** | Superfícies em grafite azulado; nada de cores berrantes; brilhos só na entrada e no Plus |
| **Azul com propósito** | O azul aparece onde há ação, seleção ou foco. O resto da tela é neutro |
| **Brasileiro, sem caricatura** | Textos naturais em português do Brasil, com leveza e sem gíria pesada |
| **Acessível** | Contraste alto nos três temas e estados que não dependem só da cor |
| **Movimento discreto** | Animações curtas, que respeitam "reduzir movimento" |

O que o PAPO **não** é: infantil, "futurista genérico" (neon, robôs, circuitos) ou a cópia de outro aplicativo.

---

## 2. Logo: o símbolo "Balão-P"

O símbolo é a letra **P** desenhada como um **balão de fala**: a perna do P é a ponta do balão e o miolo vazado é o
"o" de "papo". É uma forma só, sem rosto e sem personagem.

- **Arquivos:** `papo/public/img/logo.svg` (gradiente azul), `papo/public/img/logo-white.svg` (branco),
  `desktop/pages/logo.svg` (cópia idêntica do primeiro).
- **Ícone de aplicativo:** símbolo azul sobre placa grafite de cantos arredondados (`build/icon.png`,
  `build/icon.ico`, `papo/public/img/icon-192.png` e `icon-512.png`).
- **Gerar de novo:** `node papo/scripts/gerar-imagens.js` (SVGs) e `node papo/scripts/gerar-icones.mjs` (PNGs e ICO).
  O traçado fica num lugar só (`MARK` em `gerar-imagens.js`).
- **Nome:** "PAPO" em textos de marca e títulos; "Papo" em frases corridas. A palavra ao lado do símbolo usa Inter,
  peso 800.

### Tamanhos e respiro

| Uso | Tamanho mínimo | Respiro em volta |
|---|---|---|
| Símbolo solto (cabeçalho, entrada) | 16 px | ¼ da largura do símbolo |
| Ícone de aplicativo (placa) | 16 px | a própria placa (o símbolo ocupa de 62 a 74%) |
| Favicon | 16 e 32 px | — |

Abaixo de 24 px o símbolo cresce dentro da placa para continuar legível (isso já está no gerador).

### Fundos

- **Escuro (grafite):** símbolo em gradiente azul ou branco.
- **Claro:** símbolo em gradiente azul.
- **Sobre o azul da marca:** só o branco. Evite o branco sobre azul em placa quadrada como ícone de aplicativo: pode
  lembrar uma placa de estacionamento. Por isso o ícone do aplicativo usa a placa **grafite**.

---

## 3. Paleta

A tela é quase toda neutra (grafite azulado). O azul é reservado para **ações, seleção e foco**.

### Azuis da marca

| Nome | Token | Cor | Uso |
|---|---|---|---|
| Azul principal | `--blue-500` | `#2a6af5` | Botões principais, item selecionado, anel da doca |
| Azul de destaque | `--blue-400` | `#6aaeff` | Anel de foco, brilhos, topo do gradiente do símbolo |
| Azul profundo | `--blue-700` | `#1b50cc` | Base do gradiente do símbolo; texto azul no tema Claro |
| Azul claro | `--blue-300` | `#8fb8ff` | Texto azul (links, item ativo) nos temas escuros |
| Gradiente da marca | `--brand-gradient` | 400 → 500 → 700 | Símbolo, banner padrão do perfil, Plus |

### Superfícies (tema Escuro)

| Camada | Token | Cor |
|---|---|---|
| Moldura (fundo da janela) | `--bg-1` | `#10141c` |
| Palco e doca (cartões principais) | `--bg-2` | `#151a23` |
| Menus e janelas flutuantes | `--bg-elev` | `#181d27` |
| Caixas sobre o palco | `--bg-3` | `#1b212c` |
| Botões secundários | `--bg-4` | `#242b38` |

### Estados

Verde (`--success`, online), âmbar (`--warning`, ausente), vermelho (`--danger`, não perturbe e ações destrutivas) e
cinza (`--status-offline`). O vermelho nunca é usado como cor de marca.

Toda cor da interface vem de um token. Os testes (`papo/test/design-tokens.test.js`) recusam cor solta nas folhas de
estilo e recusam o roxo antigo do logo (`#6b62f6`).

---

## 4. Tipografia

- **Fonte:** Inter (licença SIL Open Font License 1.1), servida pelo próprio PAPO (`papo/public/fonts/`), sem serviço de
  terceiros. Reserva: Segoe UI e a fonte do sistema.
- **Pesos:** 400 (texto), 500/600 (rótulos e botões), 700 (títulos), 800 (nome da marca).
- **Caixa:** títulos e rótulos em **caixa normal** ("Canais de texto", "Online", "Servidores em comum").
  Caixa alta só em etiquetas muito curtas (ex.: "PAPO PLUS").
- **Números:** contadores usam algarismos de largura fixa (`font-variant-numeric: tabular-nums`).

---

## 5. Avatares padrão

Quem não envia foto recebe um de cinco **padrões geométricos**. Cada um tem cor **e** desenho próprios, para dois
avatares vizinhos se distinguirem mesmo para quem não diferencia cores.

| Arquivo | Nome | Cor de fundo | Desenho |
|---|---|---|---|
| `avatar-0.svg` | Horizonte | azul `#2a6af5` | sol nascendo |
| `avatar-1.svg` | Facetas | grafite `#3b4558` | planos diagonais |
| `avatar-2.svg` | Correnteza | verde-azulado `#13857a` | faixas diagonais |
| `avatar-3.svg` | Mosaico | âmbar `#b86f0c` | quadrantes |
| `avatar-4.svg` | Losango | rosa `#c4435d` | losango com ponto |

- O avatar é recortado em círculo; os desenhos ficam longe dos cantos.
- O avatar padrão **não** usa o símbolo do PAPO nem tem rosto.
- Fotos enviadas pelas pessoas continuam exatamente como estão.

---

## 6. Presença (status)

Cada estado tem uma **forma** diferente (dá para distinguir sem cor) e uma cor:

| Estado | Forma | Cor |
|---|---|---|
| Online | círculo cheio | verde |
| Ausente | círculo com duas barras vazadas (pausa) | âmbar |
| Não perturbe | quadrado de cantos arredondados | vermelho |
| Invisível / Offline | traço horizontal | cinza |

- As formas são máscaras em `papo/public/css/components.css` (`--sig-online`, `--sig-idle`, `--sig-dnd`,
  `--sig-offline`); a cor vem de `--status-*`. Não desenhe status com outras formas.
- No canto do avatar, o sinal fica num recorte da cor do fundo (`--ring`).
- Sempre que houver espaço, o status também aparece **por extenso** ("Online", "Não perturbe").

---

## 7. Ícones

- Ícones próprios, de traço simples, em grade de 24×24 (`papo/public/js/icons.js`), na cor do texto ao redor.
- Dono do servidor: **chave**. A **coroa** fica para a administração do Papo.
- Em menus, o ícone vai **à esquerda** do texto.
- Emojis padrão são os do sistema (Unicode); os 22 emojis do Papo Plus são desenhos do projeto
  (`papo/public/emoji/plus/`), nos azuis da paleta. Os balões com carinha são personagens dos emojis, não o símbolo:
  não use um deles como logo nem como avatar padrão.

---

## 8. Componentes (assinatura do PAPO)

| Peça | Como é no PAPO |
|---|---|
| **Doca** | Cartão vertical recuado à esquerda, irmão do palco. Servidores rolam em cima; no pé, microfone, fone e engrenagem empilhados num trilho e, por último, o seu avatar (abre o painel com status, perfil e configurações) |
| **Seleção na doca** | Traço azul **debaixo** do ícone e anel azul. Ponto = não lido; traço curto = passar o mouse |
| **Lateral** | Miniatura do servidor antes do nome; categorias em caixa normal com a seta **depois** do nome; ponto de não lido no fim da linha do canal |
| **Grupos de membros** | Nome do grupo + contador numa etiqueta ("Online 3"), sem travessão |
| **Conversa** | Boas-vindas com "Canal de texto" em azul e "Aqui começa o #canal"; avisos de entrada com selo redondo; resposta com barra de citação reta; menção a você em faixa azul suave com filetes em cima e embaixo |
| **Novas mensagens** | Etiqueta azul "Novas mensagens" no centro, com filetes dos dois lados |
| **Menus** | Ícone à esquerda; passar o mouse = cinza neutro; foco do teclado = azul suave com anel |
| **Configurações** | Janela grande centrada sobre a tela, com barra de título própria (ícone, "Configurações / seção", tecla Esc e Fechar). No celular, tela cheia |
| **Perfil** | "Cartão de visita": banner baixo; abaixo dele, sem sobrepor, avatar ao lado do nome, @usuário, presença por extenso e **etiqueta de status** (sem balão de pensamento) |
| **Amigos** | Online, Todos, Pendentes e Bloqueados num controle segmentado; "Adicionar amigo" à parte; faixa "Acontecendo agora" no alto da lista |
| **Chamada** | Barra de controles flutuante (cartão com sombra), botões em quadrado arredondado e "desconectar" como pílula vermelha; cartão "Na chamada" com filete verde no pé da lateral |

Detalhes técnicos de cada componente: `docs/DESIGN-SYSTEM.md`.

---

## 9. Temas: Escuro, Meia-noite e Claro

| Regra | Escuro | Meia-noite | Claro |
|---|---|---|---|
| Fundo | grafite azulado | quase preto (bom em OLED) | cinza-azulado muito claro |
| Palco e doca | um tom acima da moldura | um tom acima | branco |
| Texto azul | `--blue-300` | `--blue-300` | `--blue-700` |
| Símbolo | gradiente ou branco | gradiente ou branco | gradiente |

- Os três temas têm **os mesmos tokens** (os testes conferem).
- Contraste mínimo: texto 4,5:1; ícones, filetes de controle e anel de foco 3:1.
- Nunca escreva uma cor fixa só para um tema: use o token, que já muda sozinho.

---

## 10. Uso correto e uso incorreto

### Uso correto

- Símbolo em gradiente azul sobre grafite ou sobre branco, com respiro em volta.
- Símbolo branco sobre o gradiente azul da marca (ex.: banner).
- Ícone do aplicativo: símbolo azul na placa grafite.
- Azul só em ação, seleção e foco; o resto da tela em tons neutros.
- Status com forma **e** cor; sempre que couber, também por extenso.
- Textos curtos, naturais e em português do Brasil ("De volta ao papo", "Acontecendo agora").

### Uso incorreto

- Esticar, girar, contornar, aplicar sombra ou mudar as cores do símbolo.
- Colocar o símbolo de volta no roxo antigo (`#6b62f6`) ou em qualquer cor fora dos azuis da marca.
- Desenhar um rosto, olhos ou personagem no símbolo ou nos avatares padrão.
- Usar o símbolo do PAPO como avatar padrão de pessoas.
- Representar status só pela cor, ou com lua, anel vazado ou círculo com traço.
- Encher a tela de azul (fundos azuis, textos azuis em parágrafos).
- Copiar telas, ícones, sons, textos ou combinações de cor de outro aplicativo.
- Escrever com gíria pesada, em tom infantil ou traduzindo frases prontas de outro aplicativo.

---

## 11. Arquivos da marca

| O quê | Onde |
|---|---|
| Símbolo (SVG) | `papo/public/img/logo.svg`, `logo-white.svg`, `desktop/pages/logo.svg` |
| Ícones do aplicativo | `build/icon.png`, `build/icon.ico`, `papo/public/img/icon-192.png`, `icon-512.png` |
| Avatares padrão | `papo/public/img/avatar-0.svg` … `avatar-4.svg` |
| Geradores | `papo/scripts/gerar-imagens.js`, `papo/scripts/gerar-icones.mjs` |
| Cores, tipografia, raios | `papo/public/css/tokens.css` (cópia idêntica em `desktop/pages/css/tokens.css`) |
| Sinais de presença | `papo/public/css/components.css` |
| Origem e licença de cada recurso | `docs/ATIVOS-DE-TERCEIROS.md` |
| Por que a marca mudou | `docs/RELATORIO-IDENTIDADE-VISUAL.md` |

### Site (`site/`)

O site **não** foi alterado nesta etapa e ainda usa o logo antigo e o roxo da versão anterior. Ver a lista do que
precisa acompanhar a marca nova em `docs/RELATORIO-IDENTIDADE-VISUAL.md` (seção 9).
