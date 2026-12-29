# Redesign do PAPO — registro de progresso

Documento vivo: cada sessão de trabalho atualiza o que foi feito, o que foi testado e o que falta.
O PAPO é um produto independente: estrutura de telas, identidade visual, textos, ícones e cores são próprios. O guia da marca está em `docs/IDENTIDADE-VISUAL.md` e a revisão de originalidade da Etapa 12, em `docs/RELATORIO-IDENTIDADE-VISUAL.md`.

## Decisões do responsável

| Data | Decisão |
|---|---|
| 2026-12-11 | Corrigir o bug das chamadas privadas e atualizar o teste desatualizado — **feito** |
| 2026-12-11 | Nova paleta própria, índigo `#6b62f6`; logo recolorido mantendo o desenho — **feito** (substituído na Etapa 12) |
| 2026-12-29 | Etapa 12: identidade visual própria — símbolo "Balão-P", avatares geométricos, sinais de presença por forma, doca, configurações em janela, Amigos e textos — **feito, aguardando avaliação** (`docs/RELATORIO-IDENTIDADE-VISUAL.md`) |
| 2026-12-11 | Rich Presence: atividade manual + detecção automática no Windows (jogos e música), **desligada por padrão**, com controles de privacidade — **feito** |
| 2026-12-11 | Pode alterar `main.js` e o preload (incluindo o seletor de compartilhamento de tela), sabendo que exige instalador novo |
| 2026-12-11 | Corrigir vídeo/tela no backend (`voice.js`) com testes, inclusive quando quem recebe está sem câmera — **feito** |
| 2026-12-18 | Detecção automática de atividade passa a vir **ligada por padrão** (respeitando quem já desligou), com aplicativos e imagens (capa oficial, ícone do programa, capa do álbum); tela de endereço do servidor removida do app desktop — **feito** |
| 2026-12-23 | Fundação visual azul (nova fase, Etapa 3): ação no azul elétrico `#2a6af5`, anil do logo `#6b62f6` mantido como azul secundário de marca, destaque `#6aaeff`; grafite azulado nas superfícies; fonte Inter local (OFL); tokens centralizados em `css/tokens.css` (detalhes em `docs/DESIGN-SYSTEM.md`) — **feito**
| 2026-12-28 | Interface principal redesenhada (nova fase, Etapa 4): "moldura e palco", seleção em azul, campos de busca com limite ≥ 3:1, sem mudar funções nem regras (detalhes abaixo e em `docs/DESIGN-SYSTEM.md`, seção 7) — **feito**
| 2026-12-28 | Servidores, canais e conversas (nova fase, Etapa 5): cadeado do canal privado, menus só com ações permitidas (folha no celular), moldura única do campo de mensagem, mensagens pelo teclado, abas de Amigos no cabeçalho (fim do contador encoberto) — **feito** (aprovada ao pedir a Etapa 6)
| 2026-12-28 | Perfis redesenhados (nova fase, Etapa 6): apresentação própria do PAPO para cartão, perfil completo e edição; recorte de avatar e banner; gratuito x Plus organizado sem mudar o que o servidor libera; nada de dado privado para os outros (detalhes abaixo e em `docs/DESIGN-SYSTEM.md`, seção 7) — **feito** (aprovada ao pedir a Etapa 7)
| 2026-12-28 | Configurações redesenhadas (nova fase, Etapa 7): central própria (`settings.js`) com grupos Conta / Aplicativo / Administração; sessões que dá para ver e encerrar de verdade; privacidade de pedidos e conversas, notificações por tipo e por servidor, contraste alto e links sublinhados — tudo conferido no servidor; 2FA **não** implementado (motivo abaixo); migrações 009 e 010 só no banco de teste — **feito** (aprovada ao pedir a Etapa 8)
| 2026-12-28 | Papo Plus (nova fase, Etapa 8): página nova em azul e grafite com prévia no próprio perfil, benefícios auditados (todos conferidos no servidor), comparação Grátis × Plus; concessão da equipe e período pago separados; núcleo de cobrança pronto e **desligado** (nenhum provedor, credencial ou cobrança); migração 011 só no banco de teste; escolha do provedor fica com a equipe (`docs/PAPO-PLUS.md`) — **feito** (aprovada ao pedir a Etapa 9)
| 2026-12-28 | Expansão de funcionalidades (nova fase, Etapa 9): central de denúncias com o cargo de moderador do Papo e "Suas denúncias"; mensagens que não se perdem (nonce no servidor, fila de envio e rascunhos no aparelho); registro de atividades de cada servidor; migração 012 só no banco de teste; nenhum serviço externo nem dependência nova (`docs/MODERACAO.md`) — **feito** (aprovada ao pedir a Etapa 10)
| 2026-12-28 | Friend-PC (nova fase, Etapa 10): compartilhamento de tela com o som do computador (sem eco no app do Windows), qualidade que se adapta, ponteiros e marcações entre amigos como camada visual sobre o vídeo, permissões no servidor e em cada aparelho; dentro da chamada existente (sem infraestrutura nova, sem gravação, sem controle remoto); sem migração; o som do app exige instalador novo (`docs/FRIEND-PC.md`) — **feito** (aprovada ao pedir a Etapa 11)
| 2026-12-29 | Auditoria final (nova fase, Etapa 11): segurança, desempenho, visual, banco, Electron, Friend-PC, Plus e moderação auditados; 2 falhas de segurança, 1 regra do Plus, 1 defeito visual, 2 vazamentos de memória (um deles duplicava anexos) e o gerador de carga corrigidos, com testes; carga inicial ~5× mais rápida; sem migração; **não autoriza o lançamento** (`docs/RELATORIO-FINAL.md`) — **feito, aguardando avaliação**
| sempre | **Nada vai para produção, deploy, instalador ou release sem autorização explícita.** Mostrar resultados e testes ao fim de cada etapa |

## Situação das fases

| Fase | Situação |
|---|---|
| 1. Auditoria | Concluída |
| 2. Design system | **Concluída** |
| 3. Estrutura principal + celular | **Concluída** |
| 4. Social (amigos, perfis, presença, Rich Presence) | **Concluída** |
| 5. Comunicação (mensagens, volume individual, palco de voz, seletor de tela do Electron) | **Concluída** |
| 6. Configurações (Aparência; a parte de privacidade de atividades já existe) | **Concluída** (Etapa 7 da nova fase) |
| 7. Testes e revisão final | Contínua |

---

## Nova fase — Etapa 11 (2026-12-29): auditoria final, otimização e preparação para o lançamento

Relatório completo, bloqueadores e procedimento de publicação: `docs/RELATORIO-FINAL.md`. Nenhuma migração, nenhuma dependência
nova, nada publicado.

