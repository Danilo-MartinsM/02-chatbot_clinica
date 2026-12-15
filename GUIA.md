# Guia — rodar e ligar o Chatbot da Clínica

**Índice:** 1. Rodar no computador · 2. IA (Gemini) · 3. WhatsApp oficial (Meta) · 4. Twilio ·
4b. Qual WhatsApp usar (e o WhatsApp Web de teste) · 5. Antes de usar de verdade · 6. Colocar no ar ·
7. Usando o painel no dia a dia.
(A situação do projeto e o que está pendente ficam no `MENTORIA.md`.)

> ⚠️ **Só dados FALSOS** enquanto o sistema roda no seu computador e com o número de teste.
> Nada de nome, CPF ou carteirinha de paciente de verdade.

---

## 1. Rodar no seu computador (todo dia)

1. Abra o **Docker Desktop** e espere ele ficar verde (é ele que liga o banco).
2. No terminal, dentro da pasta `Chatbot_clinica`:

   ```bash
   npm run db:subir
   ```

   ```bash
   npm run dev
   ```

3. Abra **http://localhost:3000** e entre com `danilo` (admin, setor Central) e a senha do
   `SEED_SENHA` no arquivo `.env` (vem como `clinica123`).
   Quer as contas de teste dos outros setores? Rode `npm run db:seed`: ele cria
   `juliana` e `fernanda` (Central), `patricia` (Enfermagem) e `roberto` (Financeiro), com a mesma
   senha — e, se o banco não tiver nenhuma conversa, 4 conversas de exemplo.
   Cada atendente vê só as conversas do próprio setor.
4. Para testar como se fosse o paciente: **http://localhost:3000/simulador.html**
   (abra numa outra aba, do lado do painel). No menu ao lado do nome, escolha para
   **qual número da clínica** (setor) o paciente está escrevendo.

Para ver/editar o banco numa tela visual: `npm run db:studio`.

### Testes automáticos
```bash
npm test
```
Roda **160 testes** em ~15 segundos (com o Docker ligado). Eles usam um banco SEPARADO
(`clinica_teste`), que é apagado a cada rodada, e uma pasta de anexos separada (`uploads-teste/`);
o seu banco de desenvolvimento não é tocado. A IA fica em modo falso e nada é enviado ao WhatsApp.
Rode sempre depois de mexer no código: se algo quebrou, aparece ✖ com o nome do teste.

**No GitHub também:** a cada `git push`, o GitHub roda os mesmos testes sozinho
(arquivo `.github/workflows/testes.yml`, com um PostgreSQL só para o teste). Veja na aba
**Actions** do repositório ou no símbolo ao lado do commit: ✔ verde = pode subir para o servidor;
✖ vermelho = clique nele para ver qual teste quebrou e **não** atualize o servidor com essa versão.

### Primeira vez num computador novo
```bash
npm install
```
```bash
cp .env.example .env
```
(preencha o `.env`)
```bash
npm run db:subir
```
```bash
npm run db:migrar
```
```bash
npm run db:seed
```

---

## 2. Ligar a IA (Gemini) — ~5 minutos

1. Entre em **https://aistudio.google.com/apikey** com sua conta Google.
2. Clique em **Create API key** e copie a chave.
3. No arquivo `.env`, cole em `GEMINI_API_KEY="..."`.
4. Pare o servidor (Ctrl+C) e rode `npm run dev` de novo. No terminal deve aparecer:
   `IA (Gemini): ligada`.
5. Teste no simulador: mande "oi, preciso de ajuda com meu pai".

> No plano gratuito, o Google pode usar o conteúdo das conversas para melhorar os produtos dele.
> Por isso: só dados falsos. Antes de usar com pacientes reais, ative o faturamento (plano pago)
> e revise a LGPD (veja "Antes de usar de verdade" no fim).

---

## 3. Ligar o WhatsApp de teste (Meta) — ~30 a 40 minutos

