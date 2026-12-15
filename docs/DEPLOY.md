# Colocar o sistema no ar (deploy) — passo a passo

> **Deploy** = colocar o sistema num computador ligado 24 horas na internet (um **servidor**),
> com um endereço próprio (`https://atendimento.suaclinica.com.br`), para as atendentes
> usarem de qualquer lugar e a Meta conseguir mandar as mensagens do WhatsApp.

Este guia foi conferido em 13/12/2026: o sistema completo (Caddy + app + banco) foi montado
com estes mesmos arquivos numa máquina de teste, com login, HTTPS, backup e restauração funcionando.

---

## Antes de começar: o que precisa estar resolvido

Não é código, mas sem isso não adianta ligar o servidor:

| O quê | Por quê | Situação em 13/12 |
|---|---|---|
| Contrato com a clínica | Os dados são de saúde (LGPD); quem é o "dono" dos dados precisa estar no papel | pendente |
| Verificação da empresa na Meta (CNPJ da clínica) | Sem ela a Meta não deixa **enviar** mensagens (erro 130497) | pendente |
| Token **permanente** da Meta | O da página de teste vence em 24 h | pendente |
| Gemini no plano **pago** | No gratuito o Google pode usar as conversas; com pacientes reais, só no pago | pendente |
| Política de privacidade e termos preenchidos | A Meta pede o link para publicar o app (`docs/privacidade.html` e `docs/termos.html`) | pendente |
| Onde hospedar e quem paga | Servidor e domínio têm custo mensal/anual | pendente |

Dá para fazer um **ensaio** antes disso tudo (com dados falsos e o simulador ligado), para
aprender o caminho. Veja o "Modo ensaio" no fim.

---

## Como o sistema fica no servidor

```
Internet ──► Caddy (portas 80 e 443, faz o HTTPS sozinho)
               │
               ▼
             app (o nosso Node, porta 3000, só dentro do servidor)
               │
               ▼
             banco (PostgreSQL, sem acesso pela internet)
```

São três "caixas" do Docker, descritas no arquivo `docker-compose.producao.yml`.
Os dados ficam em **volumes** (pastas que sobrevivem quando o sistema é atualizado):
`dados_banco` (conversas), `dados_anexos` (fotos, áudios, documentos) e `dados_caddy` (certificados).

---

## Passo 1 — Contratar o servidor (VPS)

**VPS** = um computador alugado, que fica ligado num data center.

- Sistema: **Ubuntu 24.04**.
- Tamanho: **2 GB de RAM** (com 1 GB funciona, mas a montagem pode faltar memória; veja "swap" no passo 3).
- 25 GB de disco ou mais (os anexos crescem com o tempo).
- Região: **Brasil (São Paulo)**, por causa da LGPD e da velocidade.
- Na criação, escolha entrar por **chave SSH** (mais seguro que senha), se o provedor oferecer.

Anote o **IP** do servidor (ex.: `203.0.113.10`).

## Passo 2 — Apontar o domínio

No site onde o domínio foi registrado (Registro.br, por exemplo), crie um registro:

| Tipo | Nome | Valor |
|---|---|---|
| A | `atendimento` | o IP do servidor |

Isso cria `atendimento.suaclinica.com.br`. Pode levar de minutos a algumas horas para valer.
Para conferir, no seu computador: `nslookup atendimento.suaclinica.com.br` tem que mostrar o IP.

## Passo 3 — Entrar no servidor e prepará-lo

No terminal do seu computador (PowerShell serve):

```bash
ssh root@203.0.113.10
```

Já dentro do servidor, rode um bloco de cada vez:

```bash
# Atualiza o sistema
apt update && apt upgrade -y
```

```bash
# Firewall: só deixa entrar SSH (22), HTTP (80) e HTTPS (443)
ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw --force enable
```

