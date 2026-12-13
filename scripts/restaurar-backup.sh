#!/usr/bin/env bash
# ============================================================
# restaurar-backup.sh — VOLTA uma cópia feita pelo backup-producao.sh (no servidor).
#
#   bash scripts/restaurar-backup.sh backups/banco-2026-12-13_0300.sql.gz backups/anexos-2026-12-13_0300.tar.gz
#
# CUIDADO: SUBSTITUI o banco e os anexos atuais pelos da cópia. O que entrou
# depois da cópia se perde. Por isso o script pergunta antes de começar.
# ============================================================
set -euo pipefail

BANCO="${1:?Informe o arquivo do banco (banco-....sql.gz)}"
ANEXOS="${2:-}" # opcional: sem ele, só o banco volta
COMPOSE="docker compose -f docker-compose.producao.yml"

read -r -p "Isto vai SUBSTITUIR os dados atuais pelos da cópia. Digite SIM para continuar: " RESPOSTA
[ "$RESPOSTA" = "SIM" ] || { echo "Cancelado."; exit 1; }

# Para o app durante a restauração: ninguém grava nada pela metade
$COMPOSE stop app

# O arquivo foi feito com --clean: ele mesmo apaga as tabelas antes de recriar
gunzip -c "$BANCO" | $COMPOSE exec -T banco psql -q -U clinica -d clinica

if [ -n "$ANEXOS" ]; then
  # "run" cria uma caixa temporária do app com o volume dos anexos, só para desempacotar.
  # 1º esvazia a pasta dos anexos (find -mindepth 1 = tudo DENTRO dela, nunca a própria pasta)
  $COMPOSE run --rm -T --no-deps --entrypoint find app /app/uploads -mindepth 1 -delete
  # 2º desempacota a cópia no lugar
  $COMPOSE run --rm -T --no-deps --entrypoint tar app xzf - -C /app < "$ANEXOS"
fi

$COMPOSE start app
echo "Restaurado. Confira o painel no navegador."