### Corrigido (cada item com teste)
- **Segurança — push (SSRF):** o servidor aceitava qualquer endereço como serviço de push e fazia pedidos para ele, inclusive
  para a rede interna. Agora só os serviços conhecidos (`server/push.js`, `routes/push.js`; `PUSH_ALLOWED_HOSTS` opcional).
- **Segurança — sair:** "Sair" passou a derrubar as conexões em tempo real das outras abas da mesma sessão (`routes/auth.js`);
  a aba que clicou fica de fora do aviso (já vai para o login; com o aviso, navegava duas vezes — achado na primeira execução
  completa pelo `envio-atividades.e2e.mjs`). `frames.e2e.mjs` foi ajustado: a aba aberta com a sessão que saiu agora volta para
  o login (verificação nova), e o console dessa aba deixa de ser vigiado a partir dali.
- **Plus:** ícone/banner animado de servidor deixa de aparecer quando o Plus de quem enviou termina, como já valia para o perfil
  (`model.js`, `routes/servers.js`). Não é ao vivo: vale na próxima carga.
- **Visual:** nas Configurações, uma linha comprida em Denúncias impedia a coluna de encolher e empurrava o botão de fechar
  ("ESC") para fora da janela — 6 px cortado em 1024 px e **totalmente escondido** em 820 e 768 px. `min-width: 0` em
  `.settings-content` (`app.css`).
- **Vazamento + anexo duplicado (`chat.js`):** cada conversa aberta acrescentava de novo os 4 ouvintes de arrastar e soltar na
  área do chat, que nunca é recriada. Além de acumular memória, **soltar um arquivo depois de visitar várias conversas o anexava
  uma vez por conversa visitada** (medido: 1 arquivo virou 10 anexos, o limite, e 10 envios). Agora os ouvintes entram uma vez.
- **Vazamento (`profile.js`):** cada perfil completo fechado ficava inteiro na memória (≈100 nós) até o próximo aviso de amigos
  ou da própria conta; o cartão de perfil também. Agora as inscrições saem ao fechar.
- **Ferramenta de carga:** `scripts/carga.js` sobrescrevia o cookie de sessão com o de aparelho (todo pedido dava 401).

### Otimizado
- Carga inicial (`/api/bootstrap`): servidores em lote (4 consultas no total, em vez de 4 por servidor): 50 servidores 49 → 9 ms,
  resposta idêntica byte a byte.
- Arquivos do site comprimidos pelo próprio app (brotli/gzip, guardados por versão do arquivo): 998 → 258 KB por visita sem cache.
  O Render já comprimia; o ganho vale para hospedagens sem compressão. A API continua sem compressão do app (BREACH).

### Auditoria visual
`test/e2e/auditoria-final.e2e.mjs`: 12 telas (conversa de servidor, canal de nome comprido, conversa direta, amigos, perfil,
Minha conta, Aparência, Papo Plus, Denúncias, Painel administrativo, Registro de atividades, palco da chamada) × 9 larguras
(1920 a 360) × 3 temas = 324 combinações, com dados de teste compridos de propósito. Confere rolagem lateral da página e de
áreas internas, controles cortados pela borda, texto cortado sem reticências, "undefined/null/NaN" na tela, contraste AA de
todo texto e ícone (~30 mil medições) e erros de JavaScript; e repete 25 vezes trocar de canal, abrir/fechar Configurações e
perfil, medindo ouvintes, nós do DOM, intervalos e memória. O único defeito encontrado foi o "ESC" acima; a identidade azul e
grafite não foi alterada.

### Testes desta etapa
| Conjunto | Etapa 10 | Etapa 11 |
|---|---|---|
| Servidor | 301/301 | **309/309** (+ `auditoria-final.test.js` 8) |
| Navegador (Chrome) | 942/942 | **957/957** (+ `auditoria-final.e2e.mjs` 14, + 1 em `frames.e2e.mjs`) · Friend-PC no Edge 123/123 |
| Desktop unidade | 33/33 | **33/33** |
| Electron real | 13/13 · 22/22 · 20/20 · 21/21 | **13/13 · 22/22 · 20/20 · 21/21** (atividade 18/22 na primeira rodada (logo depois do teste anterior, a música tocada pelo Chrome não apareceu na sessão de mídia do Windows) e **22/22** rodando sozinho) |

Real × simulado: navegadores e Electron de verdade nesta máquina; câmera, microfone e tela do navegador são os falsos do
Chrome; o som do Friend-PC no app do Windows é real (alto-falantes); a medição de desempenho é com servidor local, sem rede real.

---

## Nova fase — Etapa 10 (2026-12-28): Friend-PC

**Front-end, servidor e app do Windows.** Nenhuma migração, nenhuma dependência nova, nenhum serviço externo. Funcionamento,
plataformas, permissões, limitações e como testar: `docs/FRIEND-PC.md`.

### Auditoria antes de mexer
O compartilhamento de tela já existia (malha WebRTC, limites do plano vindos do servidor, seletor próprio no app do Windows,
tela cheia, prévia escondida na tela inteira). Faltava: som do computador (não era pedido), mostrar o que é compartilhado e
quem está vendo, qualquer interação, escolha de qualidade dentro do teto do plano e o aviso do motivo quando a captura
termina sozinha. Achados que mudaram o desenho: no app do Windows, o "loopback" padrão do Electron traria as vozes da chamada
de volta (medido: o som do próprio Papo aparecia a −45 dB), por isso o som usa a captura que deixa o Papo de fora; o rótulo da
tela mostrava só o nome (sem foto, sem som, sem qualidade); o vídeo continuava indo para quem não estava olhando.

### Para quem usa
- **Quem compartilha** ganha a barra da transmissão: ao vivo + o que vai (tela inteira, janela ou aba), som (com o motivo
  quando não há), interação (desligada a cada transmissão), quem está vendo, qualidade (com o que sai de verdade), trocar,
  limpar e parar. Pedidos "quer apontar na sua tela" com Permitir / Agora não; "Pode interagir" pessoa a pessoa.
- **Som do computador**: no app do Windows (10 versão 2004+), interruptor no seletor, sem eco; no Chrome/Edge, abas com
  som; tela inteira do navegador começa com o som pausado (risco de eco), só vai com confirmação. Volume do som da tela
  separado da voz.
- **Quem assiste** vê a tela com AO VIVO, foto e nome de quem transmite, som e qualidade; ferramentas sobre a imagem:
  ponteiro, desenhar, destacar área, apontar, limpar as minhas, esconder, sair (Esc). Marcações somem sozinhas.
- **Qualidade**: Automática, Texto nítido, Movimento e Economia, sempre dentro do plano; o WebRTC reduz e recupera sozinho
  com a conexão; o vídeo pausa para quem não está olhando (o som continua).