```bash
# Só se o servidor tiver 1 GB de RAM: cria 2 GB de "memória reserva" no disco (swap)
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## Passo 4 — Instalar o Docker

```bash
curl -fsSL https://get.docker.com | sh
```

Confira: `docker compose version` tem que mostrar uma versão.

## Passo 5 — Baixar o código

```bash
cd /root
git clone https://github.com/Danilo-MartinsM/02-chatbot_clinica.git
cd 02-chatbot_clinica
```

Se o repositório for **privado**, o GitHub pede usuário e senha: no lugar da senha, use um
**token** (GitHub → Settings → Developer settings → Personal access tokens → "Fine-grained",
só leitura, só neste repositório).

> Os comandos daqui em diante são sempre **dentro da pasta `02-chatbot_clinica`** no servidor.

## Passo 6 — Criar o `.env` do servidor

```bash
cp .env.producao.example .env
```

Gere os dois segredos (cada comando mostra um texto aleatório; copie):

```bash
openssl rand -hex 24   # para SENHA_BANCO
openssl rand -hex 32   # para JWT_SEGREDO
```

Abra o arquivo e preencha (no `nano`: setas para andar, **Ctrl+O** e Enter salva, **Ctrl+X** sai):

```bash
nano .env
```

Cada linha do `.env.producao.example` tem um comentário dizendo o que é. O mínimo:
`DOMINIO`, `SENHA_BANCO`, `JWT_SEGREDO`, `GEMINI_API_KEY`, `CLINICA_NOME` e as variáveis da Meta.

Proteja o arquivo (só o dono do servidor lê):

```bash
chmod 600 .env
```

## Passo 7 — Mandar o logo e as informações da clínica

O logo e as informações fixas que a IA usa (endereço, horário, regras de pagamento) não vão para o
GitHub (são da clínica). No **seu computador**, na pasta `Chatbot_clinica`:

```bash
scp public/logo.png root@203.0.113.10:/root/02-chatbot_clinica/public/logo.png
scp config/informacoes-clinica.txt root@203.0.113.10:/root/02-chatbot_clinica/config/informacoes-clinica.txt
```

Sem o arquivo de informações, a IA não responde endereço nem horário sozinha (passa para a atendente).
Depois de mudar esse arquivo no servidor, rode o `up -d --build` do passo 8 de novo.

## Passo 8 — Ligar

```bash
docker compose -f docker-compose.producao.yml up -d --build
```

A primeira vez demora alguns minutos (ele monta a imagem e baixa o Postgres e o Caddy).
Depois, confira:

```bash
docker compose -f docker-compose.producao.yml ps
```

As três caixas têm que estar `Up` (o `app` fica `healthy` em até 1 minuto). Veja o que o app disse:

```bash
docker compose -f docker-compose.producao.yml logs app --tail 30
```

O certo é aparecer `All migrations have been successfully applied.` e `Painel: http://localhost:3000`.
Se aparecer `✖ Configuração: ...`, corrija o `.env` e rode o `up -d` de novo.

No navegador: `https://SEU-DOMINIO/saude` tem que mostrar `{"ok":true}` com o cadeado do HTTPS.

## Passo 9 — Criar o primeiro administrador

```bash
docker compose -f docker-compose.producao.yml exec app npm run criar-admin -- seu.usuario "Seu Nome"
```

Ele mostra uma **senha provisória** uma única vez. Entre em `https://SEU-DOMINIO`, crie a sua senha
e pronto. (O `npm run db:seed` e o `npm run demo` **não** são usados em produção.)

## Passo 10 — Configurar pelo painel

No **menu lateral** (a faixa verde à esquerda; o ☰ mostra os nomes):
1. **Setores**: confira o 1º setor e crie os outros (nome, número com DDI e DDD, ID do número na Meta).
2. **Equipe**: crie uma conta para cada pessoa, no setor dela (cada uma recebe senha provisória).
3. **Respostas rápidas**, **Horário** e **Etiquetas** de cada setor.
4. **Avaliação** (Setores → coluna Avaliação): ligue se a clínica quiser a nota de 1 a 5.

## Passo 11 — Ligar o WhatsApp da Meta

No painel da Meta (developers.facebook.com → seu app → WhatsApp → Configuração):
- **URL de retorno (webhook)**: `https://SEU-DOMINIO/webhook/whatsapp`
- **Token de verificação**: o mesmo `WHATSAPP_VERIFY_TOKEN` do `.env`
- Assine o campo **messages**.

Depois, confira tudo de uma vez pelo servidor:

```bash
docker compose -f docker-compose.producao.yml exec app node scripts/meta-verificar.js
```

Teste mandando um "oi" de um celular para o número da clínica: a conversa aparece no painel.

## Passo 12 — Backup automático (não pule!)

**Backup** = cópia de segurança. Sem ele, um disco com defeito apaga todas as conversas.
Todo dia às 3h o servidor faz sozinho uma cópia do banco e dos anexos, **criptografada** (trancada
com uma senha: quem pegar o arquivo não consegue ler) e manda uma cópia **para fora do servidor**.

