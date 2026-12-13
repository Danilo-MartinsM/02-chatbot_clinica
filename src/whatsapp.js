// ============================================================
// whatsapp.js — conversa com a API oficial do WhatsApp (Meta / Cloud API).
//
// Dois sentidos:
//   CHEGANDO: a Meta chama o nosso WEBHOOK (POST /webhook/whatsapp)
//             sempre que alguém manda mensagem para o número da clínica.
//   SAINDO:   nós chamamos a API da Meta para enviar a resposta.
//
// Webhook = "me avise quando acontecer". Em vez de perguntar à Meta toda hora
// "chegou mensagem?", damos a ela um endereço e ela nos chama.
// ============================================================
import { Router } from "express";
import crypto from "node:crypto";
import { receberMensagemDoContato, atualizarStatusEntrega, reacaoDoContato } from "./conversa.js";

const TOKEN = process.env.WHATSAPP_TOKEN;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;
const APP_SECRET = process.env.WHATSAPP_APP_SECRET;
const VERSAO = process.env.WHATSAPP_API_VERSAO || "v21.0";

export const whatsappLigado = Boolean(TOKEN);

export const rotasWhatsapp = Router();

// ---------- 1. Verificação (GET) ----------
// Quando você cadastra o webhook no painel da Meta, ela faz um GET com
// uma senha (verify_token) e um número (challenge). Se a senha bater,
// devolvemos o número e ela sabe que o servidor é nosso.
rotasWhatsapp.get("/", (req, res) => {
  const modo = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const desafio = req.query["hub.challenge"];

  if (modo === "subscribe" && VERIFY_TOKEN && token === VERIFY_TOKEN) {
    return res.status(200).send(desafio);
  }
  res.sendStatus(403); // senha errada: proibido
});

// ---------- 2. Mensagem chegando (POST) ----------
rotasWhatsapp.post("/", (req, res) => {
  // Segurança: confere a assinatura. A Meta assina cada aviso com a
  // "chave secreta do app". Sem isso, qualquer um poderia fingir ser a Meta.
  // Sem a chave secreta, só aceitamos fora de produção (para testes locais)
  if (APP_SECRET ? !assinaturaValida(req) : process.env.NODE_ENV === "production") {
    return res.sendStatus(401);
  }

  // Respondemos 200 NA HORA. Se demorarmos (a IA leva alguns segundos),
  // a Meta acha que falhou e manda o mesmo aviso de novo.
  res.sendStatus(200);

  // O aviso da Meta é um JSON bem "aninhado". Percorremos tudo com cuidado.
  for (const entrada of req.body?.entry ?? []) {
    for (const mudanca of entrada.changes ?? []) {
      const valor = mudanca.value ?? {};
      const phoneNumberId = valor.metadata?.phone_number_id;
      const nomePerfil = valor.contacts?.[0]?.profile?.name;

      for (const msg of valor.messages ?? []) {
        receberDaMeta(msg, { nomePerfil, phoneNumberId }).catch((erro) =>
          console.error("Erro ao processar mensagem do WhatsApp:", erro)
        );
      }
      // valor.statuses = avisos sobre as mensagens que NÓS enviamos.
      // A Meta aceita o envio na hora, mas "entregue", "lida" ou "falhou" só chegam
      // depois, por aqui. Guardamos na mensagem para o painel mostrar (✓, ✓✓, ⚠).
      for (const status of valor.statuses ?? []) {
        const erro = status.errors?.[0];
        if (status.status === "failed") {
          console.error(
            `[WhatsApp] Falha ao entregar para ${status.recipient_id}: ${erro?.code} ${erro?.title}`
          );
        }
        atualizarStatusEntrega(status.id, status.status, erro && `${erro.code} ${erro.title}`).catch(
          (e) => console.error("Erro ao atualizar status de entrega:", e)
        );
      }
    }
  }
});

// Tipos de mídia que a Meta manda (o nome do campo é o próprio tipo: msg.image, msg.audio...)
const TIPOS_MIDIA = ["image", "audio", "video", "document", "sticker"];

