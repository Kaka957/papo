# Auditoria técnica do PAPO (Etapa 1)

Data: 2026-12-08. Escopo: pasta `papo-desktop/` recebida (Electron + servidor Node em `papo/`).

## 1. Estado recebido

| Item | Situação |
|---|---|
| Servidor | Node 22+, HTTP puro (sem framework), ~2.000 linhas em `papo/server`. Código limpo, comentado, **sem dependências npm**. |
| Banco | SQLite via `node:sqlite` (síncrono), arquivo `data/papo.db`, WAL, FTS5 para busca. 17 tabelas. |
| Tempo real | **SSE** (`/api/events`) para servidor→cliente; cliente→servidor por `POST` (digitando, sinalização WebRTC). Reconexão e ressincronização já existem no cliente (`realtime.js`). |
| Voz/vídeo | WebRTC em malha (P2P), sinalização via SSE+POST, salas em memória, credenciais TURN temporárias (HMAC, padrão coturn). Código existe; **nunca foi validado com mídia real entre redes**. |
| Uploads | Disco local (`data/uploads`), tipo detectado por assinatura de bytes, SVG/HTML recusados, nome aleatório, CSP `sandbox` na entrega, Range. Bom. |
| Segurança | scrypt (N=32768), sessão com token 256 bits (só o hash no banco), cookie HttpOnly+SameSite=Strict (+`__Host-` em HTTPS), CSRF por token + cabeçalho `X-Papo` + checagem de origem, CSP estrita, rate limits (memória), SQL 100% parametrizado, logs de acesso (Marco Civil), exportação/exclusão de conta (LGPD). **Pontos fortes a preservar.** |
| Front-end | JS puro em módulos ES (`public/js`), sem build. Mesma origem da API (caminhos relativos `/api/...`). |
| Desktop | Electron 37 abre um servidor local (`node.exe` embutido, 127.0.0.1) e mostra numa janela. Dados em `%APPDATA%\Papo\data`. **É exatamente o modelo "cada PC é uma comunidade" que precisa acabar.** |
| Plus | `users.plus_until`; benefícios (GIF animado, cor de nome, uploads maiores, emojis extras, tela 1080p60) já vinculados à conta. Concessão por script `admin.js`. Sem cobrança (correto). |

## 2. Achados (problemas e lacunas)

1. **`deploy/` NÃO existe**, embora `papo/LEIAME.md` (passo 6) e `config.env.exemplo` a citem (Caddyfile, nginx.conf, turnserver.conf, papo.service, backup.sh). Tudo isso será criado do zero.
2. **`test/` NÃO existe**, embora `papo/package.json` aponte para `test/api.test.js` e `test/browser.test.js`. Não há testes para preservar; "testes antes" = nenhum executável. Serão criados.
3. **`papo.db` não veio no pacote** (nem `%APPDATA%\Papo`). Não há dados reais a migrar nesta máquina; a ferramenta de migração será construída e validada com um banco SQLite sintético no esquema original. Quem tiver dados reais roda a ferramenta no PC onde eles estão.
4. Não existem: **amizades, bloqueio, e-mail, recuperação de senha, "encontrar usuários"**. DMs só com quem divide servidor (anti-spam).
5. Cargos são fixos (dono/moderador/membro) com permissões configuráveis por cargo. Atende "gerenciar cargos/permissões" de forma simplificada; cargos customizados ficam como evolução.
6. Rate limit, estado de voz, "digitando" e conexões SSE vivem **em memória do processo** → só funciona com 1 instância. Documentado como limite; caminho de escala (LISTEN/NOTIFY + Redis) descrito.
7. Todo acesso ao banco é **síncrono**; PostgreSQL exige reescrever os pontos de chamada para `async/await` (≈ 250 chamadas).
8. Armazenamento só em disco local.
9. CSP `connect-src 'self'` e cookies `__Host-` exigem que **UI e API fiquem na mesma origem**. Decisão: web app e API servidos por `app.<dominio>` (e `api.<dominio>` como alias opcional). Evita CORS com credenciais, mantém CSRF simples.
10. `main.js` (Electron) aceita permissões de mídia só da origem local; precisa aceitar a origem remota configurada.

## 3. Arquitetura-alvo

```
 Navegador ──┐                       ┌── PostgreSQL (único banco oficial)
 Desktop ────┼─HTTPS─ nginx ─ Node ──┼── S3 compatível (ou disco do servidor, opcional)
 Site ───────┘  (app./api.)   │      └── SMTP (recuperação de senha)
                              └─ SSE tempo real      coturn (TURN/STUN) ← WebRTC
```

* **Banco**: PostgreSQL com `pg` (Pool). Um único dialeto SQL no código. Migrations versionadas em `papo/server/migrations/*.sql` com checksum e trava consultiva. PGlite (PostgreSQL real em WASM) só para desenvolvimento local sem instalar nada; SQLite só como **origem** da ferramenta de migração.
* **Tempo real**: mantido SSE + POST (funciona atrás de proxies/HTTP2, já tem reconexão e ressincronização). WebSocket não traria ganho aqui e obrigaria a reescrever a sinalização de voz já existente.
* **Desktop**: Electron vira cliente fino que carrega a URL oficial (`PAPO_APP_URL`). Sem `node.exe` embutido, sem servidor local em produção. Modo local de desenvolvimento preservado (`npm run start:local`).
* **Web**: o mesmo front-end, servido pelo mesmo servidor.
* **Site institucional**: estático em `site/`, domínio raiz.

## 4. Arquivos

Modificados: `papo/server/{db,config,index,app,auth,model,events,uploads,voice}.js`, `routes/{auth,servers,messages,voice}.js`, `papo/scripts/admin.js`, `papo/public/js/*` (amigos, recuperação de senha), `main.js`, `package.json`, `LEIA-ME.md`.
Novos: `papo/server/{migrate,storage,mailer}.js`, `papo/server/migrations/*`, `papo/server/routes/social.js`, `papo/scripts/{migrate-sqlite,backup}.js`, `papo/test/*`, `site/*`, `deploy/*`, `docs/*`.
