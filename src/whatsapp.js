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
import { receberMensagemDoContato, atualizarStatusEntrega } from "./conversa.js";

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
        // Por enquanto só lemos TEXTO. Áudio, foto etc. viram um aviso.
        const texto =
          msg.type === "text"
            ? msg.text.body
            : `[O contato enviou ${msg.type}; o sistema ainda só lê texto]`;

        receberMensagemDoContato({
          telefone: msg.from,
          texto,
          nomePerfil,
          phoneNumberId,
          idExterno: msg.id,
        }).catch((erro) => console.error("Erro ao processar mensagem do WhatsApp:", erro));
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
export async function enviarTexto(phoneNumberIdDoSetor, telefone, texto) {
  // Se o setor ainda não tem o ID guardado, usa o do .env
  const phoneNumberId = phoneNumberIdDoSetor || process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!whatsappLigado || !phoneNumberId) {
    console.log(`[WhatsApp desligado] Para ${telefone}: ${texto}`);
    return null;
  }

  const resposta = await fetch(`https://graph.facebook.com/${VERSAO}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: telefone,
      type: "text",
      text: { body: texto },
    }),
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
