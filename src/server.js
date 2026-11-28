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
import { app } from "./app.js";
import { provedor, envioLigado } from "./envio.js";
import { iaLigada } from "./ia.js";

const porta = Number(process.env.PORT) || 3000;
app.listen(porta, () => {
  console.log(`Painel: http://localhost:${porta}`);
  console.log(`Simulador de WhatsApp: http://localhost:${porta}/simulador.html`);
  console.log(`IA (Gemini): ${iaLigada ? "ligada" : "MODO FALSO (sem GEMINI_API_KEY)"}`);
  console.log(`WhatsApp (${provedor}): ${envioLigado ? "ligado" : "desligado (só simulador)"}`);
});