### 3.1 Criar o app na Meta
1. Entre em **https://developers.facebook.com** com sua conta do Facebook e clique em **Meus apps → Criar app**.
2. Caso de uso: **"Conectar-se com clientes pelo WhatsApp"** (ou tipo **Empresa**). Siga até criar.
3. No app, abra **WhatsApp → Configuração da API** (API Setup). Lá você vê:
   - um **número de teste** (o "De"/From) — é o número da "clínica" no teste;
   - o **Phone number ID** desse número;
   - um **token de acesso temporário** (vale **24 h**).
4. Em **"Para"** (To), **adicione o SEU celular** e confirme com o código que chega no WhatsApp.
   No modo de teste, o sistema só consegue mandar mensagem para até 5 números cadastrados aqui.

### 3.2 Preencher o `.env`
```
WHATSAPP_TOKEN="(token de acesso)"
WHATSAPP_PHONE_NUMBER_ID="(Phone number ID)"
WHATSAPP_NUMERO_EXIBICAO="(o número de teste, só os dígitos)"
WHATSAPP_VERIFY_TOKEN="(invente uma senha, ex.: clinica-teste-2026)"
WHATSAPP_APP_SECRET="(Configurações do app → Básico → Chave secreta do app)"
```
Depois rode `npm run db:seed` (ele guarda o número no setor) e reinicie o `npm run dev`.

### 3.3 Deixar o seu computador "visível" para a Meta (túnel)
A Meta precisa de um endereço **https público** para chamar o webhook. O `localhost` só existe
no seu computador, então usamos um **túnel** gratuito:

```bash
winget install Cloudflare.cloudflared
```
(feche e abra o terminal depois de instalar)
```bash
cloudflared tunnel --url http://localhost:3000
```
Ele mostra um endereço tipo `https://palavras-aleatorias.trycloudflare.com`. **Deixe esse terminal aberto.**

> Esse endereço muda toda vez que você roda o comando; aí é preciso atualizar na Meta (passo 3.4).

### 3.4 Cadastrar o webhook na Meta
1. No app: **WhatsApp → Configuração** (Configuration) → **Webhook → Editar**.
2. **URL de retorno de chamada**: `https://SEU-ENDERECO.trycloudflare.com/webhook/whatsapp`
3. **Token de verificação**: o mesmo `WHATSAPP_VERIFY_TOKEN` do `.env`.
4. Clique em **Verificar e salvar**. (Se falhar: o `npm run dev` e o túnel estão rodando? O token é igual?)
5. Em **Campos do webhook**, **assine** (subscribe) o campo **`messages`**.
6. O **app precisa estar inscrito na conta do WhatsApp** (não basta o webhook). Em 28/11/2026 só o app
   interno da Meta estava inscrito e nenhuma mensagem chegava. O `npm run meta:verificar` avisa e
   mostra o comando (um `POST .../subscribed_apps` com o token).

### 3.5 Testar
Antes, confira se a Meta está pronta (token, número, conta e webhook), sem enviar nada:
```bash
npm run meta:verificar
```
Depois, do seu celular, mande "oi" para o **número de teste**. Deve acontecer:
1. a IA responde no seu WhatsApp (com o aviso de privacidade);
2. a conversa aparece no painel, na aba **IA atendendo**;
3. ao fim da triagem, vai para **Aguardando**; assuma e responda pelo painel — chega no seu celular.

**Vários números (um por setor):** o `.env` liga só o número da **Central** (o 1º setor).
Para os outros, cadastre cada número no mesmo app da Meta e coloque o **Phone number ID** dele
no setor certo: menu lateral → **Setores** → **Editar** → campo "ID da Meta".
A mensagem que chega num número cai no setor daquele número.
A Twilio de teste tem um número só: tudo cai na Central.

**Publicar o app (modo Live)** e o cadastro da empresa pedem uma **política de privacidade** e
**termos de uso** públicos: estão em `docs/privacidade.html` e `docs/termos.html` (publicados pelo
GitHub Pages; troque os trechos **[ENTRE COLCHETES]** pelos dados da clínica). Ícone do app:
`docs/icone-1024.png`.

