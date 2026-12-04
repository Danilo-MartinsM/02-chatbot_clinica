// ============================================================
// envio.js — escolhe POR ONDE as mensagens saem: Meta, Twilio ou WhatsApp Web (teste).
//
// O conversa.js só chama enviarTexto(...) / enviarAnexo(...) e não precisa saber
// qual está ligado. Isso é um "adaptador": a mesma "tomada" para aparelhos diferentes.
// Trocar: WHATSAPP_PROVEDOR="meta", "twilio" ou "web" no .env (e reiniciar o servidor).
// ============================================================
import { enviarTexto as enviarPelaMeta, enviarAnexoMeta, whatsappLigado } from "./whatsapp.js";
import { enviarTextoTwilio, twilioLigado } from "./twilio.js";

export const provedor = (process.env.WHATSAPP_PROVEDOR || "meta").toLowerCase();

export const envioLigado = provedor === "web" ? true : provedor === "twilio" ? twilioLigado : whatsappLigado;

// O que CADA provedor consegue fazer. O painel usa isto para mostrar só os botões
// que funcionam de verdade (ex.: a API oficial da Meta não deixa editar nem apagar
// uma mensagem já enviada; o WhatsApp Web deixa).
const RECURSOS = {
  meta: { anexos: true, reagir: true, responder: true, editar: false, apagar: false, fotoPerfil: false },
  web: { anexos: true, reagir: true, responder: true, editar: true, apagar: true, fotoPerfil: true },
  // A Twilio precisaria de um endereço público para cada arquivo: não ligamos isso
  twilio: { anexos: false, reagir: false, responder: false, editar: false, apagar: false, fotoPerfil: false },
};
export const recursos = RECURSOS[provedor] ?? RECURSOS.meta;

export function enviarTexto(phoneNumberIdDoSetor, telefone, texto) {
  if (provedor === "web") return import("./whatsapp-web.js").then((web) => web.enviarTextoWeb(telefone, texto));
  if (provedor === "twilio") return enviarTextoTwilio(telefone, texto);
  return enviarPelaMeta(phoneNumberIdDoSetor, telefone, texto);
}

// anexo: { buffer, mime, nome, tipo, legenda }
export function enviarAnexo(phoneNumberIdDoSetor, telefone, anexo) {
  if (provedor === "web") return import("./whatsapp-web.js").then((web) => web.enviarAnexoWeb(telefone, anexo));
  if (provedor === "twilio") {
    return Promise.resolve({ statusEntrega: "FALHOU", erroEntrega: "A Twilio não envia arquivos neste sistema." });
  }
  return enviarAnexoMeta(phoneNumberIdDoSetor, telefone, anexo);
}
