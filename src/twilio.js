// ============================================================
// twilio.js — WhatsApp pela TWILIO (alternativa à Meta direta).
//
// A Twilio revende a API OFICIAL do WhatsApp. Para testes, ela tem um
// "sandbox": um número dela, já verificado, onde você entra mandando
// um código ("join palavra-palavra") do seu celular. Assim dá para testar
// sem CNPJ e sem a verificação da empresa na Meta.
//
// Mesmo fluxo da Meta, só muda o "formato" dos avisos:
//   CHEGANDO: a Twilio chama POST /webhook/twilio (formulário, não JSON)
//   STATUS:   a Twilio chama POST /webhook/twilio/status (entregue, lida, falhou)
//   SAINDO:   nós chamamos a API REST da Twilio
//
// Ligar: no .env, WHATSAPP_PROVEDOR="twilio" + as variáveis TWILIO_* (veja o GUIA.md).
// ============================================================
import { Router } from "express";
import crypto from "node:crypto";
import { receberMensagemDoContato, atualizarStatusEntrega } from "./conversa.js";

const SID = process.env.TWILIO_ACCOUNT_SID;
const AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN;
// Número do sandbox da Twilio (o "da clínica" no teste), ex.: +14155238886
// Aceita escrito de qualquer jeito ("+1 737 221 2163") e guarda só "+17372212163"
const NUMERO = process.env.TWILIO_WHATSAPP_NUMERO
  ? "+" + process.env.TWILIO_WHATSAPP_NUMERO.replace(/\D/g, "")
  : "";
// Endereço público do servidor (o do túnel), ex.: https://xxx.trycloudflare.com
// Usado para pedir os avisos de status e para conferir a assinatura.
const URL_PUBLICA = (process.env.TWILIO_URL_PUBLICA || "").replace(/\/$/, "");

export const twilioLigado = Boolean(SID && AUTH_TOKEN && NUMERO);

export const rotasTwilio = Router();

// A Twilio escreve os números como "whatsapp:+558599999999".
// No banco guardamos só os dígitos, igual à Meta: "558599999999".
const soDigitos = (numero) => String(numero ?? "").replace(/\D/g, "");

// ---------- 1. Mensagem chegando ----------
rotasTwilio.post("/", (req, res) => {
  if (!assinaturaValida(req)) return res.sendStatus(403);

  // Resposta vazia em "TwiML" (o XML da Twilio) = "recebi, não responda nada agora".
  // A resposta de verdade vai depois, pela API, quando a IA terminar.
  res.type("text/xml").send("<Response></Response>");

  const dados = req.body; // o express.urlencoded (server.js) transforma o formulário em objeto
  receberDaTwilio(dados).catch((erro) => console.error("Erro ao processar mensagem da Twilio:", erro));
});

// Texto e, se tiver, a 1ª mídia (a Twilio manda o ENDEREÇO do arquivo, que baixamos com a senha da conta)
async function receberDaTwilio(dados) {
  const base = {
    telefone: soDigitos(dados.WaId || dados.From),
    nomePerfil: dados.ProfileName,
    idExterno: dados.MessageSid, // evita processar a mesma mensagem duas vezes
  };
  const texto = dados.Body?.trim() ?? "";
  if (Number(dados.NumMedia ?? 0) > 0 && dados.MediaUrl0) {
    try {
      // Só baixamos arquivos dos servidores da PRÓPRIA Twilio. Sem esta conferência, um aviso
      // poderia apontar para qualquer endereço (até da rede interna do servidor) e o nosso
      // servidor iria buscá-lo mandando a senha da conta junto.
      if (!enderecoDaTwilio(dados.MediaUrl0)) throw new Error("endereço de mídia fora da Twilio");
      const resposta = await fetch(dados.MediaUrl0, {
        headers: { Authorization: "Basic " + Buffer.from(`${SID}:${AUTH_TOKEN}`).toString("base64") },
      });
      if (!resposta.ok) throw new Error(`Twilio respondeu ${resposta.status}`);
      const buffer = Buffer.from(await resposta.arrayBuffer());
      return receberMensagemDoContato({ ...base, texto, anexo: { buffer, mime: dados.MediaContentType0 } });
    } catch (erro) {
      console.error("Não foi possível baixar a mídia da Twilio:", erro.message);
      return receberMensagemDoContato({ ...base, texto: `[O contato enviou uma mídia que não pôde ser baixada] ${texto}`.trim() });
    }
  }
  return receberMensagemDoContato({ ...base, texto: texto || "[mensagem vazia]" });
}