### Problemas comuns
| Sintoma | Provável causa |
|---|---|
| Terminal mostra `Erro ao enviar pelo WhatsApp: 401` | Token de 24 h venceu: gere outro na Configuração da API (o `npm run meta:verificar` avisa) |
| `... 131030` / "Recipient phone number not in allowed list" | Seu número não está na lista "Para", **ou** o problema do 9º dígito (abaixo) |
| Mensagem chega no painel mas a resposta não chega no celular | Veja o erro no terminal do `npm run dev` |
| Nada chega no painel | Túnel fechado, endereço mudou, o campo `messages` não foi assinado, **ou o seu app não está inscrito na conta do WhatsApp** (o `npm run meta:verificar` avisa e mostra como inscrever) |
| `401` no webhook | `WHATSAPP_APP_SECRET` errado |
| `Falha ao entregar ... 130497` ("restricted from messaging users in this country") | A Meta bloqueia a conta para o Brasil. Continuou em 28/11/2026 mesmo **depois** de a forma de pagamento ser validada; o caminho é a **verificação da empresa** (CNPJ) |
| Webhook de teste da Meta chega, mas a mensagem do seu celular não | App **não publicado**: a Meta só entrega webhooks de teste do painel. Publicar exige política de privacidade e outros itens |
| "Não foi possível validar o URL de callback" | Faltou `/webhook/whatsapp` no fim da URL |

**9º dígito (Brasil):** às vezes a Meta entrega o número sem o 9 do celular (ex.: `5511 8765-4321`
em vez de `5511 98765-4321`), e o envio falha porque na lista "Para" está com o 9.
Se acontecer, me chame que ajustamos o código para corrigir o número.

**Token que não vence em 24 h:** em business.facebook.com → Configurações → **Usuários do sistema**,
crie um usuário do sistema, dê acesso ao app e gere um token com as permissões
`whatsapp_business_messaging` e `whatsapp_business_management`.

---

## 4. WhatsApp pela Twilio (sandbox) — testar sem CNPJ, ~20 minutos

A Twilio revende a API **oficial** do WhatsApp e tem um número de teste já verificado (o "sandbox").
Você entra nele pelo seu celular e testa o sistema de ponta a ponta.

### 4.1 Criar a conta
1. Crie uma conta em **https://www.twilio.com/try-twilio** (conta de teste, com crédito grátis).
   Ela pede para confirmar e-mail e um celular.
2. No **Console**, em **Account Info**, copie o **Account SID** e o **Auth Token**.

### 4.2 Entrar no sandbox pelo seu celular
1. No Console: **Messaging → Try it out → Send a WhatsApp message**.
2. A tela mostra o **número do sandbox** (ex.: +1 415 523 8886) e um código `join palavra-palavra`.
3. Do seu WhatsApp, mande esse `join ...` para o número do sandbox. Deve chegar uma confirmação.
   (A "entrada" vale por 72 h sem conversar; depois é só mandar o `join` de novo.)

### 4.3 Preencher o `.env`
```
WHATSAPP_PROVEDOR="twilio"
TWILIO_ACCOUNT_SID="(Account SID)"
TWILIO_AUTH_TOKEN="(Auth Token)"
TWILIO_WHATSAPP_NUMERO="+14155238886"   (o número do sandbox, com +)
TWILIO_URL_PUBLICA="https://SEU-ENDERECO.trycloudflare.com"
```
Reinicie o `npm run dev`. No terminal deve aparecer `WhatsApp (twilio): ligado`.

### 4.4 Túnel e webhook
1. Rode o túnel (seção 3.3) e copie o endereço `https://...trycloudflare.com`
   (coloque também no `TWILIO_URL_PUBLICA` e reinicie o servidor se ele mudou).
2. No Console da Twilio: **Messaging → Try it out → Send a WhatsApp message → Sandbox settings**.
3. Em **"When a message comes in"**: `https://SEU-ENDERECO.trycloudflare.com/webhook/twilio`, método **POST**.
4. Em **"Status callback URL"** (se aparecer): `https://SEU-ENDERECO.trycloudflare.com/webhook/twilio/status`.
5. **Save**.

