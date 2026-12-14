#!/usr/bin/env bash
# ============================================================
# configurar-nuvem.sh — liga a cópia do backup para FORA do servidor (Backblaze B2).
# Rodar UMA vez no servidor, na pasta do projeto:
#
#   sudo bash scripts/configurar-nuvem.sh
#
# Antes, no site da Backblaze, você criou (veja docs/DEPLOY.md, Passo 12.1):
#   - um "bucket" PRIVADO (a "pasta" na nuvem), ex.: lifesaude-backups-7k2p
#   - uma "Application Key" que só mexe nesse bucket (keyID + applicationKey)
#
# O que este script faz:
#   1. instala o rclone (o programa que copia arquivos para a nuvem), se faltar;
#   2. pergunta o keyID, a applicationKey (sem mostrar na tela) e o nome do bucket;
#   3. grava o "remoto" chamado nuvem na configuração do rclone do root (só o root lê);
#   4. testa: manda um arquivinho, lista e apaga. Se falhar, avisa e NÃO mexe no .env;
#   5. preenche BACKUP_DESTINO no .env e faz um backup na hora para conferir.
#
# Rodar de novo troca a chave (útil se ela vazar ou for apagada no site).
# ============================================================
set -euo pipefail
cd "$(dirname "$0")/.."

# O backup roda como root (cron do root), então a configuração do rclone tem que ser do root
if [ "$(id -u)" -ne 0 ]; then
  echo "Rode com sudo:  sudo bash scripts/configurar-nuvem.sh" >&2
  exit 1
fi
if [ ! -f .env ]; then
  echo "ERRO: não achei o .env nesta pasta ($(pwd)). Rode dentro da pasta do projeto." >&2
  exit 1
fi

# 1. rclone
if ! command -v rclone > /dev/null; then
  echo "Instalando o rclone..."
  apt-get update -qq
  apt-get install -y rclone
fi

# 2. Perguntas. read -s = o que você digita/cola NÃO aparece na tela (é uma senha).
echo
echo "Cole os dados da Backblaze (botão direito do mouse cola no terminal)."
read -r -p "keyID: " KEY_ID
read -r -s -p "applicationKey (não aparece enquanto cola, é normal): " APP_KEY
echo
read -r -p "Nome do bucket: " BUCKET
# Tira espaços que vêm grudados quando se copia do site
KEY_ID="$(echo "$KEY_ID" | tr -d '[:space:]')"
APP_KEY="$(echo "$APP_KEY" | tr -d '[:space:]')"
BUCKET="$(echo "$BUCKET" | tr -d '[:space:]')"
if [ -z "$KEY_ID" ] || [ -z "$APP_KEY" ] || [ -z "$BUCKET" ]; then
  echo "ERRO: faltou algum dos três dados. Nada foi alterado." >&2
  exit 1
fi

# 3. Grava o remoto "nuvem". Escrevemos o arquivo direto (em vez de "rclone config create ...")
#    para a chave não aparecer na lista de processos do servidor.
#    hard_delete = true: quando o backup apaga cópias velhas, a Backblaze apaga DE VERDADE
#    (sem isso ela só "esconde" e continua cobrando o espaço).
CONF="$(rclone config file | tail -n 1)"
mkdir -p "$(dirname "$CONF")"
touch "$CONF"
chmod 600 "$CONF" # só o root lê: aqui fica a chave da nuvem
# Tira o bloco [nuvem] antigo (se existir) e põe o novo no fim
TEMP="$(mktemp)"
awk '/^\[/{pular = ($0 == "[nuvem]")} !pular' "$CONF" > "$TEMP"
{
  echo "[nuvem]"
  echo "type = b2"
  echo "account = $KEY_ID"
  echo "key = $APP_KEY"
  echo "hard_delete = true"
  echo
} >> "$TEMP"
cat "$TEMP" > "$CONF"
rm -f "$TEMP"

# 4. Teste de verdade: manda, lista e apaga um arquivo pequeno
DESTINO="nuvem:$BUCKET"
echo "Testando a conexão com $DESTINO..."
TESTE="$(mktemp -d)"
echo "teste $(date)" > "$TESTE/teste-conexao.txt"
if rclone copy "$TESTE/teste-conexao.txt" "$DESTINO" \
  && rclone ls "$DESTINO" --include "teste-conexao.txt" | grep -q teste-conexao \
  && rclone delete "$DESTINO" --include "teste-conexao.txt"; then
  rm -rf "$TESTE"
  echo "OK: a nuvem aceitou, listou e apagou o arquivo de teste."
else
  rm -rf "$TESTE"
  echo >&2
  echo "ERRO: a nuvem não aceitou. Confira:" >&2
  echo "  - o keyID e a applicationKey (copie de novo; a applicationKey só aparece uma vez no site);" >&2
  echo "  - o nome do bucket (igual ao do site, com maiúsculas/minúsculas);" >&2
  echo "  - se a chave tem acesso 'Read and Write' a esse bucket." >&2
  echo "O .env NÃO foi alterado. Rode o script de novo depois de conferir." >&2
  exit 1
fi

# 5. Preenche BACKUP_DESTINO no .env. "cat > .env" mantém o dono e as permissões do arquivo
#    (sed -i criaria um arquivo novo do root, e o usuário ubuntu não conseguiria mais editar).
TEMP="$(mktemp)"
grep -v -E '^BACKUP_DESTINO=' .env > "$TEMP" || true
echo "BACKUP_DESTINO=\"$DESTINO\"" >> "$TEMP"
cat "$TEMP" > .env
rm -f "$TEMP"
echo "Gravado no .env: BACKUP_DESTINO=\"$DESTINO\""

# Se o backup automático ainda não foi ligado, liga agora (ele já faz o primeiro backup).
# Se já estava ligado, só faz um backup agora para conferir o envio.
if crontab -l 2>/dev/null | grep -q 'scripts/backup-producao.sh'; then
  echo "Fazendo um backup agora para conferir o envio..."
  bash scripts/backup-producao.sh
else
  bash scripts/agendar-backup.sh
fi

echo
echo "Na nuvem agora:"
rclone ls "$DESTINO"
echo
echo "Pronto! Todo dia às 3h a cópia criptografada vai também para $DESTINO."
