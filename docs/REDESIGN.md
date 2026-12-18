# Redesign do PAPO — registro de progresso

Documento vivo: cada sessão de trabalho atualiza o que foi feito, o que foi testado e o que falta.
Referência de experiência: Discord. Identidade, textos, ícones e cores: próprios do PAPO.

## Decisões do responsável

| Data | Decisão |
|---|---|
| 2026-12-11 | Corrigir o bug das chamadas privadas e atualizar o teste desatualizado — **feito** |
| 2026-12-11 | Nova paleta própria, índigo `#6b62f6`; logo recolorido mantendo o desenho — **feito** |
| 2026-12-11 | Rich Presence: atividade manual + detecção automática no Windows (jogos e música), **desligada por padrão**, com controles de privacidade — **feito** |
| 2026-12-11 | Pode alterar `main.js` e o preload (incluindo o seletor de compartilhamento de tela), sabendo que exige instalador novo |
| 2026-12-11 | Corrigir vídeo/tela no backend (`voice.js`) com testes, inclusive quando quem recebe está sem câmera — **feito** |
| 2026-12-18 | Detecção automática de atividade passa a vir **ligada por padrão** (respeitando quem já desligou), com aplicativos e imagens (capa oficial, ícone do programa, capa do álbum); tela de endereço do servidor removida do app desktop — **feito** |
| sempre | **Nada vai para produção, deploy, instalador ou release sem autorização explícita.** Mostrar resultados e testes ao fim de cada etapa |

## Situação das fases

| Fase | Situação |
|---|---|
| 1. Auditoria | Concluída |
| 2. Design system | **Concluída** |
| 3. Estrutura principal + celular | **Concluída** |
| 4. Social (amigos, perfis, presença, Rich Presence) | **Concluída** |
| 5. Comunicação (mensagens, volume individual, palco de voz, seletor de tela do Electron) | **Concluída** |
| 6. Configurações (Aparência; a parte de privacidade de atividades já existe) | Pendente |
| 7. Testes e revisão final | Contínua |

---

## Etapa 3 (2026-12-11): Fase 5 — comunicação

**Sem mudanças no backend, no banco ou na infraestrutura.** Tudo é front-end e app Desktop. Nenhuma dependência nova.

### Mensagens (`papo/public/js/chat.js`, `emoji.js`)
- **Mensagem que falha:** antes era descartada (o texto voltava para o campo). Agora fica na conversa, destacada em vermelho, com o motivo e as ações:
  - **Tentar de novo:** reenvia o mesmo conteúdo e anexos, com o mesmo `nonce`;
  - **Editar:** o texto volta para o campo; só aparece quando não há anexos;
  - **Descartar:** apaga também os arquivos que já tinham subido.
  - Se a resposta do servidor se perdeu mas a mensagem chegou pelo tempo real, ela é reconhecida pelo `nonce` e a marca de erro some (sem duplicar).
- **Enviando:** depois de 1,2 s sem resposta aparece um "Enviando…" discreto. Mensagens novas entram com uma animação curta.
- **Barra ao passar o mouse:** três **reações rápidas** (as mais usadas pela pessoa; clicar de novo tira), mais reagir, responder, editar e "⋯". Mensagens ainda não confirmadas não têm barra nem menu.
- **Reações:** animação ao chegar uma nova.
- **Respostas:** a barra "Respondendo a…" mostra um trecho da mensagem original.
- **Anexos:**
  - várias imagens viram **galeria** (2 lado a lado; 3 = uma grande e duas; 4+ em grade);
  - imagens mostram um "fantasma" enquanto carregam;
  - arquivos têm cartão com o tipo (PDF, ZIP…), tamanho e baixar.
  - No campo: progresso real do envio de cada arquivo e "Tentar de novo" se o upload falhar.
- **Campo de mensagem:** botão de enviar que aparece quando há algo para enviar.
  - **No celular o botão fica sempre visível e o Enter passa a quebrar a linha.** É uma mudança de comportamento: antes o Enter enviava no celular.
