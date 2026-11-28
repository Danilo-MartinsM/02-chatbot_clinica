// ============================================================
// app.js — MONTA o servidor (middlewares + rotas), mas NÃO liga.
// Quem liga é o server.js (app.listen). Separar assim deixa os
// testes automáticos (pasta test/) usarem o mesmo app numa porta própria.
// ============================================================
import express from "express";
import cookieParser from "cookie-parser";
import { rotasAuth, exigirLogin } from "./auth.js";
import { rotasAtendimentos } from "./rotas/atendimentos.js";
import { rotasWhatsapp } from "./whatsapp.js";
import { rotasTwilio } from "./twilio.js";
import { rotasSimulador } from "./simulador.js";
import { rotaEventos } from "./eventos.js";

if (!process.env.JWT_SEGREDO) {
  console.error("Falta o JWT_SEGREDO no arquivo .env (copie o .env.example).");
  process.exit(1);
}

export const app = express();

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
