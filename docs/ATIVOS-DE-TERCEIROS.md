# Recursos de terceiros, origens e licenças

Inventário feito na Etapa 12 (29/12/2026). Lista o que **não** foi criado neste projeto, de onde veio e sob qual
licença, e registra a situação dos recursos que o projeto considera próprios. Não é parecer jurídico: os pontos
marcados como **pendente** precisam de confirmação antes de um lançamento comercial.

Legenda da coluna "Situação":
- **Licença conferida**: a licença foi lida no próprio arquivo ou pacote e está registrada abaixo.
- **Próprio (registro no repositório)**: criado neste projeto. A evidência é o histórico do git e o gerador no
  repositório. Isso não prova autoria perante terceiros (ver seção 6).
- **Pendente**: falta verificar ou documentar.

---

## 1. Fontes

| Recurso | Onde | Origem | Licença | Situação |
|---|---|---|---|---|
| Inter (peso variável 100–900, subconjunto latino) | `papo/public/fonts/inter-latin-wght-normal.woff2`; cópias idênticas em `desktop/pages/fonts/` e `site/fonts/` | The Inter Project Authors (github.com/rsms/inter), via pacote npm `@fontsource-variable/inter` 5.3.2 | SIL Open Font License 1.1, texto em `LICENSE-Inter-OFL.txt` ao lado de cada cópia | Licença conferida |
| Fontes de reserva (Segoe UI, fonte do sistema) | Só citadas no CSS | Sistema operacional de quem usa | Licença do sistema; o PAPO não distribui esses arquivos | Licença conferida (não distribuídas) |

A OFL permite usar, embutir e redistribuir, inclusive em produto comercial. Só não permite vender a fonte sozinha nem
dar o nome "Inter" a uma versão modificada. O arquivo de licença precisa continuar ao lado da fonte.

---

## 2. Imagens, símbolo, ícones e emojis

| Recurso | Onde | Origem | Situação |
|---|---|---|---|
| Símbolo "Balão-P" (logo), versão branca e cópia do Desktop | `papo/public/img/logo.svg`, `logo-white.svg`, `desktop/pages/logo.svg` | Desenhado na Etapa 12; o traçado está em `papo/scripts/gerar-imagens.js` (`MARK`) | Próprio (registro no repositório); **pendente**: busca de anterioridade de marca (seção 6) |
| Ícones do aplicativo (PWA, janela, instalador) | `papo/public/img/icon-192.png`, `icon-512.png`, `build/icon.png`, `build/icon.ico` | Gerados do símbolo por `papo/scripts/gerar-icones.mjs` | Próprio (registro no repositório) |
| Avatares padrão (5 padrões geométricos) | `papo/public/img/avatar-0.svg` … `avatar-4.svg` | Desenhados na Etapa 12 (`AVATARS` em `gerar-imagens.js`) | Próprio (registro no repositório) |
| Ícones da interface (traço 24×24) | `papo/public/js/icons.js` | Escritos neste repositório (primeiro registro: 08/12/2026). O arquivo diz "ícones próprios" | **Pendente**: comparar os desenhos com bibliotecas abertas de ícones (ex.: Lucide, Feather, Tabler). Formas simples (lixeira, engrenagem, microfone) costumam coincidir; se algum traçado for igual, registrar a licença (todas essas são MIT/ISC) ou redesenhar |
| Ícone "chave" (dono do servidor) | `papo/public/js/icons.js` (`key`) | Desenhado na Etapa 12 | Próprio (registro no repositório) |
| Sinais de presença (círculo, pausa, quadrado, traço) | `papo/public/css/components.css` (`--sig-*`) | Desenhados na Etapa 12 (formas geométricas básicas) | Próprio (registro no repositório) |
| 22 emojis do Papo Plus | `papo/public/emoji/plus/*.svg` | Gerados por `papo/scripts/gerar-imagens.js` (primeiro registro: 08/12/2026). Na Etapa 12 as cores lilás e violeta da marca antiga deram lugar aos azuis da paleta; desenhos, nomes e animações continuam os mesmos | Próprio (registro no repositório) |
| Emojis padrão (Unicode) | Desenhados pela fonte de emoji do sistema de quem usa | Sistema operacional (Windows: Segoe UI Emoji; Android/iOS: fontes do sistema) | Licença do sistema; o PAPO não distribui imagens desses emojis |
| Molduras de perfil (arte em CSS) | `papo/public/js/frames.js`, `papo/public/css/frames.css` | Escritas neste repositório (primeiro registro: 18/12/2026) | Próprio (registro no repositório) |
| Capas de jogos na atividade ("Jogando…") | Baixadas na hora pelo servidor, a partir do catálogo público da Steam | Editoras dos jogos / Valve | **Pendente (avaliação jurídica)**: são marcas e obras de terceiros exibidas para identificar o jogo; confirmar se o uso está coberto pelos termos da Steam e pelo uso informativo |
| Imagens enviadas pelas pessoas (avatares, banners, anexos, ícones de servidor) | Armazenamento do PAPO | As próprias pessoas | Regidas pelos Termos de Uso (`papo/public/legal/termos.html`) |

---

## 3. Sons