### 12.1 — Onde guardar a cópia de fora (uma vez só)

Se o servidor quebrar ou a conta dele for apagada, os backups que estão **dentro** dele somem junto.
Por isso uma cópia vai para outra empresa. Sugestão: **Backblaze B2**, onde os **primeiros 10 GB são
grátis** (depois, cerca de US$ 7 por TB por mês). O programa **rclone** faz o envio; ele também fala
com Amazon S3, Cloudflare R2, Google Drive e outros, se um dia quiser trocar.

**No site da Backblaze** (no seu computador, uma vez só):

1. Crie a conta em <https://www.backblaze.com/sign-up/cloud-storage> (o ideal é uma conta da clínica).
2. Menu **B2 Cloud Storage → Buckets → Create a Bucket**. *Bucket* é a "pasta" na nuvem.
   - **Bucket Unique Name**: um nome que ninguém no mundo usou, ex.: `lifesaude-backups-7k2p`
     (junte umas letras e números no fim).
   - **Files in Bucket are**: **Private** (nunca Public).
   - O resto pode ficar como está. Clique em **Create a Bucket**.
3. Menu **Application Keys → Add a New Application Key**. É a "senha" que o servidor usa para mandar
   os arquivos.
   - **Name of Key**: `servidor-backup`
   - **Allow access to Bucket(s)**: escolha **só** o bucket que você criou (se a chave vazar, só
     esse bucket fica exposto).
   - **Type of Access**: **Read and Write**. Clique em **Create New Key**.
4. Aparecem o **keyID** e a **applicationKey**. A applicationKey **só aparece essa vez**: deixe a
   página aberta até o passo seguinte (e guarde-a no gerenciador de senhas).

**No servidor** (na pasta do projeto):

```bash
sudo bash scripts/configurar-nuvem.sh
```

Ele instala o rclone, pede o **keyID**, a **applicationKey** (não aparece enquanto você cola, é
normal) e o **nome do bucket**, testa mandando um arquivinho, preenche `BACKUP_DESTINO` no `.env`
sozinho e faz um backup na hora. No fim, lista o que já está na nuvem (arquivos terminados em `.gpg`).
Se a chave estiver errada, ele avisa e não muda nada.

> Os arquivos chegam lá **já criptografados**: a Backblaze não consegue ler os dados de saúde.

> **Para continuar no grátis (10 GB):** a nuvem guarda 90 dias de cópias. Se o painel da Backblaze
> mostrar perto de 10 GB, diminua `DIAS_BACKUP_REMOTO` no `.env` (ex.: `"30"`).

### 12.2 — Ligar o backup automático

```bash
bash scripts/agendar-backup.sh
```

> Já rodou o `configurar-nuvem.sh` do 12.1? Ele já ligou o backup automático: pule para o aviso da senha abaixo.

Ele instala o que falta, **cria a senha de backup e mostra na tela uma vez só**, agenda o backup
para todo dia às 3h e já faz o primeiro.

> **Entrou com um usuário que não é o root** (ex.: `ubuntu`, como na Oracle Cloud)? Rode com `sudo`:
> `sudo bash scripts/agendar-backup.sh` (e `sudo bash scripts/backup-producao.sh` para um backup à mão).
> O backup precisa ser do root: a senha fica em `/root/.backup-senha` e o agendamento vai para o
> crontab do root. Para conferir o agendamento: `sudo crontab -l`.

> **Copie a senha de backup para o gerenciador de senhas da clínica, FORA do servidor.**
> Se o servidor sumir e ninguém tiver a senha, os backups **não abrem** — nem para você.

Confira: `ls -lh backups/` (arquivos terminados em `.gpg`) e `sudo rclone ls nuvem:NOME-DO-BUCKET`.
O histórico fica em `backups/backup.log`. Ficam 14 dias de cópias no servidor e 90 na nuvem
(`DIAS_BACKUP` e `DIAS_BACKUP_REMOTO` no `.env`).

### 12.3 — Ser avisado se o backup parar (opcional, recomendado)

Crie uma conta grátis em **healthchecks.io**, crie um "check" diário e cole o endereço dele no `.env`:

```
BACKUP_AVISO_URL="https://hc-ping.com/seu-codigo"
```

Todo backup que der certo "avisa" esse endereço. Se um dia o aviso não chegar, ele manda um e-mail.

### 12.4 — Teste de verdade (uma vez por mês)