### 4.5 Testar
Do seu celular, mande uma mensagem **inventada** para o número do sandbox.
A IA responde no seu WhatsApp, a conversa aparece no painel e os ✓✓ mostram a entrega.

| Problema | Causa provável |
|---|---|
| `403` no terminal ao chegar mensagem | `TWILIO_AUTH_TOKEN` errado, ou `TWILIO_URL_PUBLICA` diferente do endereço cadastrado na Twilio |
| `Erro ao enviar pela Twilio: 401 ... 20003` | Account SID ou Auth Token errados |
| `63015` / `63016` ao enviar | Seu número saiu do sandbox (mande o `join` de novo) ou passou a janela de 24 h |
| Nada chega no painel | Túnel fechado / endereço mudou / URL sem `/webhook/twilio` |
| Não existe a tela "Sandbox settings" | Visto em 28/11/2026: no plano **Limited trial** (sem cartão) o WhatsApp só funciona dentro do painel da Twilio, sem webhook. É preciso o **Full access** (cartão + recarga) para o sandbox clássico |

Para voltar para a Meta: `WHATSAPP_PROVEDOR="meta"` e reinicie o servidor.

---

## 4b. Qual WhatsApp usar

| `WHATSAPP_PROVEDOR` | Para quê | Situação (dez/2026) |
|---|---|---|
| `meta` | **O oficial, para a clínica usar de verdade** | recebe; enviar ao Brasil precisa da **empresa verificada (CNPJ)** — erro 130497 |
| `twilio` | testar sem CNPJ | o plano trial não tem webhook; precisaria do Full access |
| `web` | **só teste**, pelo QR Code do WhatsApp Web (não oficial) | funciona; risco de banimento: **chip separado e dados falsos** |

O painel mostra só os botões que o provedor ligado suporta. A API oficial da Meta **não permite**
editar/apagar mensagens enviadas nem dá a foto do perfil; a Twilio deste sistema não envia arquivos.

**WhatsApp Web (teste):** passo a passo em `docs/TESTE-WHATSAPP-WEB.md`. Resumo: `npm run
setup:whatsapp-web` (1ª vez), preencher `.env.whatsapp-web.local` (números autorizados) e
`npm run dev:whatsapp-web` → painel em **http://localhost:3001**. Os números da clínica (um por setor,
vários ao mesmo tempo) são conectados no painel em **WhatsApp** (menu lateral): Conectar mostra o QR Code
na tela; Desconectar tira o aparelho do celular.
Esse servidor **não reinicia sozinho** quando o código muda: `Ctrl+C` e rode de novo.

---

## 5. Antes de usar de verdade (não é para o teste)
- **Verificar a empresa na Meta** (CNPJ da clínica) e usar o número oficial; token **permanente**
  (usuário do sistema, fim da seção 3); publicar o app com a política de privacidade da clínica.
- Hospedar num servidor com HTTPS (seção 6) em vez do túnel.
- Gemini no plano pago e contrato/termos revisados para dados de saúde (LGPD).
- Não usar as senhas do seed: criar as contas com `criar-admin` e pelo item **Equipe** do menu lateral.
- Backup do banco **e dos anexos** (seção 6.6), servidor com disco criptografado.
- Revisar as instruções da IA (`src/ia.js`) com as atendentes (lição de casa no `MENTORIA.md`).
- Definir com o jurídico o prazo de guarda (`DIAS_GUARDA`).

---

## 6. Colocar no ar (servidor com HTTPS)

> **Passo a passo completo, para iniciante: [`docs/DEPLOY.md`](docs/DEPLOY.md)** (servidor,
> domínio, firewall, `.env` de produção, Meta, backup automático, restaurar, problemas comuns).
> Esta seção é o resumo.

O projeto já vem pronto para rodar num servidor Linux com Docker. São 3 "caixas"
(`docker-compose.producao.yml`):
- **caddy**: recebe a internet e faz o **HTTPS sozinho** (certificado gratuito, renovado automaticamente);
- **app**: o nosso servidor (montado pelo `Dockerfile`);
- **banco**: o PostgreSQL, **sem acesso pela internet**.

