#!/usr/bin/env bash
# Prepara um Ubuntu 22.04/24.04 (VPS limpo) para rodar o Papo SEM Docker: Node, PostgreSQL, nginx, certbot, coturn e o serviço systemd.
# Rode como root, com o projeto já copiado para /opt/papo (git clone ou scp):
#   sudo bash /opt/papo/deploy/instalar-ubuntu.sh
# O script NÃO liga o firewall, NÃO emite certificado e NÃO inicia o Papo: ele para antes e mostra o que falta
# (você precisa editar /etc/papo/papo.env e apontar o DNS). É seguro rodar de novo.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Rode com sudo." >&2; exit 1; }
APP_DIR=/opt/papo
[ -f "$APP_DIR/papo/package.json" ] || { echo "Projeto não encontrado em $APP_DIR (esperava $APP_DIR/papo/package.json)." >&2; exit 1; }
. /etc/os-release
case "$VERSION_ID" in 22.04|24.04) ;; *) echo "AVISO: testado/pensado para Ubuntu 22.04 e 24.04 (você tem $VERSION_ID)." >&2 ;; esac

echo "==> Pacotes"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg nginx certbot python3-certbot-nginx postgresql postgresql-client coturn openssl

echo "==> Node.js 22 LTS (repositório oficial NodeSource)"
if ! command -v node > /dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> Usuário e pastas"
id papo > /dev/null 2>&1 || useradd --system --home /var/lib/papo --shell /usr/sbin/nologin papo
install -d -o papo -g papo -m 750 /var/lib/papo /var/lib/papo/downloads /var/backups/papo
install -d -o root -g papo -m 750 /etc/papo
chmod 755 /var/lib/papo/downloads   # o nginx precisa ler os instaladores

echo "==> PostgreSQL (banco 'papo' em UTF-8)"
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='papo'" | grep -q 1; then
  DBPASS="$(openssl rand -hex 24)"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE papo LOGIN PASSWORD '$DBPASS'"
  sudo -u postgres createdb -O papo -E UTF8 -T template0 --locale=C.UTF-8 papo
  echo "$DBPASS" > /root/.papo-db-password && chmod 600 /root/.papo-db-password
  echo "   banco criado. Senha guardada em /root/.papo-db-password (também vai para /etc/papo/papo.env)."
else
  DBPASS="$(cat /root/.papo-db-password 2> /dev/null || true)"
  echo "   role 'papo' já existe; mantendo."
fi
# PostgreSQL só aceita conexões locais por padrão no Ubuntu (listen_addresses = localhost): confirme com: ss -ltnp | grep 5432

echo "==> Configuração (/etc/papo/papo.env)"
if [ ! -f /etc/papo/papo.env ]; then
  install -o root -g papo -m 640 "$APP_DIR/deploy/papo.env.example" /etc/papo/papo.env
  [ -z "${DBPASS:-}" ] || sed -i "s#postgres://papo:TROQUE@#postgres://papo:${DBPASS}@#" /etc/papo/papo.env
  echo "   criado a partir do exemplo. EDITE antes de iniciar: sudo nano /etc/papo/papo.env"
else
  echo "   já existe; não foi alterado."
fi

echo "==> Dependências do aplicativo"
chown -R papo:papo "$APP_DIR/papo" 2> /dev/null || true
( cd "$APP_DIR/papo" && sudo -u papo npm ci --omit=dev --no-audit --no-fund )

echo "==> Serviços systemd"
install -m 644 "$APP_DIR/deploy/systemd/papo.service" /etc/systemd/system/papo.service
install -m 644 "$APP_DIR/deploy/systemd/papo-backup.service" /etc/systemd/system/papo-backup.service
install -m 644 "$APP_DIR/deploy/systemd/papo-backup.timer" /etc/systemd/system/papo-backup.timer
systemctl daemon-reload

cat <<'FIM'

========================================================================
Pronto o que dá para automatizar. Falta (nesta ordem):
 1. DNS: aponte papo.SEUDOMINIO, www.papo.SEUDOMINIO, app.papo.SEUDOMINIO e turn.papo.SEUDOMINIO para o IP deste servidor.
 2. Edite /etc/papo/papo.env (PUBLIC_URL, S3_*, SMTP_*, TURN_*).
 3. nginx + HTTPS:
      sudo cp /opt/papo/deploy/nginx/papo.conf /etc/nginx/sites-available/papo.conf   # troque os domínios dentro dele
      sudo ln -s /etc/nginx/sites-available/papo.conf /etc/nginx/sites-enabled/papo.conf
      sudo certbot --nginx -d SEU-SITE -d www.SEU-SITE -d app.SEU-SITE
      sudo nginx -t && sudo systemctl reload nginx
 4. Iniciar o Papo:   sudo systemctl enable --now papo && sudo journalctl -u papo -f
 5. coturn (chamadas): copie /opt/papo/deploy/coturn/turnserver.conf para /etc/turnserver.conf, edite, habilite
    TURNSERVER_ENABLED=1 em /etc/default/coturn e:  sudo systemctl enable --now coturn
 6. Firewall (confirme que o SSH está liberado ANTES de ativar):
      sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 3478 && sudo ufw allow 49160:49200/udp && sudo ufw enable
 7. Backups: sudo systemctl enable --now papo-backup.timer   (e configure a cópia para FORA do servidor)
 8. Confira:  curl -s https://app.SEU-SITE/api/health
========================================================================
FIM
