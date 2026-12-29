# Arquitetura do Papo

## Visão geral

```
        Windows (Electron)        Navegador              Site institucional
        app que abre o ──┐        (PWA instalável)        (estático, /downloads)
        servidor central │             │                          │
                         ▼             ▼                          │ link "Entrar"/"Baixar"
                 https://app.DOMINIO  (mesma origem: tela + API + tempo real)
                         │
                   Caddy / nginx  ── HTTPS, compressão, limite de corpo
                         │
                   Papo (Node.js, 1 processo)
                  ┌──────┼───────────────┬─────────────────────┐
                  ▼      ▼               ▼                     ▼
            PostgreSQL   S3 (privado)    SMTP                  coturn (TURN/STUN)
            (fonte da    arquivos        e-mails de            chamadas atrás de NAT
             verdade)    enviados        senha/confirmação     (senhas temporárias HMAC)
```

- **Uma fonte da verdade:** o PostgreSQL do servidor central. O app Windows, o navegador e o site usam o **mesmo** servidor e a
  **mesma conta**. Nenhum banco roda no computador da pessoa em produção (o modo local do app desktop existe só para desenvolvimento).
- **Mesma origem:** a tela, a API e o tempo real saem de `https://app.DOMINIO`. Isso permite cookies `__Host-` (HttpOnly, Secure,
  SameSite=Strict), CSP estrita (`connect-src 'self'`) e CSRF simples.
- **Site separado:** arquivos estáticos em outro domínio, sem acesso à sessão do app.

## Componentes

