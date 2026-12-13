#!/usr/bin/env bash
# ============================================================
# agendar-backup.sh — deixa o backup AUTOMÁTICO no servidor (rodar uma vez só, como root).
#
#   bash scripts/agendar-backup.sh
#
# O que ele faz:
#   1. confere se os programas necessários estão instalados (gpg, rclone, curl);
#   2. cria a SENHA DE BACKUP (se ainda não existe) e mostra na tela UMA vez:
#      guarde-a FORA do servidor (gerenciador de senhas). Sem ela, nenhum backup abre;
#   3. agenda o backup para todo dia às 3h (cron), sem duplicar se rodar de novo;
#   4. faz um primeiro backup na hora, para você ver que funciona.
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."
PROJETO="$(pwd)"

SENHA_ARQUIVO="$(grep -E '^BACKUP_SENHA_ARQUIVO=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' || true)"
SENHA_ARQUIVO="${SENHA_ARQUIVO:-/root/.backup-senha}"
DESTINO="$(grep -E '^BACKUP_DESTINO=' .env 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' || true)"

# 1. Programas
command -v gpg > /dev/null && command -v curl > /dev/null && { [ -z "$DESTINO" ] || command -v rclone > /dev/null; } || apt-get update -qq
for programa in gpg curl; do
  command -v "$programa" > /dev/null || { echo "Instalando $programa..."; apt-get install -y "$programa"; }
done
if [ -n "$DESTINO" ] && ! command -v rclone > /dev/null; then
  echo "Instalando o rclone (para copiar os backups para fora do servidor)..."
  apt-get install -y rclone
fi

# 2. Senha de backup: 32 bytes aleatórios (impossível de adivinhar)
if [ ! -s "$SENHA_ARQUIVO" ]; then
  ( umask 077 && openssl rand -base64 32 > "$SENHA_ARQUIVO" )
  echo
  echo "=================================================================="
  echo " SENHA DE BACKUP criada em $SENHA_ARQUIVO:"
  echo
  echo "   $(cat "$SENHA_ARQUIVO")"
  echo
  echo " COPIE AGORA para um lugar seguro FORA do servidor (gerenciador de"
  echo " senhas da clínica). Se o servidor sumir e você não tiver a senha,"
  echo " os backups NÃO abrem — nem por você, nem por ninguém."
  echo "=================================================================="
  echo
fi
chmod 600 "$SENHA_ARQUIVO"

# 3. Agenda: todo dia às 3h. Tira a linha antiga (se existir) e põe a nova: rodar 2x não duplica.
LINHA="0 3 * * * cd $PROJETO && bash scripts/backup-producao.sh >> backups/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'scripts/backup-producao.sh' || true; echo "$LINHA" ) | crontab -
echo "Agendado (crontab): $LINHA"

[ -z "$DESTINO" ] && echo "AVISO: BACKUP_DESTINO está vazio no .env: as cópias vão ficar só neste servidor. Veja docs/DEPLOY.md, Passo 12."

# 4. Primeiro backup agora
mkdir -p backups
bash scripts/backup-producao.sh
