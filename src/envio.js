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

// "setor" = o NÚMERO da clínica por onde a mensagem sai (o setor de entrada da conversa).
// A Meta usa o ID do número (whatsappPhoneNumberId); o WhatsApp Web usa o id do setor,
// porque cada setor tem o seu WhatsApp conectado.
// opcoes.respondeA = idExterno da mensagem citada (a resposta aparece "em cima" dela no WhatsApp)
export function enviarTexto(setor, telefone, texto, opcoes = {}) {
  if (provedor === "web") return web().then((w) => w.enviarTextoWeb(setor.id, telefone, texto, opcoes));
  if (provedor === "twilio") return enviarTextoTwilio(telefone, texto);
  return enviarPelaMeta(setor.whatsappPhoneNumberId, telefone, texto, opcoes);
}

// anexo: { buffer, mime, nome, tipo, legenda, respondeA }
export function enviarAnexo(setor, telefone, anexo) {
  if (provedor === "web") return web().then((w) => w.enviarAnexoWeb(setor.id, telefone, anexo));
  if (provedor === "twilio") {
    return Promise.resolve({ statusEntrega: "FALHOU", erroEntrega: "A Twilio não envia arquivos neste sistema." });
  }
  return enviarAnexoMeta(setor.whatsappPhoneNumberId, telefone, anexo);
}

// ---------- Ações sobre uma mensagem que JÁ está no WhatsApp ----------
// Todas devolvem { ok: true } ou { ok: false, erro: "motivo" }.
const naoSuporta = (acao) => Promise.resolve({ ok: false, erro: `O WhatsApp ligado não permite ${acao}.` });

// Reagir com emoji ("" = tirar a reação)
export function reagir(setor, telefone, idExterno, emoji) {
  if (!recursos.reagir) return naoSuporta("reagir");
  if (provedor === "web") return web().then((w) => w.reagirWeb(setor.id, idExterno, emoji));
  return reagirMeta(setor.whatsappPhoneNumberId, telefone, idExterno, emoji);
}

// Editar o texto (só WhatsApp Web; a API oficial não permite)
export function editar(setor, idExterno, texto) {
  if (!recursos.editar) return naoSuporta("editar");
  return web().then((w) => w.editarWeb(setor.id, idExterno, texto));
}

// Apagar para todos (só WhatsApp Web; a API oficial não permite)
export function apagar(setor, idExterno) {
  if (!recursos.apagar) return naoSuporta("apagar");
  return web().then((w) => w.apagarWeb(setor.id, idExterno));
}
