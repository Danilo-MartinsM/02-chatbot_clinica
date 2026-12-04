// Adaptador experimental. Importado apenas quando WHATSAPP_PROVEDOR=web.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function localizarNavegador({ env = process.env, plataforma = process.platform, existe = existsSync, padrao } = {}) {
  const configurado = env.WHATSAPP_TESTE_BROWSER_PATH;
  if (configurado) {
    if (!existe(configurado)) throw new Error("WHATSAPP_TESTE_BROWSER_PATH não aponta para um navegador existente.");
    return configurado;
  }
  if (padrao && existe(padrao)) return padrao;
  if (plataforma === "win32") {
    const candidatos = [
      join(env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe")] : []),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      join(env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    const encontrado = candidatos.find(existe);
    if (encontrado) return encontrado;
  }
  throw new Error("Navegador não encontrado. Execute: npm run browser:whatsapp-web. Ou configure WHATSAPP_TESTE_BROWSER_PATH no arquivo local.");
}
// Tipos de mensagem do WhatsApp Web que o sistema aceita (texto + mídias)
const TIPOS_MIDIA_WEB = new Set(["image", "video", "audio", "ptt", "document", "sticker"]);

// MessageMedia: a "classe" da biblioteca para montar um arquivo a enviar (vem por parâmetro
// para os testes poderem usar uma de mentira)
// aoEvento: o que fazer quando o CONTATO reage, edita ou apaga uma mensagem, e quando
// uma mensagem nossa muda de situação (entregue, lida)
//   { reacao({ idExterno, emoji }), edicao({ idExterno, texto }), apagada({ idExterno }),
//     entrega({ idExterno, status }) }
export function criarAdaptadorWeb({ client, permitidos, receber, setorId, MessageMedia, aoEvento = {}, diagnosticar = (texto) => console.log(`[WhatsApp teste] ${texto}`) }) {
  let pronto = false;
  const destinos = new Map();
  client.on("ready", () => { pronto = true; console.log("WhatsApp de teste conectado."); });
  client.on("disconnected", (motivo) => {
    pronto = false;
    console.warn(`WhatsApp desconectado (${motivo || "motivo não informado"}).`);
    console.warn(motivo === "LOGOUT"
      ? "A sessão foi revogada. Pare com Ctrl+C, execute npm run reset:whatsapp-web e inicie novamente para escanear um novo QR Code."
      : "Reinicie o teste para reconectar.");
  });
  client.on("auth_failure", () => { pronto = false; console.error("Falha de autenticação do WhatsApp de teste."); });
  client.on("message", (msg) => {
    processar(msg).catch((erro) => console.error("Falha ao processar mensagem de teste:", erro.message));
  });
  // O contato reagiu (👍), editou ou apagou para todos. As nossas próprias ações (fromMe) a
  // gente já registrou ao fazer, então ignora o "eco".
  const falhou = (erro) => console.error("Falha ao processar evento do WhatsApp de teste:", erro.message);
  client.on("message_reaction", (reacao) => {
    if (reacao.id?.fromMe) return;
    aoEvento.reacao?.({ idExterno: `web:${reacao.msgId._serialized}`, emoji: reacao.reaction ?? "" })?.catch?.(falhou);
  });
  client.on("message_edit", (msg, textoNovo) => {
    if (msg.fromMe) return;
    aoEvento.edicao?.({ idExterno: `web:${msg.id._serialized}`, texto: String(textoNovo ?? "") })?.catch?.(falhou);
  });
  // "Tiques" das mensagens que NÓS enviamos: 1 = saiu (✓), 2 = chegou no celular (✓✓),
  // 3 = lida, 4 = áudio ouvido (✓✓ azul), -1 = erro. Traduzimos para o "idioma" da Meta,
  // que é o que o conversa.js entende (sent / delivered / read / failed).
  const ACK = { 1: "sent", 2: "delivered", 3: "read", 4: "read", [-1]: "failed" };
  client.on("message_ack", (msg, ack) => {
    if (!msg.fromMe || !ACK[ack]) return;
    aoEvento.entrega?.({ idExterno: `web:${msg.id._serialized}`, status: ACK[ack] })?.catch?.(falhou);
  });
  client.on("message_revoke_everyone", (depois) => {
    if (depois.fromMe) return;
    aoEvento.apagada?.({ idExterno: `web:${depois.id._serialized}` })?.catch?.(falhou);
  });

  // Acha a mensagem no WhatsApp pelo nosso idExterno ("web:..."), para reagir/editar/apagar
  async function acharNoWhatsapp(idExterno) {
    if (!pronto) throw new Error("WhatsApp de teste desconectado.");
    if (!String(idExterno ?? "").startsWith("web:")) throw new Error("Esta mensagem não passou pelo WhatsApp de teste.");
    const msg = await client.getMessageById(idExterno.slice(4));
    if (!msg) throw new Error("Mensagem não encontrada no WhatsApp.");
    return msg;
  }
  // Transforma uma ação em { ok } / { ok: false, erro }
  async function tentar(acao) {
    try {
      return (await acao()) === false ? { ok: false, erro: "O WhatsApp recusou (o prazo pode ter passado)." } : { ok: true };
    } catch (erro) {
      return { ok: false, erro: erro.message };
    }
  }
  // ID para citar ("responder"): o do WhatsApp, sem o "web:"
  const citacao = (respondeA) => (String(respondeA ?? "").startsWith("web:") ? { quotedMessageId: respondeA.slice(4) } : {});

  async function processar(msg) {
    if (!pronto) { diagnosticar("Mensagem ignorada: conexão ainda não está pronta."); return; }
    if (msg.fromMe) { diagnosticar("Mensagem ignorada: enviada pelo próprio número conectado. Use outro celular autorizado."); return; }
    if (!/@(c\.us|lid)$/.test(msg.from)) { diagnosticar("Mensagem ignorada: grupo, status ou canal."); return; }
    const ehMidia = msg.hasMedia && TIPOS_MIDIA_WEB.has(msg.type);
    if (!ehMidia && (msg.type !== "chat" || !msg.body?.trim())) {
      diagnosticar(`Mensagem ignorada: tipo "${msg.type}" ainda não é mostrado no painel.`);
      return;
    }
    let telefone = msg.from.endsWith("@c.us") ? msg.from.split("@")[0] : null;
    if (!telefone) {
      const pares = await client.getContactLidAndPhone([msg.from]);
      telefone = pares?.[0]?.pn?.split("@")[0];
    }
    if (!telefone) { diagnosticar("Mensagem ignorada: não foi possível resolver o número do remetente."); return; }
    const numeroMascarado = `***${telefone.slice(-4)} (${telefone.length} dígitos)`;
    if (!permitidos.has(telefone)) {
      diagnosticar(`Mensagem ignorada: remetente ${numeroMascarado} fora de WHATSAPP_TESTE_NUMEROS. Confira DDI, DDD e nono dígito no arquivo local e reinicie.`);
      return;
    }
    diagnosticar(`Texto recebido de ${numeroMascarado}; encaminhando ao setor ${setorId}.`);
    destinos.set(telefone, msg.from);
    let anexo;
    if (ehMidia) {
      // downloadMedia: { mimetype, data (o arquivo em base64), filename }
      const midia = await msg.downloadMedia();
      if (midia?.data) anexo = { buffer: Buffer.from(midia.data, "base64"), mime: midia.mimetype, nome: midia.filename };
      else diagnosticar("Não foi possível baixar a mídia (o celular pode ter apagado).");
    }
    // Respondeu "citando" uma mensagem? Guardamos qual
    let respondeA;
    if (msg.hasQuotedMsg) {
      const citada = await msg.getQuotedMessage().catch(() => null);
      if (citada?.id?._serialized) respondeA = `web:${citada.id._serialized}`;
    }
    // Perfil do WhatsApp: o nome (pushname) e uma função para buscar a foto, que o
    // conversa.js só chama se a foto que temos tiver mais de 1 dia
    const contato = await msg.getContact?.().catch(() => null);
    const buscarFoto = contato
      ? async () => {
          const url = await contato.getProfilePicUrl().catch(() => null); // null = sem foto ou privada
          if (!url) return null;
          const resposta = await fetch(url);
          if (!resposta.ok) return null;
          return { buffer: Buffer.from(await resposta.arrayBuffer()), mime: resposta.headers.get("content-type") || "image/jpeg" };
        }
      : undefined;
    // Numa mídia, o "body" é a legenda
    await receber({
      ...(contato?.pushname && { nomePerfil: contato.pushname }),
      ...(buscarFoto && { buscarFoto }),
      telefone,
      texto: anexo ? msg.body ?? "" : msg.body || "[mídia que não pôde ser baixada]",
      ...(anexo && { anexo }), // só manda o campo quando tem anexo
      ...(respondeA && { respondeA }),
      setorId,
      idExterno: `web:${msg.id._serialized}`,
    });
    diagnosticar("Processamento concluído; atendimento disponível no painel.");
  }

  return {
    processar,
    async enviar(telefone, texto, { respondeA } = {}) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        // Sem citação, chama igual a antes (sem o 3º parâmetro)
        const extras = respondeA ? [citacao(respondeA)] : [];
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, texto, ...extras);
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    async enviarAnexo(telefone, { buffer, mime, nome, tipo, legenda, respondeA }) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        const midia = new MessageMedia(mime, buffer.toString("base64"), nome);
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, midia, {
          caption: legenda || undefined,
          sendAudioAsVoice: tipo === "AUDIO" && mime === "audio/ogg", // áudio gravado = mensagem de voz
          sendMediaAsDocument: tipo === "DOCUMENTO",
          sendMediaAsSticker: tipo === "FIGURINHA",
          ...citacao(respondeA),
        });
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    // Reagir ("" tira a reação), editar e apagar para todos
    reagir: (idExterno, emoji) => tentar(async () => (await acharNoWhatsapp(idExterno)).react(emoji)),
    editar: (idExterno, texto) =>
      tentar(async () => {
        const editada = await (await acharNoWhatsapp(idExterno)).edit(texto);
        return editada ? true : false; // null = o WhatsApp não deixou (ex.: passou de 15 min)
      }),
    apagar: (idExterno) => tentar(async () => (await acharNoWhatsapp(idExterno)).delete(true)), // true = para todos
  };
}