### 6.1 O que você precisa
- Um **servidor (VPS)** Linux com pelo menos 1 GB de RAM (ex.: Hostinger, DigitalOcean, Contabo, Oracle Cloud).
  O ideal é um servidor no Brasil, por causa da LGPD.
- Um **domínio** (ex.: `atendimento.suaclinica.com.br`) com um registro **A** apontando para o IP do servidor.
- As portas **80 e 443** liberadas no firewall do servidor.

### 6.2 Instalar e ligar
No servidor (por SSH):
```bash
curl -fsSL https://get.docker.com | sh
```
```bash
git clone https://github.com/Danilo-MartinsM/02-chatbot_clinica.git && cd 02-chatbot_clinica
```
```bash
cp .env.producao.example .env && nano .env
```
No `.env` do servidor, preencha **pelo menos**:
- `DOMINIO` e `SENHA_BANCO` (uma senha forte, inventada);
- `JWT_SEGREDO`: gere com `openssl rand -hex 32`;
- `GEMINI_API_KEY` e as variáveis do WhatsApp (Meta ou Twilio).

O `DATABASE_URL` do `.env` é ignorado aqui (o compose monta o endereço do banco sozinho).

```bash
docker compose -f docker-compose.producao.yml up -d --build
```
Se faltar algo importante no `.env`, o servidor **se recusa a ligar** e diz o quê:
```bash
docker compose -f docker-compose.producao.yml logs app
```

### 6.3 Criar o primeiro administrador
```bash
docker compose -f docker-compose.producao.yml exec app npm run criar-admin -- seu.usuario "Seu Nome"
```
Ele mostra uma **senha provisória** (só uma vez). Entre em `https://SEU-DOMINIO` e troque a senha.
As outras contas você cria no item **Equipe** do menu lateral do painel. (O `db:seed` **não** roda em produção, de propósito.)

Em produção, o `criar-admin` cria só o 1º setor (Central). Os outros você cadastra na página
menu lateral → **Setores** (nome, número com DDI e DDD, e o ID da Meta quando ligar o número).
Depois, em **Atendentes**, crie as contas escolhendo o setor de cada uma.

### 6.4 WhatsApp em produção
Webhook: `https://SEU-DOMINIO/webhook/whatsapp` (Meta) ou `https://SEU-DOMINIO/webhook/twilio` (Twilio).
Sem túnel: o próprio domínio já é público.

### 6.5 Atualizar para uma versão nova
```bash
git pull && docker compose -f docker-compose.producao.yml up -d --build
```
As migrações do banco são aplicadas sozinhas ao ligar.

### 6.6 Cópia de segurança (backup): banco E anexos
Jeito fácil: `bash scripts/backup-producao.sh` (banco + anexos, apaga os com mais de 14 dias;
dá para agendar no cron) e `bash scripts/restaurar-backup.sh` para voltar uma cópia.
Detalhes em `docs/DEPLOY.md`. Os comandos "na mão", se precisar:
```bash
docker compose -f docker-compose.producao.yml exec banco pg_dump -U clinica clinica > backup-$(date +%F).sql
docker compose -f docker-compose.producao.yml exec app tar czf - -C /app uploads > anexos-$(date +%F).tar.gz
```
O 1º guarda as conversas; o 2º, as fotos, áudios e documentos (eles ficam numa pasta, fora do banco).
Guarde os dois arquivos **fora** do servidor, em lugar seguro (contêm dados de saúde!).

---

## 7. Usando o painel no dia a dia

### Contas (item **Equipe** do menu lateral; cada um troca a própria senha em **Minha conta**)
- Toda atendente troca a própria senha ali.
- **Admin**: cria contas (com senha provisória, que a pessoa troca no 1º acesso), desativa quem saiu
  (o login dela cai na hora), redefine senha de quem esqueceu e dá/tira acesso de admin.
- O admin vê e gerencia as contas de **todos os setores** (coluna Setor) e escolhe o setor ao criar.
  O formulário **Novo atendente** fica em cima; a lista de **Contas** vem embaixo, **10 por página**
  (botões Anterior / Próxima, que só aparecem quando há mais de uma página).
  **Mudar setor** derruba o login da pessoa (ela entra de novo); se ela estiver atendendo alguém,
  precisa devolver ou encerrar antes. As **conversas** continuam visíveis só para o próprio setor.