// true se o endereço é https e de um servidor da Twilio (ex.: https://api.twilio.com/2010-04-01/...)
export function enderecoDaTwilio(endereco) {
  try {
    const url = new URL(endereco);
    return url.protocol === "https:" && (url.hostname === "api.twilio.com" || url.hostname.endsWith(".twilio.com"));
  } catch {
    return false; // nem é um endereço válido
  }
}

// ---------- 2. Avisos de status (enviada, entregue, lida, falhou) ----------
// Mesmo nome de status do nosso sistema, só que no "idioma" da Twilio
const STATUS_TWILIO = {
  sent: "sent",
  delivered: "delivered",
  read: "read",
  failed: "failed",
  undelivered: "failed",
};

// POST /webhook/twilio/status — a Twilio avisa "enviada / entregue / lida / falhou" de cada mensagem nossa
rotasTwilio.post("/status", (req, res) => {
  if (!assinaturaValida(req)) return res.sendStatus(403);
  res.sendStatus(204); // 204 = "ok, sem conteúdo"

  const { MessageSid, MessageStatus, ErrorCode, ErrorMessage } = req.body;
  const status = STATUS_TWILIO[MessageStatus];
  if (!status) return; // "queued", "sending"... ignoramos
  if (status === "failed") {
    console.error(`[Twilio] Falha ao entregar ${MessageSid}: ${ErrorCode} ${ErrorMessage ?? ""}`);
  }
  // Reaproveita a MESMA função usada pela Meta (conversa.js)
  atualizarStatusEntrega(
    MessageSid,
    status,
    ErrorCode && `${ErrorCode} ${ErrorMessage ?? "(veja o código em twilio.com/docs/api/errors)"}`
  ).catch((erro) => console.error("Erro ao atualizar status (Twilio):", erro));
});

// ---------- 3. Conferir que o aviso veio mesmo da Twilio ----------
// A Twilio assina cada aviso: HMAC-SHA1 (com o Auth Token) de
// "URL completa + cada campo do formulário em ordem alfabética (nome+valor)".
function assinaturaValida(req) {
  // Sem o Auth Token no .env, a "assinatura" seria calculada com uma chave VAZIA, que
  // qualquer pessoa consegue reproduzir. Então: sem Twilio configurada, nada entra por aqui.
  // (Revisão de segurança 13/12/2026: antes disso, dava para criar conversas falsas no painel.)
  // (lido do .env na hora, e não da constante, para o teste automático conseguir simular "sem token")
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) return false;
  const recebida = req.get("x-twilio-signature") ?? "";
  const texto = Object.keys(req.body ?? {})
    .sort()
    .reduce((acumulado, campo) => acumulado + campo + req.body[campo], urlCompleta(req));
  const calculada = crypto.createHmac("sha1", authToken).update(texto, "utf8").digest("base64");
  return (
    recebida.length === calculada.length &&
    crypto.timingSafeEqual(Buffer.from(recebida), Buffer.from(calculada))
  );
}

// A URL exatamente como a Twilio chamou. Atrás do túnel, o servidor recebe http,
// mas a Twilio chamou https: por isso usamos o cabeçalho X-Forwarded-Proto.
function urlCompleta(req) {
  const base =
    URL_PUBLICA || `${req.get("x-forwarded-proto") ?? req.protocol}://${req.get("host")}`;
  return base + req.originalUrl;
}

// ---------- 4. Enviar uma mensagem ----------
// Devolve no mesmo formato do whatsapp.js (Meta), para o conversa.js não
// precisar saber qual dos dois está ligado.
export async function enviarTextoTwilio(telefone, texto) {
  if (!twilioLigado) {
    console.log(`[Twilio desligada] Para ${telefone}: ${texto}`);
    return null;
  }

  const formulario = new URLSearchParams({
    From: `whatsapp:${NUMERO}`,
    To: `whatsapp:+${telefone}`,
    Body: texto,
  });
  // Pede à Twilio para avisar entregue/lida/falhou (só se soubermos o endereço público)
  if (URL_PUBLICA) formulario.set("StatusCallback", `${URL_PUBLICA}/webhook/twilio/status`);

  const resposta = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: "POST",
    headers: {
      // "Basic" = usuário:senha em base64 (aqui: Account SID : Auth Token)
      Authorization: "Basic " + Buffer.from(`${SID}:${AUTH_TOKEN}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: formulario,
  });

  const corpo = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    console.error("Erro ao enviar pela Twilio:", resposta.status, JSON.stringify(corpo));
    return {
      statusEntrega: "FALHOU",
      erroEntrega: `${corpo.code ?? resposta.status} ${corpo.message ?? ""}`.trim(),
    };
  }
  return { idExterno: corpo.sid ?? null, statusEntrega: "ENVIADA" };
}