### Servidor
- `server/voice.js` / `routes/voice.js`: estado da transmissão com `screenAudio`, `screenInteract`, `screenBlocked` (até 10)
  e `screenSurface`; som exige a permissão de transmitir (403); interação e bloqueios só durante a transmissão (409),
  zerados ao parar e ao trocar de sessão; lista validada (400).

### Cliente
- `public/js/friendpc.js` (novo): protocolo, validação, limites, camada `<canvas>`, ferramentas, pausa por visibilidade.
- `public/js/voice.js`: captura com som, classificação do som (com som / risco de eco / sem som / atualizar o app /
  sem suporte), troca de fonte sem parar, canais de dados 7 e 8, pausa por pessoa, presets de qualidade, estatísticas,
  barra da transmissão, volume do som da tela, limpeza de faixas e ouvintes.
- `public/css/app.css` (seção Friend-PC), `tokens.css` (`--annot-*`, `--warning-on-media`), `icons.js` (4 ícones).

### App do Windows (exige instalador novo)
- `main.js`: som pelo dispositivo `loopbackWithoutChrome` (nunca o loopback puro), oferecido a partir do build 19041;
  `papo:screen:caps` responde ao site; o seletor recebe `{ source, audio }`.
- `desktop/preload.js` (`papoNative.screen.caps`), `desktop/picker-preload.js`, `desktop/pages/picker.*` (interruptor
  "Incluir o som do computador", lembrado neste computador).

### Corrigido durante a etapa
- `Element.append(null)` escrevia "null" ao lado das ferramentas sobre o vídeo (visto na captura de tela; agora há teste).
- O aviso "Você está compartilhando a tela inteira" encostava na legenda em blocos baixos (celular): agora encolhe.

### Testes desta etapa (2026-12-28, Windows 10 build 19045, Chrome 159, Edge 159, Electron 45.8.2)
| Conjunto | Etapa 9 | Etapa 10 |
|---|---|---|
| Servidor | 286/286 | **301/301** (+ `friendpc.test.js` 9, + bloco Etapa 10 do `design-tokens.test.js` 6) |
| Navegador (Chrome) | 819/819 | **942/942** (+ `friendpc.e2e.mjs` 123) · Friend-PC no Edge 123/123 |
| Desktop unidade | 33/33 | **33/33** |
| Electron real | 13/13 · 22/22 · 20/20 | **13/13 · 22/22 · 20/20 · 21/21** (+ `desktop/test/friendpc.e2e.mjs`, som real) |

Real × simulado: o som do computador **real** (outro programa entra, a voz da chamada não volta) e o fechamento real da janela
foram provados no app do Windows; no navegador, a captura e o som vêm do seletor falso do Chrome (só o caminho do som),
a aba escondida e a internet ruim são simuladas. Detalhes em `docs/FRIEND-PC.md` e no cabeçalho de cada teste.

---

## Nova fase — Etapa 9 (2026-12-28): expansão de funcionalidades

**Front-end e servidor.** Uma migração nova (`012_denuncias_atividades_envio.sql`), aplicada só nos bancos de teste. Nenhuma dependência nova, nenhum serviço externo, nenhuma inteligência artificial. Detalhes de funcionamento, permissões, banco, limitações e custos: `docs/MODERACAO.md`.

### Como as funcionalidades foram escolhidas
Antes de escrever código, o que já existia foi conferido no próprio código (servidor, cliente, banco e Electron). Candidatas avaliadas por utilidade, complexidade, impacto, risco de segurança, banco, custo e funcionamento no navegador e no app:
- **Escolhidas:** central de denúncias (o botão "Denunciar" gravava, mas ninguém via a denúncia no app); mensagens que não se perdem (sumiam numa reconexão, a nova tentativa podia duplicar, o texto do campo se perdia ao trocar de canal); registro de atividades de cada servidor (quem modera não tinha como saber quem expulsou, apagou ou mudou permissões).
- **Ficaram para depois:** enquetes, mensagens salvas e mensagens agendadas (úteis, mas menos urgentes que os buracos acima); verificação em duas etapas (exige um segredo de criptografia no servidor de produção, que não pode ser criado nesta etapa); denúncia de servidor inteiro ou de perfil (depende da central, agora pronta). A área social (amigos, bloqueios, privacidade de pedidos e conversas) já estava completa e não precisou de nada novo.

### Para quem usa
- **Central de denúncias** (Configurações › Denúncias, para a equipe): contador em tempo real ao lado de "Denúncias" e na engrenagem; filtros Pendentes / Em análise / Resolvidas / Rejeitadas / Todas; detalhe com a cópia da mensagem e seus anexos, situação atual da mensagem, autor (cargo, suspensão, denúncias anteriores), quem denunciou e por quê; assumir e devolver a análise; resolver (com a opção de apagar a mensagem) ou rejeitar, sempre com motivo; reabrir; histórico de moderação. Carregando, vazio, erro com "Tentar de novo" e "Carregar mais".
- **Moderador do Papo:** cargo novo que só analisa denúncias. Nomeado e removido pelos administradores no painel (filtro próprio na lista de contas). Não entra no painel administrativo.
- **Suas denúncias** (Configurações › Privacidade e segurança): quem denunciou acompanha a situação (Recebida, Em análise, Analisada), sem ver a decisão nem quem decidiu. Denunciar de novo a mesma mensagem só avisa.
- **Mensagens que não se perdem:** o que estava saindo continua na conversa depois de reconectar ou recarregar a página e é enviado sozinho quando a conexão volta, uma vez só. Recusas (bloqueio, sem permissão) esperam a pessoa: *Tentar de novo*, *Editar* ou *Descartar*, como antes. **Rascunho** por conversa: trocar de canal não perde mais o texto. Na lista de canais e conversas, alerta vermelho para mensagem não enviada e lápis para rascunho. Sair da conta apaga a fila e os rascunhos deste aparelho (o aviso de saída diz quantas mensagens não foram enviadas).
- **Registro de atividades** (Configurações do servidor, para quem pode expulsar, banir ou gerenciar o servidor): expulsões, banimentos, permissões, convites (sem o código), canais, categorias, mensagens apagadas e fixadas, cargos; filtros por tipo; o que aconteceu em canal privado só aparece para quem vê o canal.
- **Painel administrativo:** "Denúncias pendentes" na visão geral leva à central; "denúncia #N" no histórico abre o caso; filtros de histórico para moderadores e denúncias.