- **Atalhos:** Esc com o campo vazio marca o canal como lido e volta ao fim; **Ctrl+/** mostra a lista de atalhos; nova seção "Atalhos de teclado" nas configurações.
- **Bug antigo corrigido:** depois de salvar uma edição, a caixa de edição às vezes continuava aberta para quem editou. O evento "mensagem editada" chegava antes da resposta e era ignorado.

### Volume individual (`papo/public/js/voice.js`)
- 0–100% e **"Silenciar para mim"** por pessoa. Ajusta só o elemento de áudio daquela pessoa **neste aparelho**: ninguém mais é afetado e nada vai ao servidor.
- É lembrado entre chamadas (no aparelho). "Ensurdecer" continua valendo por cima.
- Onde fica:
  - botão de fone no bloco da pessoa no palco;
  - clique direito (ou toque longo) no bloco;
  - clique direito no nome dela na lista do canal de voz da barra lateral.
- **Limite:** não passa de 100%. Para amplificar seria preciso levar o áudio pelo Web Audio, o que atrapalha a escolha do dispositivo de saída em alguns navegadores. Por estabilidade, ficou de fora.

### Palco de voz (`voice.js` + CSS)
- **Grade inteligente:** 1, 2, 3 ou 4 colunas conforme o número de pessoas; câmera preenche o bloco.
- **Destaque:** uma tela compartilhada vai **automaticamente** para o destaque (grande), com os outros numa faixa embaixo.
  - "Ver todos em grade" desliga o destaque.
  - **Fixar** (clique, Enter ou o botão de alfinete) escolhe quem fica em destaque.
- **Quem está falando:** anel verde no bloco e no avatar (atualizado sem redesenhar o palco).
- Ao passar o mouse, cada bloco mostra destacar, tela cheia (também com duplo clique ou F) e volume.
- **Ping real:** média do RTT das conexões WebRTC, no palco e no painel "Voz conectada", com cor por qualidade ("< 1 ms" em rede local).
- Contagem de pessoas e telas ao vivo; chamada inteira em tela cheia; atalho para os dispositivos de áudio no botão do microfone.
- **Correção:** antes, qualquer atualização da chamada tirava um vídeo da tela cheia. Agora o redesenho espera a pessoa sair da tela cheia.

### Seletor de compartilhamento no app do Windows
- **Antes:** um menu nativo simples (emojis no lugar de ícones, miniaturas de 48 px que nem apareciam).
- **Agora:** uma janela própria do Papo (`desktop/pages/picker.{html,css,js}`) com:
  - **miniaturas reais** (480×270) atualizadas a cada 3 s, sem piscar;
  - abas **Telas** e **Janelas** com contagem e ícone de cada aplicativo;
  - seleção clara, duplo clique para compartilhar, teclado (setas, Enter, Esc) e cancelar.
- **Segurança:** o seletor tem preload próprio (`desktop/picker-preload.js`). Os canais `papo:picker:*` só aceitam chamadas da janela do seletor, então **as miniaturas de todas as janelas do computador nunca passam pelo site**; o site recebe só a tela ou janela escolhida. O próprio seletor não aparece na lista.
- `main.js`: `setDisplayMediaRequestHandler` passou a abrir o seletor (uma escolha por vez). O pedido continua aceito só do servidor do Papo aberto na janela.
- **Navegador (web):** continua usando o seletor do próprio navegador. O palco e o restante são os mesmos.

### Arquivos desta etapa
- **Novos:**
  - Desktop: `desktop/picker-preload.js`, `desktop/pages/picker.html`, `desktop/pages/picker.css`, `desktop/pages/picker.js`;
  - testes: `desktop/test/screen.e2e.mjs`, `papo/test/e2e/messages.e2e.mjs`.
- **Alterados:**
  - app: `papo/public/js/{chat,voice,layout,emoji,icons,profile,main}.js`, `papo/public/css/app.css`;
  - Electron: `main.js`, `package.json` da raiz (script `test:e2e:tela`);
  - testes: `papo/test/e2e/{webrtc.e2e,run}.mjs`.

### Testes desta etapa (2026-12-11)

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor | `cd papo && TEST_DB=pglite npm test` | **85/85** |
| Navegador | `cd papo && TEST_DB=pglite npm run test:e2e` | **87/87**: amigos 13, layout 21, social 18, **mensagens 18 (novo)**, WebRTC **17** (+8) |
| Desktop (unidade) | `npm test` (raiz) | **12/12** |
| Desktop em Electron | `npm run test:e2e` | **8/8** (2 execuções) |
| Atividade automática | `npm run test:e2e:atividade` | **8/8** |
| **Compartilhamento de tela no Electron** | `npm run test:e2e:tela` | **11/11** |

- **WebRTC com mídia real:**
  - volume a 30% muda só no aparelho de quem ajustou (do outro lado segue 100%);
  - "silenciar para mim" idem; fica guardado; "voltar ao padrão" restaura;
  - tela em destaque automático; grade; fixar participante; ping real.
- **Mensagens com duas pessoas:**
  - botão de enviar, reações rápidas (põe e tira), resposta com trecho;
  - ↑ para editar (e a caixa fecha depois de salvar);
  - falha simulada derrubando a rede: a mensagem fica com o erro, não chega à outra pessoa, "Tentar de novo" envia uma vez só, "Descartar" remove;
  - duas imagens reais em galeria, carregadas do outro lado;
  - Esc marca como lido; Ctrl+/.
- **Compartilhamento no Electron real (Ana no app do Windows, Bia no Chrome, na mesma chamada):**
  - o seletor do Papo abre com miniaturas reais e separa telas e janelas;
  - o próprio seletor fica fora da lista; o site não tem acesso às miniaturas;
  - **tela inteira** chega à Bia (1280×720) e aparece em destaque;
  - **Esc cancela sem compartilhar**;
  - uma **janela específica** (a do Papo) chega à Bia.
  - Privacidade: o teste captura a tela real do computador, mas o vídeo e as miniaturas só trafegam entre os processos locais e **não são salvos**. A revisão visual do seletor usou miniaturas sintéticas.
- **Capturas revisadas:** seletor (telas e janelas), palco em grade, palco com tela em destaque, janela de volume, palco no celular (390 px, sem rolagem horizontal), mensagem com erro, galeria.

### Limitações desta etapa
- **Volume individual vai até 100%** (motivo acima).
- **Áudio do compartilhamento de tela não é enviado.** O app pede só vídeo. Incluir o som do computador exigiria uma trilha de áudio extra na chamada e controles próprios; fica como evolução, se desejado.
- **Seletor de miniaturas só no app do Windows.** No navegador quem mostra o seletor é o próprio navegador.
- **Reenvio de mensagem:** o servidor não deduplica pelo `nonce`. Se a resposta **e** o evento em tempo real se perderem, "Tentar de novo" pode gerar uma cópia (raro). Evitar isso exigiria mudança no backend; não foi feito.
- **Mensagens com erro não sobrevivem a recarregar a página** (ficam só na memória da aba).
- **Galeria em telas estreitas:** usa no máximo a largura disponível. Não testado com dezenas de imagens.

---

## Etapa 2 (2026-12-11): correção de vídeo/tela + Fase 4

### Correção: vídeo e compartilhamento de tela não chegavam a ninguém (backend)
- **Causa:** `POST /api/voice/signal` recusava (403) qualquer SDP com seção `m=video` vinda de quem estava sem câmera/tela. Só que quem **recebe** também responde com `m=video` (modo `recvonly`). A resposta era recusada, a renegociação travava e ninguém via câmera nem tela.
- **Correção** (`papo/server/routes/voice.js`, função `sdpSendsVideo`): só exige câmera ou tela de quem **envia** vídeo.
  - Lê a direção de cada seção de vídeo, com prioridade sobre a direção da sessão; o padrão do SDP é `sendrecv`.
  - Ignora seções `recvonly`, `inactive` e desativadas (porta 0).
  - A proteção original continua valendo: enviar vídeo sem câmera ou tela ligada é recusado.
- **Testes novos:**
  - `realtime.test.js`: resposta só-recebe aceita; envio sem câmera recusado (`sendrecv`, `sendonly` e sem atributo); direção na sessão; seção desativada; tela sem câmera permitida; e também em DM.
  - `webrtc.e2e.mjs`, com mídia real entre dois navegadores:
    - quem recebe está sem câmera e a câmera chega (decodificada);
    - quem está **sem câmera** compartilha a tela e ela chega (1280×720);
    - o palco mostra a tela tocando;
    - câmera e tela da mesma pessoa chegam juntas;
    - parar o compartilhamento remove a tela do palco.

### Rich Presence (atividade atual)
**Servidor** (sem migration e sem nada no banco):
- `papo/server/activity.js` (novo): atividade em memória, presa à **conexão em tempo real** que a enviou. Fechou o app ou a aba, ela some. Com vários aparelhos, vale a atualizada por último.
- Validação de cada campo: tipo, nome ≤ 80, detalhes/estado ≤ 128, app ≤ 40, início/fim coerentes. Campos desconhecidos são descartados.
- `papo/server/routes/activity.js` (novo):
  - `PUT /api/me/activity` define; `DELETE /api/me/activity` limpa (`?all=1` limpa todos os aparelhos);
  - exige a conexão em tempo real do app (`X-Papo-Conn`);
  - limitador `activity` de 40 por minuto (`http.js`).
- `model.js`: `activityFor()` e o campo `activity` no perfil público. Quem vê é **o mesmo público da presença** (amigos e membros de servidores em comum). Invisível ou offline mostra nada.
- `events.js`:
  - evento `activity` em tempo real;
  - o evento `presence` leva a atividade (some no invisível e volta ao ficar online);
  - fechar a conexão apaga a atividade dela.

**App web** (`papo/public/js/activity.js`, novo):
- Atividade **manual** com 6 tipos: Jogando, Ouvindo, Assistindo, Transmitindo, Programando, Personalizada. É salva no aparelho e reenviada sozinha ao (re)conectar.
- Ordem: manual > jogo detectado > música detectada.
- Relógio "decorrido" ao vivo; barra de progresso para música com duração.
- **Privacidade (por aparelho):**
  - "Mostrar minha atividade" (desligado = nada é enviado);
  - "Parar de compartilhar em todos os aparelhos agora";
  - detecção automática **desligada por padrão**, com chaves para jogos, música, mostrar nome da música/artista e incluir navegadores e outros apps (desligado por padrão, porque o título de um vídeo pode ser pessoal);
  - jogos adicionados pela pessoa.
- Na web, a seção de detecção explica que ela só existe no app do Windows (o navegador não permite). **Não há opção que não funcione.**

**App do Windows** (Electron):
- `desktop/activity.js` (novo): detector sem dependências novas.
  - **Jogos:** `tasklist` a cada 15 s, comparado com ~80 executáveis conhecidos mais os adicionados pela pessoa. A lista de processos **nunca sai do computador**.
  - **Música:** sessões de mídia do Windows (SMTC) lidas por um PowerShell que só existe enquanto a detecção de música está ligada e é encerrado ao desligar ou fechar o app.
- `main.js`: canais `papo:activity:*`, aceitos **só** do servidor do PAPO aberto na janela (mesmo padrão do `papo:focus-window`). O detector é encerrado ao sair.
- `desktop/preload.js`: `papoNative.activity` (configure, state, processes, onChange). Não dá acesso a arquivos nem executa comandos escolhidos pelo site.

### Amigos (`papo/public/js/friends.js`, reescrito)
- Busca dentro da lista, ignorando acentos e maiúsculas.
- "Todos" agrupado por presença: Online, Ausentes, Não perturbe, Offline.
- Cada linha mostra a atividade, o status personalizado ou a presença. Clicar abre o perfil.
- Ações rápidas: mensagem, ligar e um menu "⋯" com ver perfil, chamada de vídeo, remover amizade e bloquear (com confirmação).
- Pendentes com aceitar/recusar.
- Coluna **"Ativo agora"** (telas ≥1240px): amigos jogando, ouvindo ou em canal de voz.

### Perfis e status (`papo/public/js/profile.js`)
- Cartão de perfil com a atividade ao vivo e o link "Ver perfil completo".
- **Perfil completo** (modal):
  - banner, presença e ações (mensagem, amizade, bloquear);
  - atividade, "Sobre mim", membro desde e cargo no servidor;
  - **servidores em comum** clicáveis.
- Menu de status: "Definir/Editar atividade" e "Limpar atividade".
- Configurações: nova seção **Atividades e privacidade**, com prévia "o que os outros veem agora", aviso do modo invisível, privacidade, detecção automática, jogos adicionados e "como funciona".

### Arquivos desta etapa
- **Novos:**
  - servidor: `papo/server/activity.js`, `papo/server/routes/activity.js`;
  - app: `papo/public/js/activity.js`;
  - Desktop: `desktop/activity.js`, `desktop/test/activity.test.js`, `desktop/test/activity.e2e.mjs`;
  - testes de navegador: `papo/test/e2e/social.e2e.mjs`.
- **Alterados:**
  - servidor: `papo/server/{model,events,http,app}.js`, `papo/server/routes/voice.js`;
  - front-end: `papo/public/js/{friends,profile,layout,realtime,main,icons}.js`, `papo/public/css/app.css`;
  - Electron: `main.js`, `desktop/preload.js`, `package.json` da raiz (script `test:e2e:atividade`);
  - testes: `papo/test/realtime.test.js`, `papo/test/e2e/{webrtc,friends,run}.mjs`.
- **Teste de amigos:** "Bloquear" agora fica no menu "⋯" da linha. O teste segue o novo caminho e cobre o mesmo comportamento.
- **Não alterados:** banco/migrations, `deploy/`, configurações de produção, variáveis de ambiente.

### Testes desta etapa (2026-12-11, Windows 10, Node 24, Chrome, Electron 37)

| Conjunto | Comando | Resultado |
|---|---|---|
| Servidor | `cd papo && TEST_DB=pglite npm test` | **85/85** (+2 de vídeo, +3 de atividade) |
| Navegador | `cd papo && TEST_DB=pglite npm run test:e2e` | **61/61**: amigos 13, layout 21, social 18, WebRTC 9 (vídeo **e** tela agora passam) |
| Desktop (unidade) | `npm test` (raiz) | **12/12** (+6 do detector) |
| Desktop em Electron | `npm run test:e2e` (raiz) | **8/8** nesta execução (o passo "reabrir" segue instável, veja abaixo) |
| Atividade automática em Electron | `npm run test:e2e:atividade` (raiz) | **8/8** |

- **Electron, de ponta a ponta:**
  - a detecção vem **desligada**;
  - com ela desligada, nada é enviado mesmo com um jogo aberto;
  - ligada pelas configurações, um "jogo" aberto (`factorio.exe` de mentira) é reconhecido e o servidor recebe "Jogando Factorio";
  - fechar o jogo apaga a atividade;
  - desligar para o detector.
- **Música ao vivo:** com um Chrome fora da tela tocando um áudio de silêncio com metadados, o detector leu a sessão de mídia do Windows (acentos, artista, álbum, duração).
  - **Por padrão o navegador é ignorado**; com "incluir navegadores" ligado, aparece.
  - Nenhum PowerShell do detector ficou aberto depois dos testes.
- **Capturas revisadas** em 1400×860 e 390×844: amigos, "Ativo agora", cartão, perfil completo, configurações de atividade e a janela "Definir atividade". Sem rolagem horizontal e sem erros de JS.
- **Bug encontrado e corrigido na revisão visual:** "null" escrito no perfil completo (uso do `append` nativo). Há teste cobrindo.

### Limitações (honestas)
- **Capa do álbum e ícones de jogos:** não aparecem. O Windows entrega a capa como imagem binária, e enviá-la exigiria upload ou armazenamento; não há fonte de ícones de jogos sem serviço externo. O app usa ícones próprios por tipo.
- **Spotify, Steam etc. via API:** não integrados. Exigiriam registrar um app em cada serviço e configurar OAuth no servidor. A sessão de mídia do Windows cobre Spotify e outros players sem isso.
- **Navegador (web/PWA):** não detecta jogos nem música (limitação de segurança dos navegadores). Só atividade manual.
- **Preferências de privacidade são por aparelho** (ficam no navegador ou no app). Sincronizá-las entre aparelhos exigiria uma migration nova no banco, que não foi feita para não mexer em infraestrutura. O botão "parar em todos os aparelhos agora" atua no servidor imediatamente.
- **Atividade manual também é por aparelho:** some quando o app ou a aba fecha e volta ao reabrir naquele aparelho.
- **Mapa de jogos conhecidos:** cobre ~80 executáveis populares. Jogos fora da lista precisam ser adicionados pela pessoa (escolhendo entre os programas abertos).
- **Detecção de música:** depende do app de música publicar a sessão de mídia do Windows (Spotify, Media Player, Apple Music e outros publicam). Não foi testada com o Spotify real instalado; foi testada com uma sessão real do Chrome.
- **Instalador:** a detecção automática só chega aos usuários com **instalador novo** (mudanças em `main.js` e preload). Não foi gerado (exige autorização). O restante (amigos, perfis, atividade manual, correção de vídeo) chega com a atualização do servidor.

---

## Etapa 1 (2026-12-11): Fases 2 e 3

### Design system — `papo/public/css/app.css` (reescrito)
- O CSS antigo tinha duas camadas sobrepostas ("base" + "ajustes Discord 2016") com cores fixas espalhadas. Agora é **uma camada só**, baseada em tokens no `:root`: marca, superfícies `--bg-0`…`--bg-5`/`--bg-elev`, texto, estados, raios, sombras, tipografia (Segoe UI Variable) e movimento. `prefers-reduced-motion` respeitado.
- A cor da "argola" da bolinha de presença vem de `--ring`.

### Marca
- `papo/scripts/gerar-imagens.js` com `#6b62f6`; logo, avatares padrão e ícones PNG/ICO regenerados. Os 22 emojis do Plus foram conferidos byte a byte: idênticos.
- Site, telas locais do Desktop e páginas legais seguem a nova paleta. Nenhum uso de `#7289da` restante.

### Estrutura e celular
- Barra de servidores com DMs não lidas e indicador de voz; início com "Amigos"; Ctrl+K (`switcher.js`); menus com teclado; skeletons.
- Tablet (≤1100px): gavetas de membros e busca.
- Celular (≤760px), em `shell.js`:
  - navegação por baixo da conversa (botão ou gesto);
  - toque longo como clique direito;
  - configurações em duas telas.

### Bugs corrigidos na etapa 1
- Permissões de chamada em DM (`model.js`).
- Teste de migrations desatualizado.
- "0" solto em janelas sem botões.
- Ctrl+K perdendo as primeiras letras.
- Gesto do celular acionando o "voltar" do navegador.

---

## Pendências
- **Teste Electron "reabrir lembra o servidor" instável:** o teste reabre o app com o mesmo perfil logo após fechar, e a trava de instância única às vezes ainda está ocupada. Já acontecia com o projeto original. Sugestão: esperar a saída do processo no teste.
- Etiqueta "DONO" com espaçamento estranho em algumas capturas a 10px (hinting da fonte).
- Cor de fundo da janela do Electron (`#20212e` → `#0d0e14`) ao mexer de novo no `main.js`.
- O projeto **não é um repositório git**: recomenda-se `git init` + commit antes da próxima etapa.

## O que NÃO foi testado
- Celulares e tablets **reais** (só emulação do Chrome); Safari e Firefox.
- No iPhone, o gesto de "voltar" da borda da tela é do sistema e não pode ser bloqueado.
- Detecção de música com o Spotify real (testada com sessão real do Chrome).
- Instalador novo (não gerado: exige autorização).

## Próximos passos
1. **Fase 6:** aba Aparência (tema escuro/mais escuro, densidade compacta/confortável, escala da fonte) e revisão geral das configurações.
2. **Evoluções possíveis** (precisam de decisão):
   - áudio do computador no compartilhamento de tela;
   - volume acima de 100%;
   - deduplicação de mensagens pelo `nonce` no servidor;
   - sincronizar as preferências de privacidade entre aparelhos (migration).
3. **Quando autorizado:** gerar um instalador de teste para validar no app instalado o seletor de tela e a detecção automática.