| Parte | Onde | Notas |
|---|---|---|
| Servidor | `papo/server/` | Node 22.13+; HTTP puro, sem framework. Rotas em `routes/` (contas, servidores, mensagens, voz, social) |
| Banco | `server/db.js`, `migrate.js`, `migrations/*.sql` | PostgreSQL (`pg`), um dialeto SQL único; PGlite (Postgres em WASM) só para desenvolvimento |
| Tempo real | `server/realtime.js`, `events.js` | SSE (servidor→cliente) + POST (cliente→servidor). O cliente reconecta e re-sincroniza o estado |
| Chamadas | `server/voice.js` + WebRTC no navegador | O servidor só faz a **sinalização**; áudio/vídeo/tela vão entre os navegadores (ou pelo TURN) |
| Arquivos | `server/storage.js`, `uploads.js` | driver `db` (padrão: dentro do PostgreSQL, em pedaços de 1 MiB, tabelas `file_objects`/`file_chunks`; funciona em hospedagem com disco temporário), `s3` (bucket privado) ou `local` (só com disco persistente); acesso sempre intermediado pelo app (confere permissão) |
| Papo Plus e administração | `server/plus.js`, `routes/admin.js`, `public/js/admin.js`, `public/js/plusPage.js` | o que vale fica em `users.plus_until` = o maior entre a concessão da equipe (`plus_grant_until`) e o período pago (`plus_paid_until`); histórico em `plus_grants`; proprietário por `users.is_owner` ou `OWNER_USER_ID`, administradores por `users.is_admin` ou `ADMIN_USER_IDS`, conferidos em cada pedido |
| Assinatura do Plus (desligada) | `server/billing.js`, `routes/billing.js`, migration `011_plus_cobranca.sql` | núcleo sem provedor: pedidos, avisos assinados e idempotentes do provedor (sempre conferidos consultando o provedor), pagamentos em fila, reembolso/contestação, cancelamento. Só liga com `BILLING_PROVIDER` + `PLUS_PLANS` e um adaptador registrado — nenhum existe ainda (`docs/PAPO-PLUS.md`) |
| Moderação | `server/moderation.js`, `accounts.js`, migration `007_moderacao.sql` | banimentos em `account_bans` + `users.banned_until` (conferido no login e em todo pedido; sessões apagadas ao banir; aviso `session_end` em tempo real com os dados da suspensão); hierarquia em `assertCanModerate`; histórico só de leitura em `admin_actions`; antibanimento por HMAC de aparelho (`device_links`) e IP (`ip_signals`, só alerta) e `security_events`; exclusão definitiva reaproveita a exclusão LGPD |
| Central de denúncias (Etapa 9) | `server/reports.js`, `routes/reports.js`, `public/js/reports.js`, migration `012_denuncias_atividades_envio.sql` | um caso (`report_cases`) por mensagem enquanto aberto, as denúncias (`reports`) ligadas a ele, anexos guardados como evidência (`report_files`, até 180 dias depois da decisão); equipe = proprietário, administradores e moderadores do Papo (`users.is_moderator`), conferida em cada pedido (`/api/mod/*`, 404 para os outros); decisões no mesmo histórico do painel (`admin_actions.case_id`); contador em tempo real só para a equipe (`mod_reports`). Detalhes em `docs/MODERACAO.md` |
| Registro de atividades (Etapa 9) | `server/audit.js`, `serverSettings.js` | `server_audit`, escrito só pelo servidor nas rotas de membros, canais, categorias, convites, mensagens e cargos; lido por quem modera o servidor, filtrado pelos canais que a pessoa vê; 180 dias |
| Envio confiável (Etapa 9) | `routes/messages.js`, `public/js/outbox.js`, `chat.js` | nonce por mensagem com índice único (autor, nonce): repetir o envio devolve a mesma mensagem; fila de envio e rascunhos no `localStorage` do aparelho, por conta; nova tentativa automática ao abrir e ao reconectar |
| Rich Presence | `server/activity.js`, `activityArt.js`, `desktop/activity.js`, `public/js/activity.js` | atividade só em memória, por conexão; capas oficiais de jogos do catálogo (Steam) buscadas e guardadas em cache pelo servidor (`/api/art/steam/:id`, lista fechada); ícone do programa e capa do álbum enviados pelo app (≤ 24 KB, conferidos, em memória, `/api/activity-art/:hash`) |
| Chamadas | `server/voice.js`, `public/js/voice.js` | WebRTC em malha (até 6 por sala); o servidor só sinaliza. Cada página tem uma sessão (`rtcSession`) e cada conexão uma geração: recarregar no meio da chamada refaz a conexão sem travar. STUN público por padrão; TURN opcional |
| Friend-PC (Etapa 10) | `public/js/friendpc.js`, `public/js/voice.js`, `server/voice.js`, `main.js` + `desktop/pages/picker.*` | tela + som do computador na mesma `MediaStream` da chamada; ponteiro e marcações por dois canais de dados WebRTC negociados (ids 7 e 8) dentro das conexões que já existem; o servidor guarda só o estado da transmissão (`screenAudio`, `screenInteract`, `screenBlocked`, `screenSurface`) e cada aparelho confere cada mensagem com ele. No app do Windows o som vem do dispositivo `loopbackWithoutChrome` (deixa o próprio Papo de fora: sem eco). Detalhes em `docs/FRIEND-PC.md` |
| E-mail | `server/mailer.js` | nodemailer/SMTP; **desligado e avisado** quando não configurado (nada simulado) |
| Web | `papo/public/` | JavaScript puro (ES modules), sem build. Instalável como PWA (etapa final): Android pelo navegador, iPhone e iPad pelo Safari. `manifest.webmanifest` com os ícones da identidade oficial (comuns e "maskable"), `sw.js` (páginas sempre da rede; sem conexão, mostra `/offline.html`; nunca responde por `/api/`, `/files/` nem `/downloads/`), página `/instalar` com o passo a passo de cada aparelho, e aviso "Uma versão nova do PAPO está disponível" (compara o `build` de `/api/health`). Detalhes em `docs/RELATORIO-PWA-DOWNLOADS.md` |
| Desktop | `main.js`, `desktop/` | Electron: abre sempre o servidor oficial (sem tela de endereço; só build/`PAPO_API_URL` mudam isso), tela "Conectando…" que espera o servidor acordar, tela offline com "Tentar de novo", detecção de atividade, atualização opcional |
| Site | `site/` | HTML/CSS/JS estáticos. Central de downloads: o Windows lê a última versão publicada no GitHub Releases (`api.github.com`) e mostra nome, versão, tamanho e SHA-256; os cartões de Android e iPhone levam à página `/instalar` do app (endereço em `site/config.js`, `appUrl`) |
| Deploy | `deploy/` | Docker Compose (Caddy+Postgres+app+coturn) **ou** Ubuntu (systemd+nginx+certbot) |

## Dados e consistência (PostgreSQL)

- **Migrations versionadas** (`001_inicial.sql`, `002_social_email.sql`), cada uma numa transação, com **checksum**: alterar uma
  migration já aplicada faz o app recusar iniciar. `pg_advisory_xact_lock` impede duas instâncias de migrarem ao mesmo tempo.
- **Transações** com retry automático em conflito de serialização/deadlock (`40001`/`40P01`).
- **Operações atômicas** onde há corrida: consumo de convite (`UPDATE … RETURNING`, com teste de concorrência), tokens de e-mail
  de uso único, pedidos de amizade cruzados (`FOR UPDATE`). Etapa 9: denúncia da mesma mensagem ao mesmo tempo
  (`ON CONFLICT` em índice único parcial) e envio repetido da mesma mensagem (`ON CONFLICT (author_id, client_nonce)`),
  ambos com teste de pedidos simultâneos; a decisão de um caso trava a linha do caso (`FOR UPDATE`).