### Servidor
- Casos de denúncia (`report_cases`): um por mensagem enquanto aberto, com índice único parcial; uma denúncia por pessoa por caso; denúncias simultâneas entram no mesmo caso; a decisão trava o caso. Anexos guardados como evidência até 180 dias depois da decisão, abertos só pela equipe. Denúncias antigas viram casos sem perder nada.
- Conflito de interesse (ninguém decide sobre a própria mensagem) e hierarquia (proprietário > administrador > moderador > conta) conferidos no servidor; tentativas negadas entram no histórico.
- `nonce` por mensagem com índice único (autor, nonce): o mesmo envio repetido devolve a mesma mensagem, sem outra linha nem outro aviso. Mesmo `nonce` em outra conversa: 409. Guardado 3 dias.
- `server_audit` escrito só pelo servidor, lido com filtro de canais privados, guardado 180 dias, sem rota para alterar ou apagar.

### Problemas encontrados e corrigidos
- **Mensagens que estavam saindo sumiam sem aviso** quando o app reconectava (a conversa era recarregada do servidor por cima delas).
- **Histórico do painel administrativo misturava resultados** ao trocar de filtro depressa (a resposta antiga chegava depois da nova; já existia antes desta etapa).
- **"denúncia #N" não abria o caso**: as rotas do painel usavam uma cópia antiga da função que monta o histórico, sem o número do caso.

### Ficou de fora, de propósito
- **Prazo de guarda das denúncias na Política de Privacidade** (`papo/public/legal/privacidade.html` ainda tem `[PRAZO]`): é decisão da equipe com orientação jurídica.
- **Aviso por e-mail ou push para a equipe** quando chega denúncia: o contador em tempo real já avisa quem está com o app aberto.
- **Fila de envio em outros aparelhos:** fica só no aparelho onde a mensagem foi escrita (não há como sincronizar o que não chegou ao servidor).

### Arquivos
- Servidor: `papo/server/reports.js`, `audit.js`, `routes/reports.js` e `migrations/012_denuncias_atividades_envio.sql` (novos); `plus.js`, `model.js`, `moderation.js`, `app.js`, `accounts.js`, `routes/messages.js`, `routes/servers.js`, `routes/admin.js`, `routes/auth.js`, `scripts/admin.js`.
- Cliente: `papo/public/js/reports.js` e `outbox.js` (novos); `settings.js`, `admin.js`, `chat.js`, `layout.js`, `main.js`, `realtime.js`, `serverSettings.js`, `state.js`; `css/app.css` (bloco "Etapa 9").
- Testes: `papo/test/denuncias.test.js`, `envio-atividades.test.js`, `e2e/denuncias.e2e.mjs` e `e2e/envio-atividades.e2e.mjs` (novos, os dois últimos no `run.mjs`); `design-tokens.test.js` (bloco da Etapa 9), `db.test.js`, `upgrade.test.js`, `e2e/design-system.e2e.mjs` (contraste das telas novas nos 3 temas).
- Documentação: `docs/MODERACAO.md` (novo), `docs/SEGURANCA.md`, `docs/DESIGN-SYSTEM.md`, `docs/ARQUITETURA.md`, `docs/TESTES.md`, `docs/PUBLICACAO.md`.
- Nenhum arquivo do Desktop (Electron) nem de `site/` mudou.

### Testes desta etapa (2026-12-28, Windows 10, Node 24, Chrome, Electron)
- Servidor: **286/286** (antes 259; +12 de `denuncias.test.js`, +9 de `envio-atividades.test.js`, +5 no bloco da Etapa 9 de `design-tokens.test.js`, +1 em `upgrade.test.js`: denúncias antigas viram casos).
- Navegador: **819/819** em 21 arquivos (antes 729 em 19; +49 de `denuncias.e2e.mjs`, +32 de `envio-atividades.e2e.mjs`, +9 de contraste das telas novas em `design-system.e2e.mjs`).
- Desktop unidade: **33/33**. Desktop em Electron: **13/13, 22/22 e 20/20** (nenhum código do Desktop mudou nesta etapa).
- Pessoas testadas: conta comum, moderador do Papo, administrador, proprietário, moderador de servidor, membro sem permissão, quem não é membro, conta bloqueada e conta suspensa; sem rede, reconexão, recarregar a página, envio repetido e simultâneo, dados inválidos; telas de 360, 390, 768, 1280 e 1920 px; temas Escuro, Meia-noite e Claro (contraste AA conferido).
- Verificação por mutação: tirar a junção da fila de envio faz 2 verificações do navegador falharem; mandar o aviso de denúncias para todas as contas faz o teste do servidor falhar. O código foi restaurado e conferido por hash nos dois casos.
- O teste de reconexão usa um recurso só do teste para derrubar a conexão em tempo real (o modo "sem rede" do Chrome não fecha uma conexão que já está aberta).

---

## Nova fase — Etapa 8 (2026-12-28): Papo Plus, experiência premium e monetização

**Front-end e servidor.** Uma migração nova (`011_plus_cobranca.sql`), aplicada só nos bancos de teste. Nenhuma dependência nova. **Nenhum provedor de pagamento foi integrado, nenhuma credencial foi criada e nenhuma cobrança foi feita**: a assinatura pelo app fica desligada até a equipe escolher o provedor e entregar as credenciais. Arquitetura, auditoria dos benefícios, comparação de provedores e o que falta: `docs/PAPO-PLUS.md`.

### Para quem usa
- **Página Papo Plus** nova (`plusPage.js`), com identidade própria em azul e grafite: apresentação com o próprio avatar experimentando as 5 molduras exclusivas; situação (plano, validade, de onde vem o Plus); os 8 benefícios reais com prévia, Grátis × Plus e atalho para o grupo certo do Perfil; comparação lado a lado (o que muda e o que é igual para todos); "Como conseguir" honesto (sem assinatura: aviso + ID da conta) ou planos vindos do servidor; pagamentos confirmados; histórico; carregando, erro e vazio. Nada de preço escrito no código, número de assinantes ou depoimento.
- A página **se atualiza sozinha** quando a equipe concede/remove ou quando o provedor confirma um pagamento, sem voltar ao topo.
- Voltar da página de pagamento (`?plus=retorno`) não ativa nada: avisa que o Plus ativa quando o provedor confirmar.
- **Apresentação no Perfil** (moldura exclusiva sem Plus) em azul, com texto que depende de a assinatura existir.
- **Painel de administração:** origem do Plus (concessão da equipe × período pago), assinatura e pagamentos só leitura com a referência do provedor, histórico com pagamentos/reembolsos; "Remover" só tira a concessão da equipe (um Plus pago termina pelo provedor).

