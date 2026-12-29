# Lançamento do PAPO: estado, publicação e rollback

Preparado em 29/12/2026. **Ainda não publicado:** falta a equipe autorizar as migrations no banco de produção.

## Endereços

| Parte | Endereço | Hospedagem |
|---|---|---|
| App | `https://papo-api-u1wu.onrender.com` | Render |
| Site | `https://paposite-bay.vercel.app` | Vercel (GitHub `Kaka957/papo`, branch `main`, pasta `site`) |

Produção hoje: merge `0c912d6` (site, confirmado na Vercel; app, conferido pelo conteúdo de alguns arquivos públicos).

## Bloqueio: o deploy do app altera o banco

O servidor aplica as migrations pendentes quando sobe. A produção está na 008; esta versão traz:

| Migration | O que faz em dados existentes |
|---|---|
| `009_sessoes_notificacoes` | acrescenta colunas em `sessions` e preenche o identificador das sessões atuais; cria `notify_prefs` |
| `010_sessoes_id_automatico` | valor padrão para o identificador |
| `011_plus_cobranca` | colunas de Plus em `users`, copiando o Plus atual para `plus_grant_until`; tabelas de cobrança (vazias sem provedor); amplia uma restrição de `plus_grants` |
| `012_denuncias_atividades_envio` | colunas em `users`, `reports`, `admin_actions`, `messages`; tabelas de casos e registro de atividades |

Nenhuma apaga dados. Não há como publicar o app novo sem elas. O site não deve ir sozinho: os botões de Android e
iPhone levam a `/instalar`, que não existe no app publicado hoje (404).

## Publicação (depois da autorização)

1. No painel do Render, conferir: branch e Auto-Deploy do serviço; `STORAGE=db`; `OWNER_USER_ID`.
2. Fazer o **backup do banco** de produção e anotar onde ficou.
3. Unir `atualizacao-final-papo` à `main` e enviar. A Vercel publica o site sozinha; o Render publica o app (se o
   Auto-Deploy estiver ligado; senão, "Manual Deploy").
4. Conferir no log do Render: `migrations aplicadas: 009 ... 012`. Conferir `/api/health` (campo `build`),
   `/manifest.webmanifest`, `/sw.js`, `/instalar`, `/offline.html`.
5. Testar login, mensagem, chamada, central de downloads. Depois, [CHECKLIST-APARELHOS.md](CHECKLIST-APARELHOS.md).

## Rollback

- **Site:** Vercel → projeto `paposite` → Deployments → deploy de `0c912d6` → Promote / Instant Rollback.
- **App:** Render → serviço → Events/Deploys → deploy anterior → Rollback. **Não é preciso desfazer o banco:** foi
  ensaiado localmente que o código de `0c912d6` funciona num banco já na 012 (sessão existente, login, cadastro,
  mensagens, criar servidor, sair) e que depois dá para voltar ao código novo.
- Atenção: se o Plus for concedido ou removido **enquanto** o código antigo estiver no ar, conferir essas contas depois de
  voltar ao novo (o antigo não atualiza `plus_grant_until`).
- Restaurar o backup é o último recurso: perde o que foi escrito depois dele.
