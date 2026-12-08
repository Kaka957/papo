#!/usr/bin/env bash
# Verificação de saúde do Papo (saída 0 = saudável, 1 = problema). Use no cron e/ou num monitor externo.
#   ./healthcheck.sh https://app.seudominio.com.br
# Com HEALTHCHECK_PING_URL (ex.: healthchecks.io), avisa o monitor quando está tudo certo; o monitor alerta se os avisos pararem.
set -uo pipefail
URL="${1:-${PUBLIC_URL:-}}"
[ -n "$URL" ] || { echo "Uso: $0 https://app.seudominio.com.br" >&2; exit 2; }

body="$(curl -fsS -m 10 "$URL/api/health" 2>&1)" || { echo "FALHA: $URL/api/health não respondeu: $body" >&2; exit 1; }
echo "$body" | grep -q '"ok":true' || { echo "FALHA: resposta inesperada: $body" >&2; exit 1; }

# Certificado: avisa se faltarem menos de 14 dias (o Caddy renova sozinho; isto pega falhas de renovação).
host="$(echo "$URL" | sed -E 's#^https?://([^/:]+).*#\1#')"
if echo "$URL" | grep -q '^https://' && command -v openssl > /dev/null; then
  if ! echo | openssl s_client -servername "$host" -connect "$host:443" 2> /dev/null | openssl x509 -noout -checkend $((14*86400)) > /dev/null; then
    echo "AVISO: o certificado de $host vence em menos de 14 dias (ou não pôde ser lido)." >&2
    exit 1
  fi
fi
[ -z "${HEALTHCHECK_PING_URL:-}" ] || curl -fsS -m 10 --retry 3 "$HEALTHCHECK_PING_URL" > /dev/null || true
echo "OK: $URL saudável"