### Servidor
- `users.plus_until` continua sendo o que vale para tudo; passa a ser o maior entre `plus_grant_until` (equipe) e `plus_paid_until` (pagamentos). Concessões existentes foram copiadas para a coluna da equipe.
- Núcleo de cobrança (`billing.js`, `routes/billing.js`): pedido no provedor, aviso assinado e idempotente, consulta ao provedor (o corpo do aviso não é usado), pagamentos em fila, reembolso e contestação tiram só aquele período, valor divergente vai para análise, cancelamento pelo provedor, exclusão de conta cancela antes, exportação LGPD com pagamentos.

### Problemas encontrados e corrigidos
- **Painel de administração escrevia "null" na tela** na seção do Plus de quem não tinha Plus (o `append` nativo com item condicional vazio; já existia antes desta etapa): passou a usar o `append` do `dom.js`.
- **As Configurações redesenhavam a página do Plus a cada mudança na conta** (esqueleto de carregamento e volta ao topo): a página agora se atualiza no lugar.
- **Registro administrativo do Plus** mostrava a data que vale (que pode ser do período pago) em vez da data da concessão que a equipe mudou.
- Testes antigos simulavam o fim do Plus mexendo só em `plus_until`; agora mexem também na coluna da concessão.

### Ficou de fora, de propósito
- **Adaptador do provedor real** (Mercado Pago, Pagar.me ou Stripe): exige conta empresarial, credenciais e segredo do aviso, que não existem. A arquitetura está pronta para recebê-lo (5 métodos, `docs/PAPO-PLUS.md`, seção 9).
- **Pix Automático:** depende do provedor e de CNPJ com tempo mínimo.
- **Fila própria de novas tentativas** para avisos que falharam com o provedor fora do ar: depende do reenvio do provedor.

### Arquivos
- Servidor: `papo/server/billing.js`, `routes/billing.js` e `migrations/011_plus_cobranca.sql` (novos); `plus.js`, `config.js`, `http.js`, `app.js`, `index.js`, `accounts.js`, `routes/admin.js`, `routes/auth.js`, `scripts/migrate-sqlite.js`, `config.env.exemplo`.
- Cliente: `papo/public/js/plusPage.js` (novo); `settings.js`, `profile.js`, `admin.js`, `main.js`, `state.js`; `css/tokens.css` (e a cópia `desktop/pages/css/tokens.css`), `css/app.css` (bloco "Papo Plus: a página").
- Testes: `papo/test/plus-cobranca.test.js`, `billing-provedor-teste.js` e `e2e/plus.e2e.mjs` (novos, este no `run.mjs`); `design-tokens.test.js` (bloco da Etapa 8), `db.test.js`, `upgrade.test.js`, `migration.test.js`, `final.test.js`, `frames.test.js`, `e2e/design-system.e2e.mjs` (contraste do Plus), `e2e/plus-admin.e2e.mjs` e `e2e/frames.e2e.mjs` (texto novo e honesto).
- Documentação: `docs/PAPO-PLUS.md` (novo), `docs/DESIGN-SYSTEM.md` (seção 7, "Papo Plus"; seção 9), `docs/SEGURANCA.md`, `docs/ARQUITETURA.md`, `docs/PUBLICACAO.md`, `docs/TESTES.md`.

### Testes desta etapa (2026-12-28, Windows 10, Node 24, Chrome, Electron)
- Servidor: **259/259** (antes 235; +18 de `plus-cobranca.test.js`, +6 no bloco da Etapa 8 de `design-tokens.test.js`).
- Navegador: **729/729** em 19 arquivos (antes 680 em 18; +49 de `plus.e2e.mjs`).
- Desktop unidade: **33/33**. Desktop em Electron: 13/13, 22/22 e 20/20 (o de compartilhamento de tela teve 2 falhas de estado da janela na primeira execução, logo depois da suíte do navegador; rodado de novo sozinho, 20/20 — nenhum código do Desktop mudou nesta etapa).
- Nenhum pagamento real, nenhuma rede externa: o provedor de teste vive só dentro dos testes.

---

## Nova fase — Etapa 7 (2026-12-28): redesign completo das configurações

**Front-end e servidor.** Duas migrações novas (`009_sessoes_notificacoes.sql` e o complemento `010_sessoes_id_automatico.sql`), aplicadas só nos bancos de teste — **não** foram aplicadas em produção (rodam sozinhas no próximo deploy autorizado). Nenhuma dependência nova. Regras de permissão, Papo Plus e limites P2P iguais. `site/` intocado.

### Organização
- A central de configurações saiu de `profile.js` para `papo/public/js/settings.js` (o perfil e a edição continuam em `profile.js`). Grupos: **Conta** (Minha conta, Perfil, Privacidade e segurança, Dispositivos e sessões, Atividade, Papo Plus), **Aplicativo** (Aparência, Acessibilidade, Notificações, Voz e vídeo, Aplicativo e sistema) e **Administração** (só para quem administra; as rotas continuam conferindo no servidor).
- Navegação com ícone e nome (que quebra linha em vez de cortar); no celular, lista com uma linha de descrição e seta, e cada seção abre por cima com "voltar". Busca por nome, descrição e palavras relacionadas ("zoom" → Acessibilidade). A antiga seção "Atalhos" virou a parte "Teclado" de Acessibilidade (o endereço antigo continua abrindo no lugar certo).
- Cada página tem cabeçalho (título + uma frase) e grupos em cartões com linhas "rótulo + explicação | controle". Carregando (esqueleto), vazio e erro com "Tentar de novo"; "Salvando… / Salvo / erro" anunciado ao leitor de tela; escolha recusada pelo servidor volta sozinha. Ações com consequência (encerrar sessão, desbloquear, sair de todos, restaurar o aparelho, excluir conta) pedem confirmação.

### O que é novo (e funciona de verdade)
- **Dispositivos e sessões:** "Este aparelho" e as outras sessões, com navegador e sistema, início e último uso. Encerrar uma, ou todas as outras, apaga a sessão no servidor e desconecta na hora o aparelho que estiver com o Papo aberto (ele vai para a tela de entrar com o aviso "Esta sessão foi encerrada em outro aparelho"). Sem IP, sem token, sem código interno na página. Sessão vencida some da lista. Trocar a senha agora também desconecta na hora os outros aparelhos abertos.
- **Privacidade e segurança:** quem pode enviar pedido de amizade (qualquer pessoa / servidores em comum / ninguém) e quem pode abrir conversa nova (amigos e servidores em comum / só amigos), conferidos no servidor antes do bloqueio; lista de bloqueados com "Desbloquear"; atalhos para senha, sessões e atividade; dados (LGPD).
- **Notificações:** tipos de aviso na conta (mensagens diretas e pedidos de amizade), que valem para o push e para o aviso com o app aberto; nível por servidor (seguir o aparelho / todas / só menções / nenhuma) gravado no servidor e respeitado pelo push; sons separados neste aparelho (mensagens, voz e toque de chamada).
- **Acessibilidade:** contraste alto (só troca tokens; foco de 3px) e "Sempre sublinhar links"; tamanho da interface, fonte das mensagens e movimento vieram da Aparência.
- **Voz e vídeo:** "Tocar som de teste" no dispositivo de saída escolhido (quando o navegador permite escolher), qualidade da câmera (720p ou 360p, aplicada também durante a chamada), limite real do compartilhamento de tela (gratuito ou Plus) e o aviso de privacidade das chamadas P2P.
- **Minha conta:** e-mail mascarado com "Mostrar", situação da recuperação de acesso, número de sessões ativas com "Gerenciar", situação da conta e zona de risco separada.
- **Aplicativo e sistema:** o que este aparelho é (navegador, ou app do Papo com a versão), download para Windows só na web e só quando há instalador publicado, o que fica guardado no aparelho e "Restaurar preferências deste aparelho".
- **Papo Plus:** com Plus ativo, atalhos para usar os benefícios (cor do nome, moldura, imagens animadas); o resto continua vindo do servidor. Nenhum benefício, preço ou pagamento inventado.

