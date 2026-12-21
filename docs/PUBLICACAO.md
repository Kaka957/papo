# Publicar o Papo na internet

> **Estado honesto:** nada foi publicado. Esta pasta entrega o software, os testes e os arquivos de infraestrutura
> (`deploy/`). **Subir de verdade exige coisas que só você pode fornecer** (lista abaixo). Os arquivos de deploy foram
> escritos e revisados com cuidado, mas **não foram executados** em um VPS real (veja "O que foi e não foi testado").

## 1. O que você precisa fornecer

| Item | Para quê | Custo aproximado* |
|---|---|---|
| **Domínio** (ex.: `papo.com.br`) | endereço do site, do app e das chamadas | ~R$ 40/ano (Registro.br) |
| **VPS Ubuntu 22.04/24.04** com IP público fixo | roda o app, o banco, o proxy e o coturn | a partir de ~US$ 6–12/mês (2 vCPU / 2–4 GB) |
| **Bucket S3 compatível, PRIVADO** (AWS S3, Cloudflare R2, Backblaze B2, Wasabi…) | arquivos enviados | centavos/mês no começo |
| **Provedor SMTP** (Amazon SES, Brevo, Mailgun, o do seu domínio…) | recuperação de senha e confirmação de e-mail | grátis a poucos dólares |
| **Destino de backup fora do VPS** (outro bucket, rclone…) | backup de verdade | centavos/mês |
| *(opcional)* **Certificado de assinatura de código** do Windows | tirar o aviso do SmartScreen no instalador | ~US$ 100–400/ano |

\* Valores de referência para dimensionar; consulte os preços atuais dos provedores.

**Sem SMTP** o Papo funciona, mas a recuperação de senha por e-mail fica desligada (a tela avisa, sem fingir).
**Sem TURN** as chamadas funcionam em muitas redes, mas falham atrás de alguns NATs/firewalls.

## 2. Desenho da publicação

```
 papo.com.br            -> site institucional (arquivos estáticos + /downloads com o instalador)
 app.papo.com.br        -> aplicativo web + API + tempo real  (o app Windows também abre este endereço)
 turn.papo.com.br       -> coturn (chamadas atrás de NAT)     (registro DNS "somente DNS", sem CDN/proxy)
```

Crie no DNS registros **A** (e **AAAA** se tiver IPv6) dos três nomes (e `www`) apontando para o IP do VPS.

## 3. Caminho A — Docker Compose (recomendado)

No VPS (como usuário normal com sudo):

```bash
# 1) Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # saia e entre de novo

# 2) Código
sudo mkdir -p /opt/papo && sudo chown $USER /opt/papo
git clone <seu-repositorio> /opt/papo        # ou copie a pasta por scp/rsync
cd /opt/papo/deploy

# 3) Configuração (preencha tudo que está como TROQUE)
cp .env.example .env && chmod 600 .env
nano .env          # gere segredos com:  openssl rand -hex 32

# 4) Firewall (confirme o SSH ANTES de ativar)
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp \
  && sudo ufw allow 3478 && sudo ufw allow 49160:49200/udp && sudo ufw enable

# 5) Subir
docker compose up -d --build
docker compose logs -f app caddy      # o Caddy emite o certificado HTTPS sozinho (precisa do DNS já apontado)

# 6) Conferir
../deploy/healthcheck.sh https://app.SEU-DOMINIO
```

O `docker-compose.yml` **não publica** a porta do banco nem a do app: só o Caddy (80/443) e o coturn ficam expostos.

## 4. Caminho B — Ubuntu direto (systemd + nginx + certbot)

```bash
sudo bash /opt/papo/deploy/instalar-ubuntu.sh
```

O script instala Node 22, PostgreSQL, nginx, certbot e coturn, cria usuário/banco/pastas e instala as unidades systemd.
Ele **para antes** de ligar o que depende de você (DNS, `/etc/papo/papo.env`, certificado). Ele imprime o passo a passo final:
nginx (`deploy/nginx/papo.conf`), `certbot --nginx`, `systemctl enable --now papo`, coturn (`deploy/coturn/turnserver.conf`),
firewall e o timer de backup.

## 5. Depois de subir

1. **Crie sua conta** em `https://app.SEU-DOMINIO/cadastro`.
2. **Torne-se o proprietário** (controle total, protegido contra outros administradores) e use o painel do app
   (Configurações → Painel administrativo) para Papo Plus, banimentos, exclusões e histórico. Não há cobrança embutida.
   - Docker: `docker compose exec app node scripts/admin.js tornar-dono SEU_USUARIO`
   - systemd: `sudo -u papo bash -c 'set -a; . /etc/papo/papo.env; set +a; cd /opt/papo/papo && node scripts/admin.js tornar-dono SEU_USUARIO'`
   - sem terminal (Render): `OWNER_USER_ID=<seu ID>` nas variáveis do serviço (veja a seção 5.1).
   Outros administradores: pelo próprio painel (só o proprietário nomeia), `tornar-admin` ou `ADMIN_USER_IDS`.
   O Plus também pode ser dado pelo terminal: `node scripts/admin.js plus conceder SEU_USUARIO permanente`.
