// ============================================================
// server.js — o PONTO DE PARTIDA do servidor (a "cozinha").
// Ele só LIGA o app (montado no app.js). Cada assunto mora no seu arquivo:
//
//   app.js                 → junta middlewares e rotas
//   auth.js                → login, logout, "quem sou eu"
//   rotas/atendimentos.js  → as rotas do painel
//   whatsapp.js            → webhook da Meta + envio
//   twilio.js              → webhook da Twilio + envio (alternativa à Meta)
//   envio.js               → escolhe Meta ou Twilio (WHATSAPP_PROVEDOR no .env)
//   simulador.js           → WhatsApp de mentira para testes
//   conversa.js            → o fluxo de cada mensagem
//   ia.js                  → a triagem com o Gemini
//   eventos.js             → tempo real (avisar o painel)
//
// Rodar:  npm run dev   (reinicia sozinho quando você salva um arquivo)
// ============================================================
import { exigirConfiguracaoValida } from "./config.js";
import { prisma } from "./db.js";

// 1º confere o .env; só depois carrega o resto (que já usa as configurações)
exigirConfiguracaoValida();
const { app, simuladorLigado } = await import("./app.js");
const { provedor, envioLigado } = await import("./envio.js");
const { iaLigada } = await import("./ia.js");
const { agendarLimpeza } = await import("./lgpd.js");

if (provedor === "web") {
  const setor = await prisma.setor.findUnique({ where: { id: Number(process.env.WHATSAPP_TESTE_SETOR_ID) } });
  if (!setor) throw new Error("WHATSAPP_TESTE_SETOR_ID não corresponde a um setor cadastrado.");
}

const porta = Number(process.env.PORT) || 3000;
await new Promise((resolve, reject) => {
app.listen(porta, (erro) => {
  if (erro) return reject(erro);
  console.log(`Painel: http://localhost:${porta}`);
  if (agendarLimpeza()) {
    console.log(`LGPD: conversas encerradas há mais de ${process.env.DIAS_GUARDA} dias são apagadas sozinhas`);
  }
  if (simuladorLigado) console.log(`Simulador de WhatsApp: http://localhost:${porta}/simulador.html`);
  console.log(`IA (Gemini): ${iaLigada ? "ligada" : "MODO FALSO (sem GEMINI_API_KEY)"}`);
  console.log(`WhatsApp (${provedor}): ${provedor === "web" ? "iniciando; aguarde a confirmação de conexão" : envioLigado ? "ligado" : "desligado (só simulador)"}`);
  resolve();
});
}).catch(async (erro) => {
  console.error(erro.code === "EADDRINUSE"
    ? `A porta ${porta} já está ocupada por outro servidor. Pare a instância anterior ou altere WHATSAPP_TESTE_PORT. O WhatsApp deste processo não será conectado.`
    : `Não foi possível abrir o painel: ${erro.message}`);
  await prisma.$disconnect();
  process.exit(1);
});

if (provedor === "web") {
  const { iniciarWhatsappWeb } = await import("./whatsapp-web.js");
  const { receberMensagemDoContato } = await import("./conversa.js");
  iniciarWhatsappWeb(receberMensagemDoContato).catch(async (erro) => {
    console.error("Não foi possível iniciar o WhatsApp de teste:", erro.message);
    if (provedor === "web") {
      const { pararWhatsappWeb } = await import("./whatsapp-web.js");
      await pararWhatsappWeb().catch(() => {});
    }
    await prisma.$disconnect();
    process.exit(1);
  });
}

// Desligar com calma (Ctrl+C ou o Docker parando o container):
// fecha a conexão com o banco antes de sair.
for (const sinal of ["SIGINT", "SIGTERM"]) {
  process.on(sinal, async () => {
    if (provedor === "web") {
      const { pararWhatsappWeb } = await import("./whatsapp-web.js");
      await pararWhatsappWeb().catch(() => {});
    }
    await prisma.$disconnect();
    process.exit(0);
  });
}