// Uma mensagem que chegou: texto ou mídia
async function receberDaMeta(msg, { nomePerfil, phoneNumberId }) {
  // context.id = o contato respondeu "citando" uma mensagem nossa
  const base = { telefone: msg.from, nomePerfil, phoneNumberId, idExterno: msg.id, respondeA: msg.context?.id };

  // Reação (👍 ❤️...) a uma mensagem: não é mensagem nova, é um "enfeite" numa que já existe
  if (msg.type === "reaction") {
    return reacaoDoContato({ idExterno: msg.reaction.message_id, emoji: msg.reaction.emoji ?? "" });
  }
  if (msg.type === "text") {
    return receberMensagemDoContato({ ...base, texto: msg.text.body });
  }
  if (TIPOS_MIDIA.includes(msg.type)) {
    const midia = msg[msg.type]; // { id, mime_type, caption?, filename? }
    try {
      const buffer = await baixarMidiaMeta(midia.id);
      return receberMensagemDoContato({
        ...base,
        texto: midia.caption ?? "",
        anexo: { buffer, mime: midia.mime_type, nome: midia.filename },
      });
    } catch (erro) {
      console.error("Não foi possível baixar a mídia da Meta:", erro.message);
      return receberMensagemDoContato({ ...base, texto: `[O contato enviou ${msg.type}, mas o arquivo não pôde ser baixado]` });
    }
  }
  // Localização, contato, botão... ainda não: vira um aviso para a atendente
  return receberMensagemDoContato({ ...base, texto: `[O contato enviou ${msg.type}; o sistema ainda não mostra esse tipo]` });
}

// A Meta não manda o arquivo no aviso: manda só um ID. Com ele, pedimos o
// endereço (válido por 5 minutos) e baixamos — sempre com o token.
async function baixarMidiaMeta(idMidia) {
  const cabecalho = { Authorization: `Bearer ${TOKEN}` };
  const info = await fetch(`https://graph.facebook.com/${VERSAO}/${idMidia}`, { headers: cabecalho });
  if (!info.ok) throw new Error(`Meta respondeu ${info.status} ao pedir a mídia.`);
  const { url } = await info.json();
  const arquivo = await fetch(url, { headers: cabecalho });
  if (!arquivo.ok) throw new Error(`Meta respondeu ${arquivo.status} ao baixar a mídia.`);
  return Buffer.from(await arquivo.arrayBuffer());
}

// Compara a assinatura enviada pela Meta com a que nós calculamos.
function assinaturaValida(req) {
  const recebida = req.get("x-hub-signature-256") ?? "";
  const calculada =
    "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(req.rawBody ?? "").digest("hex");
  // timingSafeEqual compara sem "vazar" pelo tempo quantos caracteres batem
  return (
    recebida.length === calculada.length &&
    crypto.timingSafeEqual(Buffer.from(recebida), Buffer.from(calculada))
  );
}

// ---------- 3. Enviar uma mensagem (saindo) ----------
// Atenção: pelas regras do WhatsApp, só podemos responder livremente até
// 24 h depois da última mensagem do contato (a "janela de 24 h").
//
// Devolve o que aconteceu, para guardarmos na mensagem:
//   { idExterno: "wamid...", statusEntrega: "ENVIADA" }        → a Meta aceitou
//   { statusEntrega: "FALHOU", erroEntrega: "131030 ..." }      → a Meta recusou na hora
//   null                                                        → WhatsApp desligado
export async function enviarTexto(phoneNumberIdDoSetor, telefone, texto, opcoes = {}) {
  // Se o setor ainda não tem o ID guardado, usa o do .env
  const phoneNumberId = phoneNumberIdDoSetor || process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!whatsappLigado || !phoneNumberId) {
    console.log(`[WhatsApp desligado] Para ${telefone}: ${texto}`);
    return null;
  }

  return mandarParaMeta(phoneNumberId, { to: telefone, type: "text", text: { body: texto }, ...contexto(opcoes.respondeA) });
}

