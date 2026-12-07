# Teste experimental por QR Code

Usa whatsapp-web.js, uma integração não oficial pelo WhatsApp Web. Pode parar de funcionar e há risco de bloqueio da conta. Use um número separado e dados fictícios neste teste.

## Preparar

1. Instale as dependências experimentais com `npm run setup:whatsapp-web` (inclui o navegador usado pela biblioteca). Elas ficam separadas das dependências do app. Se estiver preparando o projeto do zero, execute também `npm ci` na raiz.
2. Mantenha o `.env` existente com banco, login e Gemini configurados. Não precisa alterar as chaves da Meta.
3. Copie `.env.whatsapp-web.example` para `.env.whatsapp-web.local`.
4. Preencha `WHATSAPP_TESTE_NUMEROS` com o número de OUTRO celular, incluindo DDI e DDD, só dígitos. Somente esses números serão atendidos. Confira o número efetivamente usado pelo WhatsApp, que pode diferir quanto ao nono dígito.
5. Preencha `WHATSAPP_TESTE_SETOR_ID` com o ID de um setor existente. O sistema recusa iniciar se o setor não existir.

Por padrão, este modo usa o mesmo banco do `.env`: os atendimentos aparecem no painel e ficam gravados nele. Para isolar os dados, configure um banco separado em `DATABASE_URL` no arquivo local e aplique as migrações e o seed nesse banco antes de iniciar. Não use números de pacientes na lista.

## Rodar

```powershell
npm run dev:whatsapp-web
```

O painel abre em http://localhost:3001, com os usuários do banco configurado. O QR Code aparece no terminal. No celular do número de teste da clínica, abra **WhatsApp > Aparelhos conectados > Conectar aparelho** e escaneie. Espere `WhatsApp de teste conectado`.

Do OUTRO celular autorizado, mande um texto para o número conectado. A mensagem entra no setor escolhido, a triagem usa a mesma IA do projeto e o atendimento aparece no painel. Envie `atendente`, assuma a conversa pelo painel e responda para verificar a passagem para atendimento humano. Sem chave Gemini, vale o modo falso já existente.

O teste atende conversas individuais com texto, fotos, áudios, vídeos, documentos e figurinhas. Grupos, status, canais e mensagens do próprio número são ignorados. Funciona tudo o que o painel oferece: responder citando, reagir, editar (até 15 min), apagar para todos (até 60 h), encaminhar, áudio gravado como mensagem de voz, foto e nome do perfil do contato e os tiques de entrega e leitura (✓, ✓✓, ✓✓ azul). O que o contato faz no celular (reagir, citar, editar, apagar) também aparece no painel. Mensagens enviadas manualmente pelo celular da clínica não são espelhadas no painel: faça o atendimento pelo painel.

Este servidor (porta 3001) não reinicia sozinho quando o código muda: depois de atualizar o projeto, pare com Ctrl+C e rode `npm run dev:whatsapp-web` de novo. Se o painel avisar "servidor desatualizado", é isso.

Não precisa de webhook público nem túnel. A sessão fica salva localmente e é ignorada pelo Git e Docker. Não execute duas instâncias com a mesma sessão. Para desconectar, use Ctrl+C; se cair a conexão, reinicie o comando. Para revogar o acesso, remova o aparelho conectado pelo WhatsApp do celular.

## Navegador não encontrado

Se você removeu o aparelho conectado pelo celular e a sessão antiga falha ao iniciar, pare o servidor com Ctrl+C, execute `npm run reset:whatsapp-web` e depois `npm run dev:whatsapp-web`. O comando arquiva a sessão local anterior e o próximo início pede um novo QR Code. Alterar a lista de números autorizados exige apenas reiniciar; não exige desconectar o aparelho pelo celular.

O teste usa primeiro o navegador baixado pelo Puppeteer; se estiver ausente, procura Chrome e Edge instalados no Windows. Você também pode definir `WHATSAPP_TESTE_BROWSER_PATH` no arquivo `.env.whatsapp-web.local` com o caminho completo do executável. Se nenhum estiver disponível ou houver incompatibilidade com o navegador instalado, execute `npm run browser:whatsapp-web` para baixar a versão do Chrome esperada pelo Puppeteer e reinicie o teste.

## Voltar à Meta

Pare o teste e execute `npm run dev`. O provedor e a porta do `.env` original continuam disponíveis. Este modo experimental recusa execução com NODE_ENV=production e desativa os webhooks Meta/Twilio durante o teste.

## Verificação automatizada

`npm run test:whatsapp-web` verifica filtros de entrada, resolução de identificador LID, envio, mídia, perfil, tiques, desconexão e configuração sem conectar uma conta real. As ações (reagir, editar, apagar, encaminhar) são testadas em `test/acoes.test.js`, dentro do `npm test`. O teste completo com QR Code depende da conexão manual do celular.

Referências: https://wwebjs.dev/guide/creating-your-bot/ e https://docs.wwebjs.dev/Client.html
