#!/usr/bin/env bash
# ============================================================
# backup-producao.sh — cópia de segurança do sistema NO SERVIDOR (Linux).
#
# Guarda as duas coisas que não podem ser perdidas:
#   1. o BANCO (conversas, contas, setores...)  → banco-AAAA-MM-DD_HHMM.sql.gz.gpg
#   2. os ANEXOS (fotos, áudios, documentos)    → anexos-AAAA-MM-DD_HHMM.tar.gz.gpg
#
# Como cada cópia é feita (tudo "num cano só", nada fica aberto no disco):
#   banco/anexos → comprime (gzip) → CRIPTOGRAFA (gpg, AES-256, com a senha de backup) → arquivo
# Depois:
#   - envia uma cópia para FORA do servidor (rclone), se BACKUP_DESTINO estiver preenchido;
#   - apaga as cópias antigas (aqui e lá fora);
#   - avisa um "vigia" na internet (BACKUP_AVISO_URL, opcional) que o backup deu certo.
#
# Configuração: no .env do servidor (veja .env.producao.example e docs/DEPLOY.md, Passo 12):
#   BACKUP_SENHA_ARQUIVO  arquivo com a senha da criptografia   (padrão: /root/.backup-senha)
#   BACKUP_DESTINO        destino do rclone, ex.: "nuvem:clinica-backups" (vazio = só no servidor)
#   DIAS_BACKUP           dias de cópias no servidor            (padrão: 14)
#   DIAS_BACKUP_REMOTO    dias de cópias fora do servidor       (padrão: 90)
#   BACKUP_AVISO_URL      endereço para "avisar que deu certo" (ex.: healthchecks.io; opcional)
#
# Rodar à mão (na pasta do projeto, no servidor):   bash scripts/backup-producao.sh
# Rodar sozinho todo dia às 3h:                      bash scripts/agendar-backup.sh
# Voltar uma cópia:                                  bash scripts/restaurar-backup.sh ...
# ============================================================

# Para na hora se algum comando falhar (melhor do que um backup "pela metade" sem aviso).
# pipefail: num "cano" (a | b | c), a falha de QUALQUER parte conta como falha.
set -euo pipefail

# Sempre a partir da pasta do projeto (o cron chama de outro lugar)
cd "$(dirname "$0")/.."

# Lê UMA configuração do .env sem "executar" o arquivo (ele pode ter caracteres que o bash
# entenderia como comandos). Tira as aspas de volta. Se a variável já existe no ambiente, vale ela.
ler_env() {
  local nome="$1" padrao="${2:-}" valor
  valor="${!nome:-}"
  if [ -z "$valor" ] && [ -f .env ]; then
    valor="$(grep -E "^${nome}=" .env | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
  fi
  echo "${valor:-$padrao}"
}

PASTA="$(ler_env PASTA_BACKUP backups)"
DIAS="$(ler_env DIAS_BACKUP 14)"
DIAS_REMOTO="$(ler_env DIAS_BACKUP_REMOTO 90)"
SENHA_ARQUIVO="$(ler_env BACKUP_SENHA_ARQUIVO /root/.backup-senha)"
DESTINO="$(ler_env BACKUP_DESTINO)"
AVISO_URL="$(ler_env BACKUP_AVISO_URL)"
AGORA="$(date +%F_%H%M)"           # ex.: 2026-12-13_0300
COMPOSE="${COMPOSE:-docker compose -f docker-compose.producao.yml}"

echo "[$(date '+%F %T')] Começando o backup..."

# Sem a senha, NÃO fazemos backup aberto: dados de saúde nunca ficam legíveis num arquivo
if [ ! -s "$SENHA_ARQUIVO" ]; then
  echo "ERRO: não achei a senha de backup em $SENHA_ARQUIVO. Veja docs/DEPLOY.md, Passo 12." >&2
  exit 1
fi

# Criptografa o que chega pelo "cano" com a senha do arquivo (AES-256).
# --batch + --pinentry-mode loopback = sem perguntar nada (necessário no cron).
criptografar() {
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$SENHA_ARQUIVO" \
    --symmetric --cipher-algo AES256 --output "$1"
}

mkdir -p "$PASTA"
chmod 700 "$PASTA" # só o dono do servidor (root) consegue abrir a pasta
umask 077          # e os arquivos novos já nascem legíveis só por ele

# 1. Banco: pg_dump "fotografa" o banco inteiro em comandos SQL; gzip comprime; gpg tranca.
#    -T = sem terminal interativo (necessário quando roda pelo cron)
$COMPOSE exec -T banco pg_dump -U clinica --clean --if-exists clinica | gzip | criptografar "$PASTA/banco-$AGORA.sql.gz.gpg"

# 2. Anexos: empacota a pasta /app/uploads de dentro da caixa "app"
$COMPOSE exec -T app tar czf - -C /app uploads | criptografar "$PASTA/anexos-$AGORA.tar.gz.gpg"

echo "[$(date '+%F %T')] Cópias criptografadas criadas:"
ls -lh "$PASTA"/*-"$AGORA".*

# 3. Apaga as cópias antigas DO SERVIDOR (mais de $DIAS dias), para o disco não encher.
#    (Também as antigas sem criptografia, de antes desta versão do script.)
find "$PASTA" \( -name 'banco-*.sql.gz*' -o -name 'anexos-*.tar.gz*' \) -mtime +"$DIAS" -delete

# 4. Cópia FORA do servidor: se o servidor quebrar ou sumir, os backups não somem junto.
#    rclone = programa que copia arquivos para quase qualquer nuvem (Backblaze, S3, Google Drive...).
#    Os arquivos já vão criptografados: a empresa da nuvem não consegue ler nada.
if [ -n "$DESTINO" ]; then
  rclone copy "$PASTA" "$DESTINO" --include "*-$AGORA.*"
  # Lá fora guardamos por mais tempo (padrão: 90 dias) e apagamos o que passou disso
  rclone delete "$DESTINO" --min-age "${DIAS_REMOTO}d" --include "*.gpg"
  echo "[$(date '+%F %T')] Enviado para $DESTINO."
else
  echo "AVISO: BACKUP_DESTINO vazio: as cópias ficaram SÓ neste servidor." >&2
fi

# 5. "Deu certo!" para o vigia (opcional). Se ele parar de receber este aviso, manda um e-mail:
#    é assim que você descobre que o backup parou, sem precisar olhar o servidor.
if [ -n "$AVISO_URL" ]; then
  curl -fsS -m 10 --retry 3 "$AVISO_URL" > /dev/null || echo "AVISO: não consegui avisar $AVISO_URL." >&2
fi

echo "[$(date '+%F %T')] Backup pronto."
