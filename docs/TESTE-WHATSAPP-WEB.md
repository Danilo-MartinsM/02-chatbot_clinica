# Teste experimental por QR Code (ou código pelo número)

Usa a **Baileys** (`@whiskeysockets/baileys`), uma integração **não oficial** que conversa direto com
os servidores do WhatsApp, como o WhatsApp Web faz, mas **sem abrir navegador**: gasta uns 50 a
100 MB de memória. Pode parar de funcionar quando o WhatsApp muda algo, e há **risco de bloqueio do
número**. Use um chip separado e dados fictícios.

## Preparar

1. Instale as dependências experimentais com `npm run setup:whatsapp-web`. Elas ficam separadas das
   dependências do app (pasta `experiments/whatsapp-web`). Projeto do zero: rode também `npm ci` na raiz.
2. Mantenha o `.env` existente com banco, login e Gemini configurados. Não precisa alterar as chaves da Meta.
3. Copie `.env.whatsapp-web.example` para `.env.whatsapp-web.local`.
4. Preencha `WHATSAPP_TESTE_NUMEROS` com o número de OUTRO celular, com DDI e DDD, só dígitos. Só esses
   números são atendidos. Confira o número que o WhatsApp usa de verdade, que pode não ter o nono dígito
   (ex.: `558581234567`).

Por padrão, este modo usa o mesmo banco do `.env`. Para isolar os dados, configure outro banco em
`DATABASE_URL` no arquivo local e aplique as migrações e o seed nele. Não use números de pacientes na lista.

## Rodar

```powershell
npm run dev:whatsapp-web
```

O painel abre em http://localhost:3001. Entre com uma conta **admin** e abra **Configurações > WhatsApp**: aparece
um cartão por setor, com duas formas de conectar:

- **Conectar com QR Code**: o QR aparece em segundos. No celular do chip: **WhatsApp > Aparelhos
  conectados > Conectar aparelho** e leia o QR.
- **Conectar com número**: digite o número do chip (DDI + DDD, só dígitos) e clique. O painel mostra um
  código como `ABCD-1234`. No celular do chip: **Aparelhos conectados > Conectar aparelho > Conectar com
  número de telefone** e digite o código.

O cartão passa para **Conectado** e mostra o número. Dá para conectar vários números, **um por setor**. O
mesmo celular não pode ficar em dois setores. O login de cada setor fica salvo em `.whatsapp-sessoes/setor-N`:
ao reiniciar o servidor, os números voltam sozinhos. **Desconectar** tira o aparelho da lista do celular e
apaga o login salvo.

Do OUTRO celular autorizado, mande um texto para o número conectado: a conversa entra no setor daquele
número, a IA faz a triagem e o atendimento aparece no painel. Funciona o que o painel oferece: texto, fotos,
áudios (inclusive mensagem de voz), vídeos, documentos, figurinhas, responder citando, reagir, editar (até
15 min), apagar para todos, nome e foto do perfil, e os tiques (✓, ✓✓, ✓✓ azul). O que o contato faz no
celular (reagir, citar, editar, apagar) também aparece. Grupos, status e mensagens do próprio número são
ignorados. Mensagens mandadas pelo celular da clínica não aparecem no painel: atenda pelo painel.

Este servidor (porta 3001) não reinicia sozinho quando o código muda: pare com Ctrl+C e rode de novo.

## Problemas

- **QR/código venceu**: o cartão avisa; clique em Conectar de novo.
- **Login salvo "travado"** (falha sempre ao ligar): pare o servidor, rode `npm run reset:whatsapp-web`
  (arquiva os logins, não apaga) e conecte de novo pelo painel.
- **Mensagem ignorada**: o terminal mostra o motivo (ex.: número fora de `WHATSAPP_TESTE_NUMEROS`).
  Mudar a lista só exige reiniciar.

## Proteção do número contra bloqueio

O WhatsApp desconfia de números que respondem como robô. Por isso, neste modo (`src/protecao-envio.js`):

- **"digitando..."**: antes de cada resposta da IA, o contato vê "digitando..." por 1 a 6 segundos
  (mais longo para textos maiores, com uma pequena variação). Mensagens da atendente saem na hora.
- **Limite por minuto**: cada número manda no máximo 20 mensagens por minuto. Passou disso, a
  mensagem espera a vez (não se perde).
- **Urgência sai na hora**: a orientação do SAMU (192) pula o "digitando..." e o limite.
- Mensagens para o mesmo contato saem sempre na ordem.

Para ajustar: `WHATSAPP_WEB_MAX_POR_MINUTO` e `WHATSAPP_WEB_DIGITANDO_MAX_MS` no `.env` (vazio = padrão).
Isso diminui o risco, mas não zera: continue usando chip separado.

## No servidor (ensaio)

Veja `docs/DEPLOY.md`, seção "Ensaio com WhatsApp pelo QR Code": `WHATSAPP_PROVEDOR="web"`,
`WHATSAPP_WEB_SERVIDOR="1"` e `WHATSAPP_TESTE_NUMEROS` no `.env` do servidor.

## Voltar à Meta

Pare o teste e rode `npm run dev`. Fora do ensaio no servidor, este modo recusa `NODE_ENV=production`.

## Verificação automatizada

`npm run test:whatsapp-web` testa, sem conectar conta real: o "tradutor" da Baileys
(`test/baileys-cliente.test.js`: QR, código pelo número, religar, mensagens, mídia, LID, envio, ações e
tiques), os filtros de entrada e o gerente de vários números (`test/whatsapp-web.test.js`). A conexão de
verdade depende do celular.

Referência: https://baileys.wiki