### Correções encontradas no caminho
- **Celular: o "X" das configurações não aparecia na lista de seções** (defeito anterior a esta etapa): ele fica dentro do painel de conteúdo, que saía da tela com `transform`, e um elemento `position: fixed` dentro de um ancestral com `transform` acompanha esse ancestral. O painel agora desliza com `left`, e fechado fica invisível para o Tab e o leitor de tela.
- **"Ana Souza" ficava atrás do banner** em "Minha conta" sempre que o nome quebrava em duas linhas: no celular, em tablet (a 820 px a coluna do cartão é estreita) e até em tela larga com um nome comprido. Agora o nome nunca começa acima da borda do banner; no celular ele ganhou linha própria. O teste de navegador mede isso com um nome de 32 letras (o limite do servidor).
- **"null" escrito na tela** (Papo Plus sem histórico, Atividade no navegador): o `append` nativo transforma `null` em texto; a central usa um auxiliar que ignora vazios, e um teste impede o `append` nativo em `settings.js`.
- **Migração de bancos SQLite antigos** (`scripts/migrate-sqlite.js`) falhava com a coluna nova `public_id`: resolvido pela migração 010 (identificador automático).
- "Restaurar padrões" (Aparência) passou a pedir confirmação, porque agora também volta contraste e links ao padrão.

### Servidor
- `sessions` ganha `public_id` (código aleatório próprio, usado só para encerrar a sessão — não é o token nem o hash), `client` e `platform` (texto curto deduzido do User-Agent; o User-Agent inteiro não é guardado). `last_seen` é atualizado no máximo a cada 5 minutos; a renovação diária continua igual.
- Rotas novas: `GET /api/me/sessions`, `DELETE /api/me/sessions/:sid`, `POST /api/me/sessions/revoke-others` e `PUT /api/servers/:id/notifications` (só membros). Sessão de outra pessoa, inexistente ou vencida: 404 com a mesma mensagem. A sessão atual não termina por aqui (é "Sair").
- Configurações da conta: `appearance.contrast`, `appearance.underlineLinks`, `privacy.friendRequests`, `privacy.dms`, `notifications.dms`, `notifications.friendRequests` (validadas; nunca vão para outras pessoas). Nova tabela `notify_prefs` (nível por servidor).

### Ficou de fora, de propósito
- **Verificação em duas etapas (2FA):** fazer direito exige uma chave nova de produção para cifrar os segredos (variável de ambiente no Render), códigos de recuperação, entrada em duas fases, recuperação pelo suporte e testes. Mexer na configuração de produção está fora desta etapa; por isso não há botão de 2FA. Fica registrado em `docs/SEGURANCA.md`.
- **Iniciar com o Windows e versão pela ponte do app:** o preload do Electron só expõe `focus` e `activity`; isso pediria um instalador novo. A versão do app é lida do User-Agent.
- **IP e localização das sessões:** não aparecem (o IP fica só nos registros de acesso do Marco Civil).

### Arquivos
- Servidor: `papo/server/migrations/009_sessoes_notificacoes.sql` e `010_sessoes_id_automatico.sql` (novos; a 010 dá um identificador automático às sessões copiadas pela migração de bancos SQLite antigos), `papo/server/routes/sessions.js` (novo), `auth.js` (`describeClient`, sessão com aparelho, `last_seen`), `realtime.js` (`closeSessions`), `routes/auth.js` (troca de senha desconecta na hora; `notifyPrefs` no bootstrap), `routes/voice.js`, `routes/social.js` e `routes/messages.js` (privacidade), `push.js` (tipos de aviso e nível por servidor), `settings.js` (seções novas), `http.js` (`:sid`), `app.js`.
- Cliente: `papo/public/js/settings.js` (novo), `profile.js` (sem a central; reexporta `openUserSettings`), `appearance.js` (contraste e links), `voice.js` (sons de voz, toque, qualidade da câmera), `realtime.js` (aviso por tipo e servidor; destino ao encerrar sessão), `main.js` (avisos na tela de entrar), `state.js`, `friends.js`, `ui.js`, `icons.js` (`monitor`, `smartphone`, `devices`, `accessibility`, `window`), `auth.js` (`getDownload`), `css/app.css` (bloco "configurações (Etapa 7)", contraste alto, links, celular).
- Testes: `papo/test/configuracoes.test.js` (novo), `papo/test/e2e/configuracoes.e2e.mjs` (novo, no `run.mjs`), `push.test.js` (+2), `db.test.js` e `upgrade.test.js` (migrações 009 e 010), `design-tokens.test.js` (+5), `e2e/design-system.e2e.mjs` (Aparência sem os controles deslizantes, que agora estão em Acessibilidade).
- Documentação: `docs/DESIGN-SYSTEM.md` (seção 7, "Configurações"; seções 8 e 9), `docs/SEGURANCA.md`.

---

## Nova fase — Etapa 6 (2026-12-28): redesign completo dos perfis

**Só front-end.** Sem migração, sem mudar regras de autorização, de envio de arquivos, de bloqueio, de amizade ou do Papo Plus, e sem aumentar limites de armazenamento. Nenhuma dependência nova. `site/` intocado.