let client;
let adaptador;
export async function iniciarWhatsappWeb(receber) {
  const requireTeste = createRequire(new URL("../experiments/whatsapp-web/package.json", import.meta.url));
  const whatsapp = requireTeste("whatsapp-web.js");
  const qr = requireTeste("qrcode-terminal");
  const puppeteer = requireTeste("puppeteer");
  let padrao;
  try { padrao = puppeteer.executablePath(); } catch { /* tenta navegador instalado */ }
  const executablePath = localizarNavegador({ padrao });
  console.log(`Navegador do WhatsApp de teste: ${executablePath}`);
  client = new whatsapp.Client({
    authStrategy: new whatsapp.LocalAuth({ clientId: "teste-clinica" }),
    puppeteer: { headless: true, executablePath },
  });
  const permitidos = new Set((process.env.WHATSAPP_TESTE_NUMEROS || "").split(",").map((n) => n.trim()).filter(Boolean));
  // O que o contato faz numa mensagem que já existe (reagir, editar, apagar)
  const { reacaoDoContato, edicaoDoContato, apagadaPeloContato, atualizarStatusEntrega } = await import("./conversa.js");
  adaptador = criarAdaptadorWeb({
    client,
    permitidos,
    receber,
    setorId: Number(process.env.WHATSAPP_TESTE_SETOR_ID),
    MessageMedia: whatsapp.MessageMedia,
    aoEvento: {
      reacao: reacaoDoContato,
      edicao: edicaoDoContato,
      apagada: apagadaPeloContato,
      entrega: ({ idExterno, status }) => atualizarStatusEntrega(idExterno, status),
    },
  });
  client.on("qr", (codigo) => {
    console.log("No celular: WhatsApp > Aparelhos conectados > Conectar aparelho.");
    qr.generate(codigo, { small: true });
  });
  await client.initialize();
}

const naoIniciou = { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste ainda não iniciou." };
const naoIniciouAcao = { ok: false, erro: "WhatsApp de teste ainda não iniciou." };

export async function enviarTextoWeb(telefone, texto, opcoes) {
  return adaptador ? adaptador.enviar(telefone, texto, opcoes) : naoIniciou;
}
export async function reagirWeb(idExterno, emoji) {
  return adaptador ? adaptador.reagir(idExterno, emoji) : naoIniciouAcao;
}
export async function editarWeb(idExterno, texto) {
  return adaptador ? adaptador.editar(idExterno, texto) : naoIniciouAcao;
}
export async function apagarWeb(idExterno) {
  return adaptador ? adaptador.apagar(idExterno) : naoIniciouAcao;
}

export async function enviarAnexoWeb(telefone, anexo) {
  return adaptador ? adaptador.enviarAnexo(telefone, anexo) : { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste ainda não iniciou." };
}

export async function pararWhatsappWeb() {
  if (client) await client.destroy();
}