- **Setores** (admin): cadastrar e editar setores (nome, número, ID da Meta). Não dá para apagar
  um setor, porque as conversas antigas apontam para ele.
- **Respostas rápidas** e **horário de funcionamento** valem para o setor de quem está configurando.
- 5 senhas erradas vindas do mesmo computador (IP), em qualquer usuário, bloqueiam aquele computador por 15 minutos (a tela mostra a contagem, mesmo depois de atualizar).

### Abas (como no Ticketz)
- **Abertas**: Com a IA / Aguardando (selo vermelho = gente esperando) / Atendendo.
  Em Atendendo, o interruptor **Só as minhas** mostra só as que você assumiu.
- **Resolvidos**: as conversas encerradas (as 30 mais recentes).
- **Busca**: procura em abertas e resolvidas, pelo nome (informado ou do perfil do WhatsApp),
  telefone ou nome do paciente.

### Fotos, áudios e documentos
- **📎** anexa foto, PDF, Word, planilha, áudio ou vídeo (até 16 MB). Também dá para **colar** uma
  foto (Ctrl+V) ou **arrastar** um arquivo para a conversa. O texto do campo vira a legenda.
- **🎤** grava um áudio pelo microfone (o navegador pede permissão na 1ª vez). No WhatsApp ele chega
  como mensagem de voz.
- Clicar numa foto abre o **visualizador**: aumentar/diminuir (ou a rodinha do mouse), girar,
  baixar e arrastar a foto ampliada. Esc fecha.
- Os arquivos ficam no servidor (pasta `uploads/`) e só abrem para quem está logado e é do setor.
  A IA não recebe os arquivos, só "o contato enviou uma foto" e a legenda.
- A Twilio não envia arquivos neste sistema (os botões somem quando ela está ligada).

### Ações nas mensagens (setinha ▾ no balão, ou botão direito)
- **Reagir** (👍 ❤️ 😂 😮 😢 🙏; clicar no mesmo emoji tira), **Responder** (citando a mensagem),
  **Copiar**, **Encaminhar** (para outra conversa que está com você) e **Selecionar** (marcar várias
  para copiar ou encaminhar de uma vez).
- **Editar** (até 15 min) e **Apagar para todos** (até 60 h), só nas suas mensagens, e **só com o
  WhatsApp Web**: a API oficial da Meta não permite. Apagada, a mensagem some do celular do contato
  e aparece como "Mensagem apagada" no painel, mas o texto original fica guardado no banco.
- O que o contato faz no celular (reagir, responder citando, editar, apagar) também aparece no painel,
  quando o provedor avisa (a Meta avisa reações e citações; o WhatsApp Web avisa tudo).

### "Tiques" das mensagens (como no WhatsApp)
- 🕓 **relógio**: ainda saindo · **✓** saiu · **✓✓ cinza** chegou no celular · **✓✓ azul** a pessoa leu ·
  **⚠ vermelho** não foi entregue (o motivo aparece do lado).
- A Meta e o WhatsApp Web avisam entregue/lida. No **simulador** nada sai para o WhatsApp, então não há tiques.

### Tamanho da lista × conversa
- Arraste a **divisória** entre a lista e a conversa (o cursor vira ↔). Limites: a lista não fica menor que
  260 px e a conversa não fica menor que 520 px. Com ela selecionada (Tab), as setas ← → também mudam
  (Shift = passo maior). **Duplo clique** volta ao tamanho padrão. O navegador lembra a escolha.

### Perfil do contato
- O nome em destaque é o que a pessoa **informou**; ao lado, em cinza, o nome do **perfil do WhatsApp**
  (ex.: "Carla Mendes ~Carlinha 🌻"). A foto do perfil aparece na lista e no topo da conversa
  **só com o WhatsApp Web** (a Meta não fornece); sem foto, aparecem as iniciais.
  Clicar na foto no topo da conversa abre ela grande, no mesmo visualizador das fotos (zoom, baixar).

