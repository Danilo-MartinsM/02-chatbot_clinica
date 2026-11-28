// ============================================================
// envio.js — escolhe POR ONDE as mensagens saem: Meta ou Twilio.
//
// O conversa.js só chama enviarTexto(...) e não precisa saber qual está ligado.
// Isso é um "adaptador": a mesma "tomada" para dois aparelhos diferentes.
// Trocar: WHATSAPP_PROVEDOR="meta" ou "twilio" no .env (e reiniciar o servidor).
// ============================================================
import { enviarTexto as enviarPelaMeta, whatsappLigado } from "./whatsapp.js";
import { enviarTextoTwilio, twilioLigado } from "./twilio.js";

export const provedor = (process.env.WHATSAPP_PROVEDOR || "meta").toLowerCase();

export const envioLigado = provedor === "web" ? true : provedor === "twilio" ? twilioLigado : whatsappLigado;

export function enviarTexto(phoneNumberIdDoSetor, telefone, texto) {
  if (provedor === "web") return import("./whatsapp-web.js").then((web) => web.enviarTextoWeb(telefone, texto));
  if (provedor === "twilio") return enviarTextoTwilio(telefone, texto);
  return enviarPelaMeta(phoneNumberIdDoSetor, telefone, texto);
}
