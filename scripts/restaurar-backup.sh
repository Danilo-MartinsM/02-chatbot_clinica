#!/usr/bin/env bash
# ============================================================
# restaurar-backup.sh — VOLTA uma cópia feita pelo backup-producao.sh (no servidor).
#
#   bash scripts/restaurar-backup.sh backups/banco-2026-12-13_0300.sql.gz.gpg backups/anexos-2026-12-13_0300.tar.gz.gpg
#
# Os arquivos .gpg são abertos com a SENHA DE BACKUP (arquivo BACKUP_SENHA_ARQUIVO, padrão
# /root/.backup-senha). Num servidor novo, crie esse arquivo com a senha guardada fora dele:
#   ( umask 077 && echo 'A-SENHA-GUARDADA' > /root/.backup-senha )
# Cópias antigas sem criptografia (.sql.gz / .tar.gz) também são aceitas.
#
# CUIDADO: SUBSTITUI o banco e os anexos atuais pelos da cópia. O que entrou
# depois da cópia se perde. Por isso o script pergunta antes de começar.
# ============================================================
set -euo pipefail

BANCO="${1:?Informe o arquivo do banco (banco-....sql.gz)}"
ANEXOS="${2:-}" # opcional: sem ele, só o banco volta
COMPOSE="${COMPOSE:-docker compose -f docker-compose.producao.yml}"
cd "$(dirname "$0")/.."
SENHA_ARQUIVO="$(grep -E '^BACKUP_SENHA_ARQUIVO=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' || true)"
SENHA_ARQUIVO="${BACKUP_SENHA_ARQUIVO:-${SENHA_ARQUIVO:-/root/.backup-senha}}"

# Escreve o conteúdo do arquivo na saída, abrindo a criptografia se for .gpg
abrir() {
  if [[ "$1" == *.gpg ]]; then
    gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$SENHA_ARQUIVO" --decrypt "$1"
  else
    cat "$1"
  fi
}

# Confere ANTES de parar o sistema: a senha abre os arquivos? (senha errada = nada é mexido)
for arquivo in "$BANCO" ${ANEXOS:+"$ANEXOS"}; do
  [ -f "$arquivo" ] || { echo "Arquivo não encontrado: $arquivo" >&2; exit 1; }
  abrir "$arquivo" | gzip -t || { echo "Não consegui abrir $arquivo (senha de backup errada ou arquivo estragado)." >&2; exit 1; }
done

read -r -p "Isto vai SUBSTITUIR os dados atuais pelos da cópia. Digite SIM para continuar: " RESPOSTA
[ "$RESPOSTA" = "SIM" ] || { echo "Cancelado."; exit 1; }

# Para o app durante a restauração: ninguém grava nada pela metade
$COMPOSE stop app

# O arquivo foi feito com --clean: ele mesmo apaga as tabelas antes de recriar
abrir "$BANCO" | gunzip -c | $COMPOSE exec -T banco psql -q -U clinica -d clinica

if [ -n "$ANEXOS" ]; then
  # "run" cria uma caixa temporária do app com o volume dos anexos, só para desempacotar.
  # 1º esvazia a pasta dos anexos (find -mindepth 1 = tudo DENTRO dela, nunca a própria pasta)
  $COMPOSE run --rm -T --no-deps --entrypoint find app /app/uploads -mindepth 1 -delete
  # 2º desempacota a cópia no lugar
  $COMPOSE run --rm -T --no-deps --entrypoint tar app xzf - -C /app < <(abrir "$ANEXOS")
fi

$COMPOSE start app
echo "Restaurado. Confira o painel no navegador."