Um backup só vale se **abre**. Baixe a cópia mais recente da nuvem e confira que a senha abre:

```bash
rclone copy nuvem:NOME-DO-BUCKET /tmp/teste --max-age 2d
gpg --batch --pinentry-mode loopback --passphrase-file /root/.backup-senha -d "$(ls -t /tmp/teste/banco-*.gpg | head -1)" | gunzip | head
rm -rf /tmp/teste
```

Deve aparecer o começo do banco (linhas de SQL).

## Passo 13 — Ser avisado se o site cair

Um serviço de fora "visita" o sistema a cada 5 minutos. Se não responder, manda e-mail (e
notificação no celular, se instalar o app). Usaremos o **UptimeRobot**, grátis com até 50 monitores
(e os termos dele permitem uso comercial).

O sistema já tem o endereço feito para isso: **`https://SEU-DOMINIO/saude`**. Ele responde
`{"ok":true}` só quando o app **e** o banco estão funcionando. Abra no navegador para ver.

1. Crie a conta em <https://uptimerobot.com> (botão **Register for FREE**) e confirme o e-mail.
2. Clique em **+ New monitor** (ou **Add New Monitor**).
3. Preencha:
   - **Monitor type**: **Keyword** (procura uma palavra na resposta; mais seguro que só "abriu").
   - **URL**: `https://SEU-DOMINIO/saude`
   - **Keyword**: `"ok":true` e marque **alertar quando a palavra NÃO existir**
     ("Keyword not exists" / "Alert when keyword does not exist").
   - **Monitoring interval**: 5 minutos (o menor do plano grátis).
   - **How will we notify you?**: marque o seu e-mail.
4. **Create monitor**. Em 1 ou 2 minutos ele fica verde (**Up**).

**Teste o aviso** (de preferência fora do horário de atendimento): no servidor, desligue o app por
uns 10 minutos e ligue de novo. Devem chegar dois e-mails: "Down" e depois "Up".

```bash
sudo docker compose -f docker-compose.producao.yml stop app
# ... espere o e-mail "Down" ...
sudo docker compose -f docker-compose.producao.yml start app
```

> **Dica:** instale o app **UptimeRobot** no celular e entre com a mesma conta: o aviso chega como
> notificação, mais rápido do que olhar o e-mail.

> **Backup parado é outro aviso:** o Passo 12.3 (healthchecks.io) avisa se o backup das 3h deixar
> de rodar. Os dois juntos cobrem "o site caiu" e "o backup parou".

---

## Atualizar para uma versão nova

Depois de fazer `git push` do seu computador, no servidor:

```bash
bash scripts/backup-producao.sh
git pull
docker compose -f docker-compose.producao.yml up -d --build
```

O backup antes é por garantia. As migrações do banco são aplicadas sozinhas ao ligar.
Depois disso, as atendentes só precisam recarregar o painel (F5).

## Restaurar um backup

> Substitui os dados atuais pelos da cópia. O que entrou depois da cópia se perde.

```bash
bash scripts/restaurar-backup.sh backups/banco-2026-12-13_0300.sql.gz.gpg backups/anexos-2026-12-13_0300.tar.gz.gpg
```

Ele confere se a senha de backup abre os arquivos (senha errada = não mexe em nada), pede para
digitar `SIM`, para o app, volta o banco e os anexos e liga o app de novo.

**Servidor novo** (o antigo sumiu): instale tudo pelos passos 1 a 10, crie o arquivo da senha com a
senha guardada no gerenciador e baixe as cópias da nuvem:

```bash
( umask 077 && echo 'A-SENHA-DE-BACKUP' > /root/.backup-senha )
sudo bash scripts/configurar-nuvem.sh --sem-backup   # mesma chave e bucket da Backblaze
rclone copy nuvem:NOME-DO-BUCKET backups --max-age 2d
```

## Comandos do dia a dia (no servidor)

| Para quê | Comando |
|---|---|
| Ver se está tudo ligado | `docker compose -f docker-compose.producao.yml ps` |
| Ver o que o app está dizendo | `docker compose -f docker-compose.producao.yml logs app --tail 50` |
| Acompanhar ao vivo (Ctrl+C sai) | `docker compose -f docker-compose.producao.yml logs -f app` |
| Reiniciar só o app | `docker compose -f docker-compose.producao.yml restart app` |
| Desligar tudo (os dados ficam) | `docker compose -f docker-compose.producao.yml down` |
| Espaço em disco | `df -h` |