| Recurso | Onde | Origem | Situação |
|---|---|---|---|
| Sons do aplicativo (mensagem, menção, entrar e sair de chamada, silenciar e ativar o microfone, toque de chamada) | `papo/public/js/sounds.js` | Gerados na hora por síntese (Web Audio, osciladores), sem arquivo de áudio | Próprio (registro no repositório) |
| Música do site | `site/audio/solarflex-brazilian-phonk-phonk-558230.mp3` | "Brazilian Phonk", SolarFLEX, Pixabay (faixa 558230) | Pixabay Content License, conferida em 22/12/2026 (`site/audio/LEIA-ME.txt`). Só o site usa; o aplicativo não |

---

## 4. Bibliotecas de código distribuídas com o PAPO

Contagem feita em 29/12/2026 lendo o `package.json` de cada pacote instalado (dependências de produção e as
dependências delas).

### Servidor (`papo/package.json`): 57 pacotes

| Licença | Pacotes |
|---|---|
| Apache-2.0 (25) | `@aws-sdk/client-s3` e os pacotes `@aws-sdk/*`, `@smithy/*` e `@aws/lambda-invoke-store` que ele traz; `ecdsa-sig-formatter` |
| MIT (24) | `pg` e família (`pg-pool`, `pg-protocol`, `pg-types`, `pg-connection-string`, `pgpass`, `postgres-*`), `asn1.js`, `bn.js`, `http_ece`, `https-proxy-agent`, `agent-base`, `jws`, `jwa`, `minimist`, `bowser`, `debug`, `ms`, `safe-buffer`, `safer-buffer`, `xtend` |
| ISC (4) | `pg-int8`, `split2`, `inherits`, `minimalistic-assert` |
| MPL-2.0 (1) | `web-push` |
| MIT-0 (1) | `nodemailer` |
| 0BSD (1) | `tslib` |
| BSD-3-Clause (1) | `buffer-equal-constant-time` |

### Aplicativo de Windows (`package.json` da raiz): 16 pacotes + Electron

| Licença | Pacotes |
|---|---|
| MIT (12) | `electron-updater`, `builder-util-runtime`, `fs-extra`, `jsonfile`, `universalify`, `js-yaml`, `lazy-val`, `lodash.escaperegexp`, `lodash.isequal`, `tiny-typed-emitter`, `debug`, `ms` |
| BlueOak-1.0.0 (2) | `graceful-fs`, `sax` |
| ISC (1) | `semver` |
| Python-2.0 (1) | `argparse` |
| MIT | Electron (vai dentro do instalador, junto com o Chromium e o Node.js) |

Ferramentas só de desenvolvimento e testes (não vão para quem usa): `electron-builder` (MIT), `playwright-core`
(Apache-2.0), `embedded-postgres` e `@electric-sql/pglite` (bancos temporários dos testes).

### Avisos de licença

- **Apache-2.0, MIT, ISC, BSD, BlueOak, 0BSD, MIT-0, Python-2.0:** permitem uso comercial. A maioria pede que o aviso
  de copyright e a licença acompanhem o software distribuído. No servidor os pacotes não são distribuídos a quem
  usa (rodam no servidor); no instalador de Windows vão dentro do pacote.
- **MPL-2.0 (`web-push`):** permite uso comercial; se o próprio arquivo do pacote for alterado, a alteração precisa
  ser publicada sob a MPL. O PAPO usa o pacote sem alterar.
- **Electron/Chromium:** o instalador gerado pelo `electron-builder` inclui `LICENSE.electron.txt` e
  `LICENSES.chromium.html`. **Pendente:** conferir, no próximo instalador, que esses dois arquivos estão dentro do
  pacote e citar a tela "Sobre" ou a pasta de instalação onde eles ficam.
- **Pendente:** gerar um arquivo único de avisos (por exemplo `TERCEIROS.txt`) com o texto das licenças dos pacotes
  distribuídos no instalador.

---

## 5. Nenhum recurso de outro aplicativo de conversa

Conferido na Etapa 12:

- Nenhum logo, ícone, som, ilustração, fonte própria ou arquivo de outro aplicativo de conversa está no projeto.
- A interface não cita outro aplicativo (o teste `papo/test/identidade-visual.test.js` confere os arquivos do
  aplicativo web).
- Única menção funcional: `desktop/activity.js` reconhece programas abertos no Windows (jogos, música, navegadores e
  outros aplicativos, inclusive aplicativos de conversa) para preencher a atividade "Usando…". Isso é detecção do nome
  do programa, sem usar imagem ou marca dele.
- O roxo antigo do logo (`#6b62f6`, próximo da cor de marca de outro aplicativo) saiu do aplicativo e do Desktop.
  Ainda aparece no site (`site/`), que não foi alterado nesta etapa.

---

## 6. Autoria que ainda precisa de comprovação

| Item | O que existe hoje | O que falta |
|---|---|---|
| Símbolo "Balão-P" | Gerador e histórico no repositório; pranchas de conceito da Etapa 12 | Busca de anterioridade no INPI (e, se houver plano internacional, no EUIPO/USPTO) nas classes 9, 38 e 42; há marcas com "P" azul em balão no mercado |
| Nome "PAPO" | Uso no produto | Busca e pedido de registro no INPI |
| Ícones da interface | Arquivo próprio no repositório | Comparação com bibliotecas abertas de ícones (seção 2) |
| Emojis do Plus, molduras e avatares padrão | Geradores no repositório | Registro formal de autoria, se a equipe quiser proteger a arte |
| Contribuições feitas com ajuda de ferramentas de IA | Histórico do git em nome da conta do projeto | Avaliação jurídica de titularidade e de como declarar autoria |
