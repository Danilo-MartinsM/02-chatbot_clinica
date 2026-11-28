// ============================================================
// server.js — o PONTO DE PARTIDA do servidor (a "cozinha").
// Aqui só ligamos as peças; cada assunto mora no seu arquivo:
//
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
import express from "express";
import cookieParser from "cookie-parser";
import { rotasAuth, exigirLogin } from "./auth.js";
import { rotasAtendimentos } from "./rotas/atendimentos.js";
import { rotasWhatsapp } from "./whatsapp.js";
import { rotasTwilio } from "./twilio.js";
import { provedor, envioLigado } from "./envio.js";
import { rotasSimulador } from "./simulador.js";
import { rotaEventos } from "./eventos.js";
import { iaLigada } from "./ia.js";

if (!process.env.JWT_SEGREDO) {
  console.error("Falta o JWT_SEGREDO no arquivo .env (copie o .env.example).");
  process.exit(1);
}

const app = express();

// MIDDLEWARES = funções que rodam em TODO pedido, antes das rotas.
// express.json lê o corpo em JSON e coloca em req.body.
// O "verify" guarda também o corpo cru: precisamos dele para conferir
// a assinatura da Meta (whatsapp.js).
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    },
  })
);
// A Twilio manda os avisos como FORMULÁRIO (não JSON): isto lê e coloca em req.body
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser()); // lê os cookies e coloca em req.cookies

// Arquivos do painel (HTML, CSS, JS do navegador) ficam na pasta public/
app.use(express.static("public"));

// ---------- Rotas ----------
app.use("/api", rotasAuth); // /api/login, /api/logout, /api/eu
app.use("/api/atendimentos", exigirLogin, rotasAtendimentos);
app.get("/api/eventos", exigirLogin, rotaEventos);
app.use("/api/simulador", exigirLogin, rotasSimulador);
app.use("/webhook/whatsapp", rotasWhatsapp); // sem login: quem chama é a Meta
app.use("/webhook/twilio", rotasTwilio); // sem login: quem chama é a Twilio

// Se alguma rota der erro inesperado, respondemos 500 sem derrubar o servidor
app.use((erro, _req, res, _next) => {
  console.error(erro);
  res.status(500).json({ erro: "Erro interno." });
});

const porta = Number(process.env.PORT) || 3000;
app.listen(porta, () => {
  console.log(`Painel: http://localhost:${porta}`);
  console.log(`Simulador de WhatsApp: http://localhost:${porta}/simulador.html`);
  console.log(`IA (Gemini): ${iaLigada ? "ligada" : "MODO FALSO (sem GEMINI_API_KEY)"}`);
  console.log(`WhatsApp (${provedor}): ${envioLigado ? "ligado" : "desligado (só simulador)"}`);
});