3. **Termos e Privacidade:** edite `papo/public/legal/*.html` (campos `[ENTRE COLCHETES]`) e **faça revisar por um advogado**
   antes de abrir ao público. Ao mudar o texto de forma relevante, altere `TERMS_VERSION`.
4. **Site:** edite `site/config.js` (`supportEmail`, e `appUrl` se o app não for `app.<domínio do site>`).
5. **Instalador Windows** (na máquina Windows de build): veja [DESKTOP.md](DESKTOP.md). Em resumo:
   ```
   set PAPO_API_URL=https://app.SEU-DOMINIO
   set PAPO_UPDATE_URL=https://SEU-DOMINIO/downloads        (opcional: atualização automática)
   npm install && npm run dist
   node scripts/publicar-instalador.js --out <pasta que o servidor serve em /downloads>
   ```
   Docker: gere a pasta com `--out ./dl-out`, envie para o VPS (scp) e copie para o volume:
   `docker compose cp ./dl-out/. app:/downloads/`. systemd: use `--out /var/lib/papo/downloads` direto no VPS.
   O botão **Baixar** do site passa a funcionar sozinho assim que existir o `latest.json`.

### 5.1 Render (hospedagem atual do servidor oficial)

O servidor oficial (`https://papo-api-u1wu.onrender.com`) roda no plano gratuito do Render, que tem duas limitações que o Papo
já trata:

- **O disco é apagado a cada reinício/deploy.** Por isso os arquivos (avatares, banners, anexos) ficam **no PostgreSQL**
  (`STORAGE=db`, o padrão). Se o serviço tiver `STORAGE=local` configurado, o Papo detecta o Render e usa o banco mesmo assim
  (aviso no log), a menos que exista disco persistente e `PERSISTENT_DISK=1`. Imagens que sumiram antes desta versão voltam ao
  padrão automaticamente (e quem estiver online vê na hora); basta enviar de novo.
- **O serviço dorme após 15 minutos sem uso** e leva até ~1 minuto para acordar. O app desktop espera com a tela "Conectando ao
  Papo…" em vez de mostrar erro.

Variáveis a conferir no painel do Render (Environment) **antes do próximo deploy**:

| Variável | Valor |
|---|---|
| `STORAGE` | **`db`** (não use `local` no Render; não defina `PERSISTENT_DISK` nem `ALLOW_LOCAL_STORAGE`) |
| `OWNER_USER_ID` | **o ID da sua conta** (Configurações → Minha conta → ID da conta): sua conta vira a proprietária |
| `ADMIN_USER_IDS` | opcional: IDs de outros administradores (o proprietário também pode nomeá-los pelo painel) |
| `ACTIVITY_ART` | opcional: `off` desliga as capas de jogos do Rich Presence (padrão: ligado) |
| `TURN_URLS` + `TURN_USERNAME`/`TURN_PASSWORD` (ou `TURN_SECRET`) | opcional: um serviço TURN, para chamadas atrás de NAT restrito |