- **Busca de mensagens:** coluna `tsvector` gerada (sem acento) + índice GIN.
- **Banco precisa ser UTF-8**; o servidor recusa iniciar em banco com outra codificação.

## Escalabilidade: o que se sabe e o que não se sabe

### Medido (teste de carga local, `npm run carga`, PostgreSQL nativo, mesma máquina de 8 núcleos / 15 GB)

O gerador de carga roda em outro processo, mas **na mesma máquina** que o servidor e o banco: serve para achar limites e regressões,
**não** para prometer capacidade de produção.

| Cenário (pessoas conectadas em tempo real) | Mensagens/s | Entregas/s | Envio p99 | Entrega p99 | Perdas/erros | RAM do servidor |
|---|---|---|---|---|---|---|
| 100 pessoas, 4 salas de 25, 0,5 msg/s/pessoa | ~50 | ~1,2 mil | 13 ms | 13 ms | 0 / 0 | 75 MB* |
| 500 pessoas, 10 salas de 50, 0,1 msg/s/pessoa | ~50 | ~2,5 mil | 14 ms | 15 ms | 0 / 0 | 109 MB |
| 500 pessoas, 10 salas de 50, **1 msg/s/pessoa** (extremo) | ~387 | ~19 mil | 1,3 s | 1,3 s | 0 / 0 | 255 MB |

\* essa linha foi medida com o gerador no mesmo processo do servidor; as demais, em processos separados.

**Repetição na auditoria da Etapa 11 (2026-12-28/29, mesma máquina, i7-4770, 8 threads):** 500 pessoas, 10 salas de 50,
0,1 msg/s/pessoa, 30 s, com o código final da etapa → 1.501 mensagens (~50/s), 75.050 de 75.050 entregas, 0 erros, 0 respostas
429; envio p50/p95/p99 6/10/14 ms (máx. 90 ms), entrega p99 16 ms, leitura do histórico p99 15 ms; servidor com 71 MB de RAM
(heap 18 MB). Uma rodada anterior, no meio da etapa, deu números parecidos (envio p99 18 ms, 72 MB). Para medir,
foi preciso corrigir o próprio gerador de carga (`scripts/carga.js` guardava só o último cookie recebido; desde o cookie de
aparelho, o de sessão era sobrescrito e todo pedido depois do cadastro dava 401).

### Otimizações feitas na auditoria (Etapa 11)

| O quê | Antes | Depois | Como |
|---|---|---|---|
| Carga inicial (`/api/bootstrap`) de quem está em 50 servidores | mediana 49 ms | 9 ms | os canais, categorias, permissões e contagem de membros de todos os servidores saem em 4 consultas, em vez de 4 por servidor (N+1). Resposta idêntica byte a byte (111.823 bytes), conferida por teste para dono, moderador e membro |
| Carga inicial com 5 servidores | 8,5 ms | 5,7 ms | idem |
| Arquivos do site (40 arquivos: página do app, JS e CSS) | 998 KB por visita sem cache | 258 KB com brotli (−74%), 288 KB com gzip | o app comprime HTML/JS/CSS/SVG uma vez por versão do arquivo e guarda na memória (brotli nível 10, gzip 9); ETag próprio por codificação; respostas 304 continuam valendo. A API **não** é comprimida (risco BREACH, ver `SEGURANCA.md`). **Ganho real depende da hospedagem:** o Render (hospedagem atual) **já comprime** sozinho — conferido em 2026-12-29 com uma leitura pública: `/js/voice.js` e até `/api/health` voltam com `Content-Encoding: br`. Lá, o ganho de tamanho é pequeno ou nenhum; o ganho é para quem hospedar sem um proxy que comprima. Atrás do Caddy, o `encode` dele não comprime de novo uma resposta que já vem comprimida |

| Memória do app aberto por muito tempo (trocar de canal, abrir/fechar Configurações e perfil, 25 vezes cada) | +208 ouvintes de eventos nas trocas de canal; +275 ouvintes e +2.575 nós nos perfis | +0 em tudo | ouvintes de arrastar e soltar do chat postos uma vez só (antes, a cada conversa — e um arquivo solto virava vários anexos); perfil completo e cartão de perfil cancelam as inscrições ao fechar. Medido com o Chrome depois de coletar o lixo (`auditoria-final.e2e.mjs`) |

Medidas de tempo feitas com servidor local, sem rede real: servem para comparar antes/depois, não para prometer o tempo em produção.

Leitura: com tráfego de conversa realista, a folga é grande; no cenário extremo (cada pessoa enviando 1 msg/s para salas de 50)
o processo único satura (CPU do *fan-out*) e a latência sobe para ~1 s **sem perder mensagens**. Não houve teste com milhares de
conexões, nem com banco/servidor em máquinas separadas, nem com TURN em carga.