// "context" = responder citando uma mensagem (só se ela tem um ID da Meta, que começa com "wamid.")
function contexto(respondeA) {
  return respondeA?.startsWith("wamid.") ? { context: { message_id: respondeA } } : {};
}

// Reagir a uma mensagem (emoji "" tira a reação)
export async function reagirMeta(phoneNumberIdDoSetor, telefone, idExterno, emoji) {
  const phoneNumberId = phoneNumberIdDoSetor || process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!whatsappLigado || !phoneNumberId) return { ok: false, erro: "WhatsApp desligado." };
  const r = await mandarParaMeta(phoneNumberId, {
    to: telefone,
    type: "reaction",
    reaction: { message_id: idExterno, emoji },
  });
  return r.statusEntrega === "FALHOU" ? { ok: false, erro: r.erroEntrega } : { ok: true };
}

// Manda qualquer tipo de mensagem (texto, imagem, áudio...) e traduz a resposta
async function mandarParaMeta(phoneNumberId, mensagem) {
  const resposta = await fetch(`https://graph.facebook.com/${VERSAO}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...mensagem }),
  });

  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    // Ex.: número não cadastrado no modo de teste, token vencido...
    const erro = corpo.error ?? {};
    console.error("Erro ao enviar pelo WhatsApp:", resposta.status, JSON.stringify(corpo));
    return { statusEntrega: "FALHOU", erroEntrega: `${erro.code ?? resposta.status} ${erro.message ?? ""}`.trim() };
  }
  return { idExterno: corpo.messages?.[0]?.id ?? null, statusEntrega: "ENVIADA" };
}

// ---------- 4. Enviar um ARQUIVO (foto, áudio, documento...) ----------
// Dois passos: (1) sobe o arquivo para a Meta e recebe um ID; (2) manda a mensagem com esse ID.
const TIPO_NA_META = { IMAGEM: "image", AUDIO: "audio", VIDEO: "video", DOCUMENTO: "document", FIGURINHA: "sticker" };

// Envia um arquivo (foto, áudio, vídeo, documento) pela Meta. Primeiro sobe o arquivo para a Meta
// (ela devolve um id) e depois manda a mensagem apontando para esse id.
export async function enviarAnexoMeta(phoneNumberIdDoSetor, telefone, { buffer, mime, nome, tipo, legenda, respondeA }) {
  const phoneNumberId = phoneNumberIdDoSetor || process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!whatsappLigado || !phoneNumberId) {
    console.log(`[WhatsApp desligado] Para ${telefone}: arquivo ${nome}`);
    return null;
  }

  // (1) Upload: um "formulário com arquivo" (multipart). FormData e Blob já vêm no Node.
  const formulario = new FormData();
  formulario.set("messaging_product", "whatsapp");
  formulario.set("type", mime);
  formulario.set("file", new Blob([buffer], { type: mime }), nome);
  const envio = await fetch(`https://graph.facebook.com/${VERSAO}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: formulario,
  });
  const subiu = await envio.json().catch(() => ({}));
  if (!envio.ok || !subiu.id) {
    const erro = subiu.error ?? {};
    console.error("Erro ao subir arquivo para a Meta:", envio.status, JSON.stringify(subiu));
    return { statusEntrega: "FALHOU", erroEntrega: `${erro.code ?? envio.status} ${erro.message ?? "falha no upload"}`.trim() };
  }

  // (2) A mensagem. Áudio e figurinha não aceitam legenda; documento leva o nome do arquivo.
  const tipoMeta = TIPO_NA_META[tipo] ?? "document";
  const conteudo = { id: subiu.id };
  if (legenda && !["audio", "sticker"].includes(tipoMeta)) conteudo.caption = legenda;
  if (tipoMeta === "document") conteudo.filename = nome;
  return mandarParaMeta(phoneNumberId, { to: telefone, type: tipoMeta, [tipoMeta]: conteudo, ...contexto(respondeA) });
}
