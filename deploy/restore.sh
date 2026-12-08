#!/usr/bin/env bash
# Restaura um backup do banco (Docker Compose). DESTRUTIVO: substitui TODO o conteúdo atual do banco.
#   ./restore.sh backups/papo-db-20261208-033000.dump
# Antes de restaurar em produção: faça um backup novo do estado atual (./backup.sh) e confira o arquivo (./backup.sh --verify).
# Teste a restauração num servidor de homologação de tempos em tempos: backup que nunca foi restaurado não é garantia.
set -euo pipefail
cd "$(dirname "$0")"

FILE="${1:-}"
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "Uso: ./restore.sh <arquivo.dump>" >&2; exit 1; }
[ -f .env ] || { echo "Erro: crie o arquivo .env." >&2; exit 1; }
set -a; . ./.env; set +a
DC="docker compose"

if [ -f "$FILE.sha256" ]; then
  ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ) || { echo "SHA-256 não confere: backup corrompido." >&2; exit 1; }
else
  echo "AVISO: sem arquivo .sha256; não foi possível conferir a integridade." >&2
fi
$DC exec -T db pg_restore --list < "$FILE" > /dev/null || { echo "O arquivo não é um dump válido." >&2; exit 1; }

echo "ISTO VAI APAGAR o banco atual '${POSTGRES_DB:-papo}' e colocar o conteúdo de $FILE no lugar."
read -r -p "Digite RESTAURAR para continuar: " ans
[ "$ans" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }

$DC stop app                       # ninguém escreve no banco durante a restauração
$DC exec -T db pg_restore -U "${POSTGRES_USER:-papo}" -d "${POSTGRES_DB:-papo}" \
  --clean --if-exists --no-owner --no-privileges --exit-on-error < "$FILE"
$DC start app                      # as migrations conferem/aplicam o que faltar ao iniciar
echo "Restauração concluída. Confira: ./healthcheck.sh"
