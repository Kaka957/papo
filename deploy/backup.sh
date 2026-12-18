#!/usr/bin/env bash
# Backup do Papo (Docker Compose): banco PostgreSQL (inclui os arquivos com STORAGE=db) + (se STORAGE=local) arquivos enviados.
#   ./backup.sh            faz o backup
#   ./backup.sh --verify   confere o último backup (SHA-256 + leitura do dump; não restaura nada)
# Agende no cron (ex.: todo dia às 03:30):
#   30 3 * * * cd /opt/papo/deploy && ./backup.sh >> /var/log/papo-backup.log 2>&1
# Sem cópia FORA do servidor (BACKUP_REMOTE_CMD) isto NÃO é um backup completo: se o VPS for perdido, tudo se perde.
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "Erro: crie o arquivo .env (veja .env.example)." >&2; exit 1; }
set -a; . ./.env; set +a
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
DC="docker compose"

sum_file() { ( cd "$(dirname "$1")" && sha256sum "$(basename "$1")" > "$(basename "$1").sha256" ); }

if [ "${1:-}" = "--verify" ]; then
  f="$(ls -1 "$BACKUP_DIR"/papo-db-*.dump 2>/dev/null | sort | tail -n1 || true)"
  [ -n "$f" ] || { echo "Nenhum backup em $BACKUP_DIR" >&2; exit 1; }
  ( cd "$BACKUP_DIR" && sha256sum -c "$(basename "$f").sha256" )
  # pg_restore --list lê o índice do dump (falha se o arquivo estiver truncado/corrompido)
  $DC exec -T db pg_restore --list < "$f" > /dev/null
  echo "OK: $(basename "$f") íntegro."
  exit 0
fi

DB_FILE="$BACKUP_DIR/papo-db-$STAMP.dump"
# --format=custom: compacto e restaurável por partes com pg_restore.
$DC exec -T db pg_dump -U "${POSTGRES_USER:-papo}" -d "${POSTGRES_DB:-papo}" --format=custom --no-owner --no-privileges > "$DB_FILE.partial"
mv "$DB_FILE.partial" "$DB_FILE"
sum_file "$DB_FILE"
FILES=("$DB_FILE" "$DB_FILE.sha256")

# Sem STORAGE definido o Papo usa "db": os arquivos ficam dentro do PostgreSQL e já entraram no dump acima.
if [ "${STORAGE:-db}" = "local" ]; then
  UP_FILE="$BACKUP_DIR/papo-uploads-$STAMP.tar.gz"
  # Lê o volume papo_data por um contêiner descartável.
  docker run --rm -v papo_papo_data:/data:ro alpine tar -czf - -C /data . > "$UP_FILE.partial"
  mv "$UP_FILE.partial" "$UP_FILE"
  sum_file "$UP_FILE"
  FILES+=("$UP_FILE" "$UP_FILE.sha256")
elif [ "${STORAGE:-db}" = "s3" ]; then
  echo "(arquivos enviados estão no S3: use versionamento/replicação do bucket)"
else
  echo "(arquivos enviados estão dentro do banco: já fazem parte do dump acima)"
fi

# Cópia para fora do servidor
if [ -n "${BACKUP_REMOTE_CMD:-}" ]; then
  for f in "${FILES[@]}"; do
    cmd="${BACKUP_REMOTE_CMD//\{file\}/$f}"
    bash -c "$cmd"
  done
  echo "Copiado para fora do servidor."
else
  echo "AVISO: BACKUP_REMOTE_CMD vazio: os backups só existem NESTE servidor." >&2
fi

# Retenção local
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'papo-db-*' -o -name 'papo-uploads-*' \) -mtime +"$KEEP_DAYS" -print -delete

[ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 10 --retry 3 "$BACKUP_PING_URL" > /dev/null || true
echo "Backup concluído: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"
