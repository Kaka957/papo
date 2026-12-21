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
| Papo Plus e administração | `server/plus.js`, `routes/admin.js`, `public/js/admin.js` | prazo em `users.plus_until`, histórico em `plus_grants`; proprietário por `users.is_owner` ou `OWNER_USER_ID`, administradores por `users.is_admin` ou `ADMIN_USER_IDS`, conferidos em cada pedido |
| Moderação | `server/moderation.js`, `accounts.js`, migration `007_moderacao.sql` | banimentos em `account_bans` + `users.banned_until` (conferido no login e em todo pedido; sessões apagadas ao banir; aviso `session_end` em tempo real com os dados da suspensão); hierarquia em `assertCanModerate`; histórico só de leitura em `admin_actions`; antibanimento por HMAC de aparelho (`device_links`) e IP (`ip_signals`, só alerta) e `security_events`; exclusão definitiva reaproveita a exclusão LGPD |
| Rich Presence | `server/activity.js`, `activityArt.js`, `desktop/activity.js`, `public/js/activity.js` | atividade só em memória, por conexão; capas oficiais de jogos do catálogo (Steam) buscadas e guardadas em cache pelo servidor (`/api/art/steam/:id`, lista fechada); ícone do programa e capa do álbum enviados pelo app (≤ 24 KB, conferidos, em memória, `/api/activity-art/:hash`) |
| Chamadas | `server/voice.js`, `public/js/voice.js` | WebRTC em malha (até 6 por sala); o servidor só sinaliza. Cada página tem uma sessão (`rtcSession`) e cada conexão uma geração: recarregar no meio da chamada refaz a conexão sem travar. STUN público por padrão; TURN opcional |
| E-mail | `server/mailer.js` | nodemailer/SMTP; **desligado e avisado** quando não configurado (nada simulado) |
| Web | `papo/public/` | JavaScript puro (ES modules), sem build; `manifest.webmanifest` (instalável) |
| Desktop | `main.js`, `desktop/` | Electron: abre sempre o servidor oficial (sem tela de endereço; só build/`PAPO_API_URL` mudam isso), tela "Conectando…" que espera o servidor acordar, tela offline com "Tentar de novo", detecção de atividade, atualização opcional |
| Site | `site/` | HTML/CSS/JS estáticos; botão de download lê `/downloads/latest.json` |
| Deploy | `deploy/` | Docker Compose (Caddy+Postgres+app+coturn) **ou** Ubuntu (systemd+nginx+certbot) |

## Dados e consistência (PostgreSQL)

- **Migrations versionadas** (`001_inicial.sql`, `002_social_email.sql`), cada uma numa transação, com **checksum**: alterar uma
  migration já aplicada faz o app recusar iniciar. `pg_advisory_xact_lock` impede duas instâncias de migrarem ao mesmo tempo.
- **Transações** com retry automático em conflito de serialização/deadlock (`40001`/`40P01`).
- **Operações atômicas** onde há corrida: consumo de convite (`UPDATE … RETURNING`, com teste de concorrência), tokens de e-mail
  de uso único, pedidos de amizade cruzados (`FOR UPDATE`).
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
- **Chamadas** são malha P2P (cada participante envia para todos): máx. 6 por sala (`MAX_VOICE_PER_ROOM`). Salas maiores exigem um SFU.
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
