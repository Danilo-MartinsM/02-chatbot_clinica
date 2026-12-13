#!/usr/bin/env bash
# ============================================================
# backup-producao.sh — cópia de segurança do sistema NO SERVIDOR (Linux).
#
# Guarda as duas coisas que não podem ser perdidas:
#   1. o BANCO (conversas, contas, setores...)  → banco-AAAA-MM-DD_HHMM.sql.gz
#   2. os ANEXOS (fotos, áudios, documentos)    → anexos-AAAA-MM-DD_HHMM.tar.gz
# e apaga as cópias com mais de DIAS_BACKUP dias (padrão: 14).
#
# Rodar à mão (na pasta do projeto, no servidor):
#   bash scripts/backup-producao.sh
# Rodar sozinho todo dia às 3h da manhã (crontab -e, e cole a linha):
#   0 3 * * * cd /root/02-chatbot_clinica && bash scripts/backup-producao.sh >> backups/backup.log 2>&1
#
# ATENÇÃO: os arquivos têm DADOS DE SAÚDE. Copie-os para FORA do servidor
# (ex.: seu computador, com scp) e guarde em lugar protegido. Backup que fica
# só no mesmo servidor some junto se o servidor quebrar.
# Para voltar uma cópia, veja docs/DEPLOY.md, parte "Restaurar um backup".
# ============================================================

# Para na hora se algum comando falhar (melhor do que um backup "pela metade" sem aviso)
set -euo pipefail

PASTA="${PASTA_BACKUP:-backups}"   # onde guardar (dentro da pasta do projeto)
DIAS="${DIAS_BACKUP:-14}"          # quantos dias de cópias manter
AGORA="$(date +%F_%H%M)"           # ex.: 2026-12-13_0300
COMPOSE="docker compose -f docker-compose.producao.yml"

mkdir -p "$PASTA"
chmod 700 "$PASTA" # só o dono do servidor (root) consegue abrir a pasta

echo "[$(date '+%F %T')] Começando o backup..."

# 1. Banco: pg_dump "fotografa" o banco inteiro em comandos SQL; gzip comprime.
#    -T = sem terminal interativo (necessário quando roda pelo cron)
$COMPOSE exec -T banco pg_dump -U clinica --clean --if-exists clinica | gzip > "$PASTA/banco-$AGORA.sql.gz"

# 2. Anexos: empacota a pasta /app/uploads de dentro da caixa "app"
$COMPOSE exec -T app tar czf - -C /app uploads > "$PASTA/anexos-$AGORA.tar.gz"

chmod 600 "$PASTA"/*-"$AGORA".* # arquivos legíveis só pelo dono

# 3. Apaga as cópias antigas (mais de $DIAS dias), para o disco não encher
find "$PASTA" -name 'banco-*.sql.gz' -mtime +"$DIAS" -delete
find "$PASTA" -name 'anexos-*.tar.gz' -mtime +"$DIAS" -delete

echo "[$(date '+%F %T')] Backup pronto:"
ls -lh "$PASTA"/*-"$AGORA".*