### Recursos do painel
- **Copiar** (drawer "Dados"): cada informação tem um botão Copiar, e o **Copiar tudo** junta resumo,
  contato e paciente, uma informação por linha, para colar em outro sistema.
- **Respostas**: textos prontos (endereço, horários...) que o admin cadastra no item **Respostas rápidas** do menu lateral.
- **Som**: campainha "ding-dong" quando alguém entra na fila; se for **urgente**, um alarme de
  2 notas alternando (~2 s), bem diferente, para perceber sem olhar a tela. Ao ligar o botão Som,
  toca a campainha para testar. O navegador só deixa tocar som
  depois que a pessoa clicou em alguma coisa na página.
- **Horário de funcionamento** (menu lateral, admin): fora dele, a IA faz a triagem e avisa que a
  equipe responde no próximo horário.

### Métricas (botão **Métricas** no topo do painel)
- Cada atendente vê o **próprio setor**; o admin escolhe o setor no menu. Período: hoje, 7 ou 30 dias.
- **Agora**: quantas com a IA, na fila e em atendimento, e há quanto tempo espera quem está na fila há mais tempo.
- **No período**: conversas, encerradas, urgentes, **espera** (da fila até assumir: média e maior) e
  **duração** (de assumir até encerrar).
- **Conversas por dia** (barras; passe o mouse para ver o número; "Ver como tabela" embaixo) e
  **como terminou a triagem** (concluída pela IA, pediu atendente, urgência, atendente assumiu antes,
  erro da IA, ainda com a IA).
- Espera, duração e triagem só existem a partir de 28/11/2026 (antes o sistema não guardava esses horários).
- Só números: nenhum dado de paciente aparece nas métricas.

### Setores e transferência
- Cada atendente trabalha em **um setor** e só vê as conversas dele (Central, Enfermagem, Financeiro).
- **Transferir** (botão no topo da conversa): escolha o setor e, se quiser, o motivo.
  A conversa vai para a fila (**Aguardando**) do outro setor e some da sua.
  - Pode transferir: qualquer atendente, se a conversa está **na fila**; só quem **assumiu**,
    se está em atendimento; o admin, sempre. Conversa ainda com a IA: assuma primeiro.
  - O contato recebe no WhatsApp: "Sua conversa foi encaminhada para o setor X".
  - O **motivo** vira uma **nota interna** (balão cinza tracejado, no meio): só a equipe vê.
  - As respostas continuam saindo do **mesmo número** em que o contato escreveu
    (o topo da conversa mostra "chegou pelo número da Central"). É regra do WhatsApp:
    a conversa fica presa ao número que recebeu a mensagem.
  - Se a urgência estava marcada, continua urgente no setor novo.

### LGPD
- **Registro de acesso** (menu lateral → **Privacidade (LGPD)**, admin): quem entrou, abriu, assumiu, encerrou, exportou ou apagou.
  As mais recentes primeiro, **20 por página** (Anterior / Próxima).
- **Pedido do titular** (drawer "Dados", só admin):
  - **Gerar cópia para o titular**: baixa um arquivo de texto (.txt), legível, com tudo o que o sistema
    guarda sobre aquele contato (dados, pacientes, o que foi informado e as conversas, com os anexos listados
    pelo nome), mais o texto "Sobre estes dados" (finalidade, origem, compartilhamento com Meta e Google, prazo).
    Não entram: o cadastro de pacientes que são OUTRA pessoa (só nome e parentesco) e as notas internas
    de transferência. Entregue só a quem pediu, de preferência pelo mesmo número.
    O texto "Sobre estes dados" fica em `src/lgpd.js` e deve ser revisado pelo jurídico da clínica.
  - **Apagar dados do contato**: apaga para sempre conversas, dados e pacientes ligados só a ele.
    Pede para digitar APAGAR. **Não tem como desfazer.**
- **Prazo de guarda** (`DIAS_GUARDA` no `.env`): apaga sozinho as conversas encerradas mais antigas.
  Vem **desligado**. Antes de ligar, a clínica deve definir o prazo com o jurídico.

