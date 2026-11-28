# Guia — rodar e ligar o Chatbot da Clínica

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

3. Abra **http://localhost:3000** e entre com:
   - usuário: `danilo`, `juliana` ou `fernanda`
   - senha: a do `SEED_SENHA` no arquivo `.env` (vem como `clinica123`)
4. Para testar como se fosse o paciente: **http://localhost:3000/simulador.html**
   (abra numa outra aba, do lado do painel).

Para ver/editar o banco numa tela visual: `npm run db:studio`.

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

### 3.5 Testar
Do seu celular, mande "oi" para o **número de teste**. Deve acontecer:
1. a IA responde no seu WhatsApp (com o aviso de privacidade);
2. a conversa aparece no painel, na aba **IA atendendo**;
3. ao fim da triagem, vai para **Aguardando**; assuma e responda pelo painel — chega no seu celular.

### Problemas comuns
| Sintoma | Provável causa |
|---|---|
| Terminal mostra `Erro ao enviar pelo WhatsApp: 401` | Token de 24 h venceu: gere outro na Configuração da API |
| `... 131030` / "Recipient phone number not in allowed list" | Seu número não está na lista "Para", **ou** o problema do 9º dígito (abaixo) |
| Mensagem chega no painel mas a resposta não chega no celular | Veja o erro no terminal do `npm run dev` |
| Nada chega no painel | Túnel fechado, endereço mudou, ou o campo `messages` não foi assinado |
| `401` no webhook | `WHATSAPP_APP_SECRET` errado |
| `Falha ao entregar ... 130497` ("restricted from messaging users in this country") | A Meta bloqueia a conta para o Brasil. Visto em 28/11/2026 mesmo com forma de pagamento cadastrada; o caminho provável é a **verificação da empresa** (CNPJ) |
| Webhook de teste da Meta chega, mas a mensagem do seu celular não | App **não publicado**: a Meta só entrega webhooks de teste do painel. Publicar exige política de privacidade e outros itens |
| "Não foi possível validar o URL de callback" | Faltou `/webhook/whatsapp` no fim da URL |

**9º dígito (Brasil):** às vezes a Meta entrega o número sem o 9 do celular (ex.: `5511 8765-4321`
em vez de `5511 98765-4321`), e o envio falha porque na lista "Para" está com o 9.
Se acontecer, me chame que ajustamos o código para corrigir o número.

**Token que não vence em 24 h:** em business.facebook.com → Configurações → **Usuários do sistema**,
crie um usuário do sistema, dê acesso ao app e gere um token com as permissões
`whatsapp_business_messaging` e `whatsapp_business_management`.

---

## 4. Antes de usar de verdade (não é para o teste)
- Hospedar num servidor com HTTPS (Bloco 8: Docker + deploy) em vez do túnel.
- Gemini no plano pago e contrato/termos revisados para dados de saúde (LGPD).
- Trocar as senhas do seed, guardar o banco com backup e criptografia.
- Verificar a empresa na Meta e usar o número oficial da clínica.
- Revisar as instruções da IA (`src/ia.js`) com as atendentes.
