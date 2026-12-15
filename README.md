# Chatbot de pré-atendimento no WhatsApp para clínicas

Sistema que faz a **triagem das mensagens de WhatsApp** de uma clínica de home care com IA e entrega
cada conversa **já organizada** para a atendente do setor certo, num painel parecido com o WhatsApp Web.

> Projeto pessoal de estudo, feito a partir de um problema real: uma clínica com 3 setores e 3 números
> de WhatsApp, muitas mensagens repetidas por dia e atendentes refazendo as mesmas perguntas.

![Painel: conversa marcada como urgente, com a orientação para ligar 192](docs/prints/painel-urgencia.png)

## O problema e a solução

Quem escreve para a clínica geralmente é um familiar, às vezes o próprio paciente ou um médico. Antes
de resolver qualquer coisa, a atendente precisa descobrir **quem é**, **de qual paciente se trata** e
**o que a pessoa quer**. Isso toma tempo e atrasa quem está na fila.

Com o sistema:

1. A **IA (Google Gemini)** responde primeiro, identifica quem está falando (paciente, familiar ou
   profissional de saúde), pede só os dados que faltam para aquele assunto e escreve um resumo.
2. Se a mensagem parece uma **urgência** (falta de ar, desmaio, sangramento...), o sistema orienta
   ligar para o **SAMU (192)** na hora, marca a conversa como **urgente** e toca um alarme no painel.
3. A conversa vai para a **fila do setor certo** com perfil, dados e resumo prontos.
   A IA só faz a triagem: **quem resolve é a atendente**.

## Funcionalidades

**Atendimento**
- Painel em tempo real estilo WhatsApp/Ticketz: abas *Com a IA*, *Aguardando*, *Atendendo*,
  *Resolvidos* e *Busca*.
- Assumir, devolver, transferir entre setores (com nota interna) e encerrar conversas.
- Fotos, PDFs, áudios (inclusive gravar pelo microfone), colar e arrastar arquivos.
- Responder citando, reagir com emoji, encaminhar, selecionar várias mensagens, "tiques" de entregue e lida.
- Respostas rápidas com `/`, etiquetas coloridas, busca por nome, telefone ou texto.
- Som diferente para urgência, contador de não lidas, notificações do sistema, atalhos de teclado e tema escuro.

**IA de triagem**
- Identifica o perfil de quem escreve e o assunto, coleta os dados necessários (nome, carteirinha,
  data de nascimento etc.) e resume a conversa para a atendente.
- Passa a conversa para a atendente quando não avança ou quando a pessoa não quer falar com a IA.
- Modelo reserva e novas tentativas quando o Gemini está sobrecarregado.
- Horário de funcionamento: fora dele, a IA faz a triagem e avisa quando a equipe responde.

**Gestão**
- Vários setores, cada um com o próprio número e a própria fila.
- Contas de atendente e de administrador (bloqueio do computador por 15 min após 5 senhas erradas, senha provisória, "Sair" de todos os aparelhos).
- Métricas por setor: fila agora, tempo de espera, duração dos atendimentos, conversas por dia e
  resultado da triagem. Exporta para **Excel com gráficos** e CSV.

**LGPD e segurança**
- Registro de acesso (quem abriu, assumiu, exportou ou apagou cada conversa).
- Cópia dos dados para o titular e exclusão definitiva a pedido.
- Prazo de guarda configurável, anexos protegidos por login e setor.
- Backup diário criptografado do banco e dos anexos.
- Cabeçalhos de segurança (CSP, HSTS), proteção contra XSS e SQL injection, webhooks com assinatura conferida.

## Prints

Todos os prints usam **dados de demonstração** (nomes e telefones inventados).

| Dados do atendimento (resumo da IA, etiquetas, contato) | Métricas |
|---|---|
| ![Gaveta de dados com o resumo da IA](docs/prints/dados-do-atendimento.png) | ![Página de métricas](docs/prints/metricas.png) |

![Painel no tema escuro, conversa ainda com a IA](docs/prints/tema-escuro.png)

## Tecnologias

| Parte | O que foi usado |
|---|---|
| Servidor | Node.js 22, Express 5, Server-Sent Events (painel ao vivo) |
| Banco de dados | PostgreSQL 17 com Prisma ORM (migrações versionadas) |
| IA | Google Gemini (`@google/genai`), com resposta em JSON e modelo reserva |
| WhatsApp | API oficial da Meta (Cloud API), Twilio (sandbox) e Baileys (WhatsApp Web, para testes) |
| Painel | HTML, CSS e JavaScript puros (sem framework) |
| Login | JWT em cookie httpOnly e senhas com bcrypt |
| Relatórios | ExcelJS (planilha com gráficos) e CSV |
| Testes | `node --test` (testes automáticos com banco de teste separado) |
| Produção | Docker Compose, Caddy (HTTPS automático) e scripts de backup e restauração |

## Como funciona (resumo)

```
WhatsApp ──► webhook (Meta / Twilio / Baileys) ──► regras de urgência ──► IA de triagem
                                                                            │
                         painel da atendente ◄── fila do setor ◄── resumo + dados coletados
```

- `src/` servidor: rotas da API (`src/rotas/`), IA (`ia.js`), regras de urgência (`regras.js`),
  provedores de WhatsApp, LGPD e métricas.
- `public/` painel das atendentes, página de métricas, configurações e um **simulador de WhatsApp**
  para testar sem número real.
- `prisma/` modelo do banco e migrações. `test/` testes automáticos. `scripts/` demonstração, backup e utilitários.

## Rodar no seu computador

Precisa de **Node.js 22** e **Docker** (para o banco).

```bash
npm install
cp .env.example .env        # preencha JWT_SEGREDO; GEMINI_API_KEY é opcional
npm run db:subir            # liga o PostgreSQL no Docker (porta 5433)
npm run db:migrar           # cria as tabelas
npm run db:seed             # cria setores e contas de exemplo
npm run dev                 # painel em http://localhost:3000
```

- Sem `GEMINI_API_KEY` a IA roda em **modo falso** (respostas fixas), útil para testar o fluxo.
- Com `SIMULADOR="1"` no `.env`, o simulador fica em `http://localhost:3000/simulador.html`:
  você escreve como se fosse o paciente e vê a conversa chegar no painel.
- `npm run demo` enche o banco local com ~130 conversas inventadas (é o que aparece nos prints).
- `npm test` roda os testes automáticos num banco separado.

O passo a passo completo (WhatsApp da Meta, Twilio, colocar no ar com HTTPS) está no [GUIA.md](GUIA.md)
e em [docs/DEPLOY.md](docs/DEPLOY.md).

## Situação do projeto

Funciona de ponta a ponta e já rodou num servidor de teste (VM Ubuntu com Docker e HTTPS), com
dados falsos. Para uso real com pacientes faltam passos fora do código: verificação da empresa na Meta,
plano pago do Gemini (por causa da LGPD) e definição do prazo de guarda com o jurídico da clínica.

## Autor

Feito por **Danilo Martins** ([@Danilo-MartinsM](https://github.com/Danilo-MartinsM)) enquanto estuda
desenvolvimento web full stack.