### O que mudou
- **Uma apresentação só** (`profileView`) para o cartão, o perfil completo e a prévia da edição; **um banner só** (`profileBanner`) também no painel do usuário e em "Minha conta". Sem banner, o topo é uma "aura" feita da cor do perfil (ou o degradê da marca), com dois feixes de luz finos.
- **Hierarquia:** nome como título, @usuário, presença por extenso, selos (cargo no servidor, "Você", relação de amizade), conteúdo num painel recuado, ações no pé. O selo Plus fica colado ao nome (antes flutuava longe).
- **Ações:** principal em azul, amizade ao lado, o resto em "Mais ações" (recusar, remover amigo, copiar nome, bloquear) com teclado completo. Confirmações abrem por cima (o cartão fecha antes). Bloqueado: sem "Enviar mensagem", com "Desbloquear".
- **Perfil completo:** botão de fechar no banner (também no celular, onde antes não havia), servidores em comum com carregamento, "Nenhum servidor em comum" e "Nada por aqui ainda" quando vazio.
- **Edição em grupos** (Imagens, Identidade, Cores, Moldura) com prévia "Como os outros veem você" + "Nas conversas".
  - **Imagens:** miniatura real, recorte antes de enviar (arrastar, roda, controle, teclado), arquivo gerado de novo no aparelho (WebP, sem metadados da foto, no máximo 512px/1200px), progresso e erros no próprio campo, arrastar e soltar. GIF/WebP/PNG animados vão sem recorte.
  - **Textos:** contador, erro no campo, "Limpar" no status. O texto de ajuda do "Sobre mim" não promete mais formatação que não existe.
  - **Cores:** amostras (grupo de opção única pelo teclado) + "Outra cor", no lugar do seletor de cor cru; aviso de pouco contraste da cor do nome por tema.
  - **Salvar:** barra só com alteração, erro sem perder o rascunho, "Descartar alterações?" ao sair por Esc, X, outra aba ou fechando a página no navegador.
- **Papo Plus na edição:** faixa dizendo o que é gratuito e o que é do Plus (sem Plus, com "Conhecer o Papo Plus"; com Plus, até quando). Os números vêm do catálogo de molduras. Nada novo foi prometido e nada é liberado pela interface: o servidor continua conferindo cor do nome, molduras e imagens animadas.
- **Correção encontrada no caminho:** em Configurações do servidor › Membros, o selo "Membro" esticava a linha inteira (a classe `.member` da lista de membros vazava para o selo); agora os selos usam `role-owner`, `role-mod` e `role-member`.

### Arquivos
- `papo/public/js/profile.js`: apresentação, cartão, perfil completo, edição, recorte, "Descartar alterações?" e proteção ao trocar de aba/fechar.
- `papo/public/js/ui.js`: `profileBanner()` e `escLayer()` (Esc fecha uma lista dentro do cartão antes do cartão).
- `papo/public/js/userPanel.js`: banner do painel pelo componente único.
- `papo/public/js/friends.js`: `confirmRemove` exportado (usado em "Mais ações").
- `papo/public/js/serverSettings.js`: classes dos selos de cargo.
- `papo/public/js/icons.js`: `calendar`, `ban`, `userMinus`, `userCheck`, `zoomIn`, `zoomOut`.
- `papo/public/css/app.css`: bloco "perfil (Etapa 6)" no lugar do antigo cartão/edição, regras de tablet, celular e toque (só tokens; `tokens.css` não mudou).
- Testes: `papo/test/perfis.test.js` (novo), `papo/test/e2e/perfis.e2e.mjs` (novo, no `run.mjs`), `papo/test/design-tokens.test.js` (+6 e 1 atualizado), `papo/test/e2e/profile.e2e.mjs` (agora confirma o recorte e aceita a pequena variação de cor da recodificação).
- Documentação: `docs/DESIGN-SYSTEM.md` (seção 7, "Perfis").

---

## Nova fase — Etapa 5 (2026-12-28): servidores, canais e conversas

**Front-end, com um campo novo de só leitura no servidor.** Sem migração, sem mudar regras de permissão, sem dependência nova. `site/` intocado. As chamadas (arquitetura P2P, limites e permissões) não mudaram.

### O que mudou
- **Canal privado:** cadeado depois do nome e "privado" no nome acessível. O servidor manda `private` (só leitura) junto com cada canal, calculado das regras do canal; só chega a quem já vê o canal e não revela quem foi liberado. Mandar `private` ao salvar não muda nada.
- **Barra lateral:**
  - categoria recolhida mostra ponto de não lido ou o total de menções;
  - nome cortado ganha a dica com o nome inteiro;
  - servidor sem canal: "Criar canal" para quem gerencia.
- **Menus de contexto** (canal, categoria, mensagem):
  - só com as ações que a conta pode usar, com ícones e numa ordem fixa (dia a dia → gestão → destrutivas → copiar ID);
  - sem "mover para cima" no primeiro e sem "mover para baixo" no último;
  - novos atalhos pelo menu, usando as mesmas rotas e regras de antes: "Excluir canal", "Excluir categoria" (com confirmação), "Mover para categoria…", "Marcar como lida" (categoria), "Recolher/Expandir";
  - no celular e em telas de toque, o menu vira uma folha que sobe do pé da tela (itens de 48px, título, reações rápidas no menu da mensagem).
- **Mensagens:**
  - selo "fixada";
  - emoji sozinho grande (antes só a imagem do emoji crescia; o texto não);
  - a referência da resposta virou botão;
  - teclado: a lista entra no Tab, ↑ ↓ Home End andam entre as mensagens, Enter abre as ações, Esc volta para o campo;
  - menu da mensagem reorganizado.
- **Campo de mensagem:**
  - uma moldura só para resposta, anexos e campo, com borda de controle ≥ 3:1 e foco com borda azul + halo;
  - sem permissão: cadeado no lugar dos botões mortos;
  - "@ Notificar" virou botão liga/desliga (antes "LIGADO/DESLIGADO");
  - sugestões de menção acessíveis ao leitor de tela;
  - anexos menores no celular;
  - teclado virtual não cobre mais o campo (meta viewport + reserva com `visualViewport` para o iPhone).
- **Conversa direta:** cabeçalho com foto, nome e status por extenso. Boas-vindas com "Ver perfil" (DM) ou "Convidar pessoas"/"Editar canal" (canal, só para quem pode).
- **Imagem em tela cheia:** botão "Fechar" e "Baixar original" no topo; foco preso na janela e devolvido à imagem ao fechar.
- **Amigos:** as abas foram para o cabeçalho do palco (uma barra a menos). No tablet e no celular elas ficam na segunda linha do cabeçalho e "Adicionar" vai para a linha do título. Isso **corrige a pendência da Etapa 4**: o contador de "Pendentes" não fica mais coberto. Setas ← → andam entre as abas.
- **Janelas:** o foco inicial não "rouba" mais o foco de quem já clicou em outro campo da janela (o texto podia ir parar no campo errado; apareceu como falha intermitente em `channels.e2e.mjs`).

