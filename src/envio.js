// ============================================================
// envio.js — escolhe POR ONDE as mensagens saem: Meta, Twilio ou WhatsApp Web (teste).
//
// O conversa.js só chama enviarTexto(...) / enviarAnexo(...) e não precisa saber
// qual está ligado. Isso é um "adaptador": a mesma "tomada" para aparelhos diferentes.
// Trocar: WHATSAPP_PROVEDOR="meta", "twilio" ou "web" no .env (e reiniciar o servidor).
// ============================================================
import { enviarTexto as enviarPelaMeta, enviarAnexoMeta, reagirMeta, whatsappLigado } from "./whatsapp.js";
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

const web = () => import("./whatsapp-web.js"); // só carrega o WhatsApp Web quando ele está ligado

// opcoes.respondeA = idExterno da mensagem citada (a resposta aparece "em cima" dela no WhatsApp)
export function enviarTexto(phoneNumberIdDoSetor, telefone, texto, opcoes = {}) {
  if (provedor === "web") return web().then((w) => w.enviarTextoWeb(telefone, texto, opcoes));
  if (provedor === "twilio") return enviarTextoTwilio(telefone, texto);
  return enviarPelaMeta(phoneNumberIdDoSetor, telefone, texto, opcoes);
}

// anexo: { buffer, mime, nome, tipo, legenda, respondeA }
export function enviarAnexo(phoneNumberIdDoSetor, telefone, anexo) {
  if (provedor === "web") return web().then((w) => w.enviarAnexoWeb(telefone, anexo));
  if (provedor === "twilio") {
    return Promise.resolve({ statusEntrega: "FALHOU", erroEntrega: "A Twilio não envia arquivos neste sistema." });
  }
  return enviarAnexoMeta(phoneNumberIdDoSetor, telefone, anexo);
}

// ---------- Ações sobre uma mensagem que JÁ está no WhatsApp ----------
// Todas devolvem { ok: true } ou { ok: false, erro: "motivo" }.
const naoSuporta = (acao) => Promise.resolve({ ok: false, erro: `O WhatsApp ligado não permite ${acao}.` });

// Reagir com emoji ("" = tirar a reação)
export function reagir(phoneNumberIdDoSetor, telefone, idExterno, emoji) {
  if (!recursos.reagir) return naoSuporta("reagir");
  if (provedor === "web") return web().then((w) => w.reagirWeb(idExterno, emoji));
  return reagirMeta(phoneNumberIdDoSetor, telefone, idExterno, emoji);
}

// Editar o texto (só WhatsApp Web; a API oficial não permite)
export function editar(idExterno, texto) {
  if (!recursos.editar) return naoSuporta("editar");
  return web().then((w) => w.editarWeb(idExterno, texto));
}

// Apagar para todos (só WhatsApp Web; a API oficial não permite)
export function apagar(idExterno) {
  if (!recursos.apagar) return naoSuporta("apagar");
  return web().then((w) => w.apagarWeb(idExterno));
}