### Limites de arquitetura conhecidos (instância única)

Hoje o Papo **deve rodar em UMA instância**. Estado em memória do processo:
1. registro das conexões em tempo real (quem está online, para quem entregar cada evento);
2. salas de voz e presença;
3. limitadores de requisições (zeram ao reiniciar).

**Caminho para mais de uma instância** (não implementado):
- eventos entre instâncias: PostgreSQL `LISTEN/NOTIFY` (simples, bom até certo ponto) ou Redis pub/sub;
- limitadores e estado de voz/presença: Redis;
- balanceador com afinidade não é necessário para SSE se os eventos forem propagados via pub/sub;
- PgBouncer na frente do PostgreSQL quando houver muitas instâncias;
- réplica de leitura para buscas/históricos pesados.

### Gargalos previsíveis (para investigar antes de crescer)

- **Busca de pessoas por nome de exibição** usa `LIKE '%…%'` sem índice: custo cresce com o número de contas. Mitigações: limite de
  30 buscas/min por pessoa; solução futura: índice `pg_trgm` (exige a extensão no PostgreSQL gerenciado).
- **Fan-out de eventos** para servidores muito grandes (milhares de membros online) é feito pelo processo Node.
- **Colunas de referência sem índice** (auditoria da Etapa 11): `server_audit.actor_id`, `admin_actions.admin_id`, `invites.creator_id`,
  `friendships.requested_by` e algumas outras chaves estrangeiras não têm índice. No uso normal não pesa (as consultas do app vão
  por outras colunas), mas **excluir uma conta** faz o banco procurar a pessoa nessas tabelas inteiras. Fica para quando o banco
  crescer; criar os índices é uma migração nova, a testar em banco local antes.
- **Tabelas sem limpeza automática**: `plus_checkouts` e `billing_events` (pagamentos, hoje desligados) e as cópias guardadas das
  mensagens denunciadas (prazo a definir pela equipe). As demais (sessões, registros de acesso, nonces, registro de atividades,
  anexos de evidência) já têm limpeza.
- **Chamadas** são malha P2P (cada participante envia para todos): máx. 6 por sala (`MAX_VOICE_PER_ROOM`). Salas maiores exigem um SFU.
  Na transmissão de tela isso pesa mais: quem compartilha envia uma cópia por pessoa (até ~40 Mbps em 1080p60 do Plus com 5
  pessoas). Mitigações já feitas (Etapa 10): o WebRTC reduz cada cópia conforme a conexão e a transmissão pausa para quem não
  está olhando. Um SFU resolveria de vez — não contratado nem implementado.
- **Transmissão de tela e vídeo pelo TURN** consome banda do VPS (o coturn relaya a mídia quando o P2P falha).
- Faltam métricas (Prometheus) para enxergar tudo isso em produção.

## Decisões e por quê

| Decisão | Motivo |
|---|---|
| PostgreSQL único em vez de um banco por PC | contas globais, amigos e servidores só fazem sentido com uma fonte da verdade |
| SSE + POST em vez de WebSocket | funciona atrás de proxies comuns, reconexão simples; migrar para WebSocket é possível sem mudar o resto |
| Mesma origem para tela e API | cookies `__Host-`, CSRF e CSP mais simples e fortes |
| App desktop = janela do servidor | uma só versão do cliente; atualizar o servidor atualiza todo mundo |
| S3 privado com acesso pelo app | permissões por canal/DM ficam no servidor; o bucket nunca é público |
| P2P para chamadas | custo baixo; TURN só quando preciso. Limita o tamanho das salas |
| Nonce no servidor + fila no aparelho para mensagens (Etapa 9) | a fila sozinha poderia duplicar quando a resposta se perde; o nonce sozinho não salvaria o que estava na tela ao reconectar ou recarregar. A fila dura 2 dias e o nonce 3: uma nova tentativa nunca encontra o nonce já apagado |
| Friend-PC dentro da chamada existente (Etapa 10) | uma segunda infraestrutura (servidor de mídia, WebSocket próprio) traria custo e outra superfície de ataque; os canais de dados WebRTC já existem entre os participantes autorizados, têm a menor latência possível (direto entre os aparelhos) e o ponteiro vai sem reenvio. O servidor valida quem está na sala e guarda as permissões; cada aparelho confere cada mensagem |
| Moderador do Papo como cargo separado (Etapa 9) | analisar denúncias não deveria dar acesso a suspender, excluir contas ou mexer no Plus; a hierarquia (proprietário > administrador > moderador > conta) decide quem pode apagar a mensagem de quem |