### Arquivos
- `papo/server/model.js`: campo `private` (só leitura) em cada canal enviado.
- `papo/public/js/layout.js`: barra lateral, menus, "Mover para categoria…", excluir pelo menu, cabeçalho da DM e de Amigos, foco preservado ao redesenhar o cabeçalho.
- `papo/public/js/chat.js`: mensagens (selo, teclado, menu, resposta como botão), moldura do campo, campo sem permissão, menções acessíveis, boas-vindas, atalhos.
- `papo/public/js/ui.js`: menu em folha, `sheetMenus()`, separadores limpos, imagem em tela cheia, foco inicial das janelas.
- `papo/public/js/friends.js`: abas persistentes para o cabeçalho, `openFriendsTab()`, setas.
- `papo/public/js/shell.js`: teclado virtual (`--app-h`); o soltar do dedo não aciona item da folha.
- `papo/public/js/icons.js`: `arrowUp`.
- `papo/public/index.html`: `interactive-widget=resizes-content`.
- `papo/public/css/app.css` e `components.css`: estilos acima (só tokens; `tokens.css` não mudou).
- Testes: `papo/test/e2e/conversas.e2e.mjs` (novo, no `run.mjs`); `papo/test/canais-privados.test.js` (+1); `papo/test/design-tokens.test.js` (+6); `redesign.e2e.mjs` e `design-system.e2e.mjs` atualizados para o novo cabeçalho de Amigos e o novo campo sem permissão.
- Documentação: `docs/DESIGN-SYSTEM.md` (seção 7, "Servidores, canais e conversas").

---

## Nova fase — Etapa 4 (2026-12-28): redesign da interface principal

**Só front-end.** Sem mudanças no backend, no banco, nas regras de negócio ou nas permissões. Nenhuma dependência nova. `site/` intocado.

### O que mudou
- **Moldura e palco:** barra de servidores e lateral viram uma moldura única (`--bg-1`); a área principal é um painel recuado 8px, com filete, raio de 16px e sombra leve. No celular o palco ocupa a tela toda, como antes.
- **Identidade própria:** seleção sempre em azul (canal, conversa, Amigos, abas, configurações, botão ligado). Na barra de servidores:
  - quadrados de raio fixo, que não viram círculo;
  - indicador solto da borda, que fica azul no servidor aberto;
  - Início com o gradiente da marca;
  - "+" tracejado neutro (não verde).
- **Lateral:**
  - cabeçalho alinhado com o do palco;
  - "Buscar conversas" como campo de verdade (a etiqueta Ctrl K esticava e cortava o texto);
  - painel do usuário como uma doca, que se junta ao painel de voz.
- **Cabeçalho:** busca com lupa e borda ≥ 3:1, que alarga no foco; botão ligado em azul.
- **Membros:** na superfície da conversa, separados por filete.
- **Amigos:**
  - abas em pílula;
  - "Adicionar amigo" no azul principal e sempre à vista no celular (antes sumia para fora da tela);
  - busca e "adicionar amigo" com borda ≥ 3:1;
  - atalhos do rodapé mais compactos.
- **Campos de busca:** a pendência de contraste não textual da Etapa 3 foi resolvida nos cinco campos (cabeçalho, amigos, Buscar conversas, configurações, adicionar amigo).
- **Acessibilidade:**
  - o botão do nome do servidor passou a informar `aria-expanded` (a seta girando existia no CSS mas nunca funcionava);
  - o "+" da barra de servidores mantém o anel de foco.
- **Microinterações:** esmaecer curto ao trocar de conversa e de aba, pressionar com leve redução e indicador da barra que cresce. Tudo zera com "reduzir movimento".

### Arquivos
- `papo/public/css/app.css` (estrutura, barra de servidores, lateral, cabeçalho, membros, amigos, configurações, responsivo).
- `papo/public/css/components.css`: `.icon-btn.active` em azul.
- `papo/public/css/tokens.css` + cópia do Desktop: `--rail-edge` vale nos três temas; `--ring-side-selected` substitui `--ring-side-active`.
- `papo/public/js/layout.js`: lupa junto da busca do cabeçalho; `aria-expanded` no botão do servidor.
- `papo/public/js/ui.js`: `popout()` marca `aria-expanded` em quem tem `aria-haspopup`.
- Testes: `papo/test/e2e/redesign.e2e.mjs` (novo); `papo/test/design-tokens.test.js` (+6); `papo/test/e2e/design-system.e2e.mjs` (miniatura do tema com moldura e palco); `papo/test/e2e/run.mjs`.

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
- ~~**Reenvio de mensagem:** o servidor não deduplica pelo `nonce`.~~ **Resolvido na Etapa 9:** o servidor reconhece o `nonce` e devolve a mensagem que já existe.
- ~~**Mensagens com erro não sobrevivem a recarregar a página.**~~ **Resolvido na Etapa 9:** ficam na fila de envio do aparelho (`js/outbox.js`).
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
- O CSS antigo tinha duas camadas sobrepostas ("base" + uma camada antiga de "ajustes") com cores fixas espalhadas. Agora é **uma camada só**, baseada em tokens no `:root`: marca, superfícies `--bg-0`…`--bg-5`/`--bg-elev`, texto, estados, raios, sombras, tipografia (Segoe UI Variable) e movimento. `prefers-reduced-motion` respeitado.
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
- ~~Cor de fundo da janela do Electron (`#20212e` → `#0d0e14`) ao mexer de novo no `main.js`.~~ Feito na Etapa 3 da nova fase (2026-12-23): `WINDOW_BG` em `main.js` acompanha `--bg-0`/`--bg-2`; vale no próximo instalador.
- ~~O projeto **não é um repositório git**~~: já é (branch `atualizacao-final-papo`); as Etapas 1–11 aguardam commit autorizado.

## O que NÃO foi testado
- Celulares e tablets **reais** (só emulação do Chrome); Safari e Firefox.
- No iPhone, o gesto de "voltar" da borda da tela é do sistema e não pode ser bloqueado.
- Detecção de música com o Spotify real (testada com sessão real do Chrome).
- Instalador novo (não gerado: exige autorização).

## Próximos passos
1. ~~**Fase 6:** aba Aparência e revisão geral das configurações~~ (feito na Etapa 7). **Agora:** resolver os bloqueadores de
   lançamento de `docs/RELATORIO-FINAL.md` (seção 9.1) e, com autorização, seguir o procedimento de publicação (seção 11).
2. **Evoluções possíveis** (precisam de decisão):
   - ~~áudio do computador no compartilhamento de tela~~ (feito na Etapa 10, Friend-PC);
   - volume acima de 100%;
   - ~~deduplicação de mensagens pelo `nonce` no servidor~~ (feito na Etapa 9);
   - sincronizar as preferências de privacidade entre aparelhos (migration).
3. **Quando autorizado:** gerar um instalador de teste para validar no app instalado o seletor de tela e a detecção automática.