As migrations `007_moderacao.sql` (proprietário, banimentos, histórico administrativo, sinais de aparelho/IP) e
`008_molduras.sql` (coluna `users.avatar_frame`, das molduras de perfil) rodam sozinhas na subida; não apaga nem altera dados existentes. `GET /api/health` mostra `storage` (deve ser `db`). No primeiro deploy, imagens enviadas ao servidor antigo desde o último
reinício dele voltam ao padrão (o disco novo não as tem) e precisam ser enviadas de novo uma vez; detalhes em
[ATUALIZACAO-FINAL.md](ATUALIZACAO-FINAL.md#10-armazenamento-persistente-de-avatares-e-banners--conclusão-e-compatibilidade-com-o-banco-existente). O tamanho do banco cresce com os arquivos: acompanhe o limite do seu plano de
PostgreSQL; com muitos anexos grandes, prefira `STORAGE=s3`.

## 6. Migrar dados de um Papo antigo (SQLite) para o servidor central

Existe uma ferramenta validada (`papo/scripts/migrate-sqlite.js`). Ela **nunca altera nem apaga** o SQLite de origem, roda numa
única transação (tudo ou nada) e confere cada tabela por contagem + checksum, inclusive hashes de senha.

```bash
# ensaio (não grava nada):
node scripts/migrate-sqlite.js --from /caminho/papo.db --database-url postgres://papo:SENHA@host:5432/papo \
     --uploads /caminho/uploads --dry-run --report ensaio.json
# valendo (o PostgreSQL de destino precisa estar vazio de usuários):
node scripts/migrate-sqlite.js --from /caminho/papo.db --database-url postgres://... --uploads /caminho/uploads --report final.json
```

Mantenha o SQLite antigo guardado até validar tudo no ar. Sessões e senhas migram; todos continuam logados.

## 7. Backups e restauração

- **Docker:** `deploy/backup.sh` (cron diário), `deploy/backup.sh --verify`, `deploy/restore.sh arquivo.dump`.
- **systemd:** `systemctl enable --now papo-backup.timer` (usa `scripts/backup.js` → `pg_dump`).
- **Configure a cópia para FORA do servidor** (`BACKUP_REMOTE_CMD`). Sem isso não é backup: é uma cópia no mesmo disco.
- **Arquivos no S3:** ligue versionamento (e, se possível, replicação) no próprio bucket.
- **Teste a restauração** num servidor de homologação antes de precisar dela (`restore.sh` pede confirmação digitada).
- Dados que você apagar a pedido de uma pessoa (LGPD) continuam nos backups até expirarem (`BACKUP_KEEP_DAYS`); não restaure
  um backup antigo em produção sem reaplicar exclusões pendentes.

## 8. Logs e monitoramento

| O quê | Como |
|---|---|
| Logs do app | `docker compose logs -f app` ou `journalctl -u papo -f` (rotação: 10 MB × 5 no Docker; journald no systemd) |
| Registros de acesso (Marco Civil, 6 meses) | tabela `access_logs` do banco; apagados automaticamente após `ACCESS_LOG_DAYS` |
| Saúde | `GET /api/health` (sem login) → `{ok:true,service:"papo",uptime}`; Docker já tem `HEALTHCHECK` |
| Alerta de queda | monitor externo (UptimeRobot, Better Stack…) em `https://app.SEU-DOMINIO/api/health` + `deploy/healthcheck.sh` no cron com `HEALTHCHECK_PING_URL` (healthchecks.io) |
| Certificado | `healthcheck.sh` avisa se faltarem < 14 dias; Caddy/certbot renovam sozinhos |

**O que NÃO existe ainda:** endpoint de métricas (Prometheus), tracing e painel de métricas de negócio. Para começar,
use o monitor externo + `docker stats`/`htop` + `SELECT count(*) FROM ...` no banco.

## 9. Atualizar e voltar atrás

```bash
cd /opt/papo && git pull
cd deploy && ./backup.sh && docker compose up -d --build     # as migrations rodam sozinhas ao iniciar
```

As migrations são versionadas e com checksum (um arquivo já aplicado que seja alterado faz o app recusar iniciar).
**Reverter** código = voltar a versão anterior e `up -d --build`. Reverter o **banco** = restaurar o backup feito antes da
atualização (`restore.sh`). Não há migrations "down": por isso o backup antes de cada atualização.

## 10. Lista de conferência antes de abrir ao público

- [ ] DNS dos 3 nomes (+ `www`) apontando para o VPS; HTTPS válido nos dois (site e app)
- [ ] `.env` / `papo.env` com `chmod 600/640` e **fora** do Git
- [ ] `https://app.SEU-DOMINIO/api/health` responde; cadastro e login funcionam; cookie `__Host-…` com `Secure`
- [ ] Upload de imagem funciona e o objeto aparece no bucket (privado!) — acessar a URL do bucket direto **deve ser negado**
- [ ] E-mail: pedir recuperação de senha chega ao destino (e não cai em spam: SPF, DKIM e DMARC do domínio)
- [ ] Chamada entre **duas redes diferentes** (ex.: Wi-Fi e 4G) funciona (valida o TURN)
- [ ] Backup feito, **copiado para fora** e **restaurado em teste**
- [ ] Termos/Privacidade preenchidos e revisados por advogado; e-mail de denúncias funcionando
- [ ] Monitor externo configurado e alerta testado
- [ ] Instalador publicado; `latest.json` correto; SHA-256 conferido

## 11. O que foi e não foi testado

**Testado de verdade (nesta máquina):** servidor contra PostgreSQL nativo; migrations; migração SQLite; recuperação de senha com
captura de e-mail; armazenamento S3 contra um emulador S3 usando o SDK oficial; modo `NODE_ENV=production` (recusa configuração
insegura, cookies `__Host-`/Secure, HSTS) com a instalação só de dependências de produção; cliente web em Chrome; cliente desktop
em Electron; instalador NSIS (instalar, abrir, desinstalar em silêncio); chamada com áudio e vídeo entre dois navegadores;
carga local ([TESTES.md](TESTES.md)).

**Não executado (depende de ambiente que não existe aqui):** `docker compose` / imagem Docker, nginx, Caddy, certbot, coturn,
systemd, `instalar-ubuntu.sh`, `pg_dump`/`pg_restore` (o `backup.js` foi testado só no modo PGlite), SMTP real, S3 real, DNS e
HTTPS reais, chamadas atravessando NAT. Eles passaram apenas por revisão e checagem de sintaxe (YAML/shell). **Espere pequenos
ajustes no primeiro deploy** e rode a lista de conferência acima.