> **Nunca** rode `docker compose ... down -v`: o `-v` apaga os volumes, ou seja, **o banco e os anexos**.

## Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| O site não abre / sem cadeado | Domínio ainda não aponta para o IP, ou portas 80/443 fechadas | `nslookup` do domínio; `ufw status`; `docker compose ... logs caddy` |
| `app` reiniciando sem parar | Configuração faltando ou fraca | `docker compose ... logs app` mostra a linha `✖ Configuração:` |
| A Meta não valida o webhook | `WHATSAPP_VERIFY_TOKEN` diferente nos dois lugares | Confira o `.env` e o painel da Meta; depois `up -d` |
| Mensagens chegam mas não saem | Empresa não verificada (130497) ou token vencido | `node scripts/meta-verificar.js` (passo 11) |
| A IA responde texto fixo | `GEMINI_API_KEY` vazia ou errada | Em produção o app nem liga sem ela; confira a chave |
| "Muitas tentativas erradas" | 5 senhas erradas no mesmo IP (qualquer usuário), ou 100 numa conta somando todos os IPs | Espere 15 minutos. Fica no banco, então reiniciar o app NÃO zera; para liberar na hora: `docker compose -f docker-compose.producao.yml exec banco psql -U clinica -d clinica -c 'DELETE FROM "TentativaLogin";'` |
| Disco enchendo | Anexos e backups crescem | `df -h`; baixe os backups antigos para fora e apague do servidor |

## O que o sistema já faz sozinho pela segurança

- **HTTPS** automático (Caddy + Let's Encrypt) e o navegador forçado a usar sempre HTTPS (HSTS).
- O banco **não** fica exposto para a internet; só o app fala com ele.
- O app roda sem ser administrador do container, e se recusa a ligar com segredo fraco,
  sem a chave da IA ou sem a chave secreta da Meta.
- Login com senha "embaralhada" (bcrypt), cookie protegido, limite de senhas erradas
  (5 por usuário e 20 por IP, 15 minutos), senha provisória no primeiro acesso.
- Cabeçalhos de proteção (CSP, contra clique enganoso, Permissions-Policy só com microfone).
- Webhooks conferem a **assinatura** da Meta/Twilio (ninguém consegue fingir ser a Meta).
- Anexos só abrem com login e só para o setor da conversa; registro de acesso (LGPD).
- Logs com tamanho máximo (não enchem o disco) e compressão das páginas (mais rápido no celular).

**Avisos conhecidos de dependências** (`npm audit`, 13/12): falhas apontadas no `exceljs` (ao
*ler* arquivos .zip de fora; o sistema só *cria* planilhas) e no `prisma` (na ferramenta de linha de
comando, com arquivos de configuração locais). Nenhuma é alcançável por quem usa o painel. Rodar
`npm audit` de novo de vez em quando e atualizar quando sair versão corrigida.

## Modo ensaio (sem pacientes reais)

Para treinar o deploy antes de ter tudo resolvido: siga os passos 1 a 9 com `SIMULADOR="1"` no
`.env`. O simulador abre em `https://SEU-DOMINIO/simulador.html` (com login). Use só dados
inventados e, no fim, apague o servidor ou rode `down -v` **de propósito** para começar limpo.

### Ensaio com WhatsApp pelo QR Code (enquanto a Meta não libera)

Dá para conversar de verdade pelo celular usando o modo **não oficial** (WhatsApp Web).
**Risco:** o WhatsApp pode banir o número. Use um **chip de teste** (nunca o número da clínica)
e dados inventados. No `.env` do servidor:

```
WHATSAPP_PROVEDOR="web"
WHATSAPP_WEB_SERVIDOR="1"
WHATSAPP_TESTE_NUMEROS="5585999999999"   # o(s) celular(es) que podem conversar com o chip
```

Depois `docker compose -f docker-compose.producao.yml up -d --build` (a imagem ganha a biblioteca
Baileys, que fala direto com o WhatsApp, sem navegador: cabe até num servidor de 1 GB). No painel,
**menu lateral → WhatsApp**: **Conectar com QR Code** (leia com o WhatsApp do chip, em Aparelhos conectados) ou
**Conectar com número** (digite no celular o código que o painel mostrar). Guia: `docs/TESTE-WHATSAPP-WEB.md`.
Para voltar à Meta: `WHATSAPP_PROVEDOR="meta"`, `WHATSAPP_WEB_SERVIDOR=""` e `up -d --build`.
