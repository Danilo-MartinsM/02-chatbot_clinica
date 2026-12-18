// ============================================================
// baileys-cliente.js — a conexão com o WhatsApp pela biblioteca Baileys (NÃO OFICIAL).
//
// A Baileys conversa DIRETO com os servidores do WhatsApp (como o WhatsApp Web faz),
// sem abrir navegador: gasta uns 50–100 MB em vez das centenas de MB do Chrome.
//
// Este arquivo é um "tradutor": ele faz a Baileys parecer com o "client" que o
// whatsapp-web.js tinha (mesmos eventos e métodos). Assim o resto do sistema
// (src/whatsapp-web.js: adaptador e gerente) continua igual.
//
// Eventos que este client emite (os mesmos de antes):
//   "qr" (texto do QR) · "code" (código de 8 letras, conectando pelo número) · "ready"
//   "disconnected" (motivo) · "message" (mensagem nova do contato)
//   "message_reaction" · "message_edit" · "message_ack" (tiques) · "message_revoke_everyone"
//   "contatos" (nosso, 18/12): [{ telefone, nome }] da AGENDA do celular, para a "Nova conversa"
//   "group_message" (mensagem num GRUPO, inclusive as que o celular da clínica mandou)
//   "groups_update" (grupo novo ou que mudou de nome) — os dois só para a aba Grupos
//
// ID das mensagens ("serializado"): "<true|false>_<conversa>_<id>", por exemplo
// "false_558581234567@c.us_3EB0ABC...". Dele dá para remontar a "chave" que a Baileys
// pede para reagir, editar, apagar e citar, mesmo depois de reiniciar o servidor.
// ============================================================
import { EventEmitter } from "node:events";
import { criarProtetor } from "./protecao-envio.js";

// O "arquivo" a enviar (no lugar do MessageMedia do whatsapp-web.js): tipo, conteúdo em base64 e nome
export class MidiaBaileys {
  constructor(mimetype, data, filename) {
    Object.assign(this, { mimetype, data, filename });
  }
}

// A Baileys escreve MUITO log. Este "logger" mudo segue o formato que ela espera (o do pino).
const loggerMudo = {
  level: "silent",
  child() { return this; },
  trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
};

// Tiques: a Baileys numera 0 = erro, 2 = saiu do celular (✓), 3 = chegou (✓✓), 4 = lida,
// 5 = áudio ouvido. O adaptador entende a numeração antiga (1, 2, 3, 4, -1).
const ACK_DA_BAILEYS = { 0: -1, 2: 1, 3: 2, 4: 3, 5: 4 };

// Tipos de conteúdo da Baileys → tipos que o adaptador conhece (os do whatsapp-web.js)
const TIPOS = {
  conversation: "chat",
  extendedTextMessage: "chat",
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio", // vira "ptt" quando é mensagem de voz (abaixo)
  documentMessage: "document",
  stickerMessage: "sticker",
};

// ---------- Endereços (JIDs) ----------
// A Baileys usa "558581234567@s.whatsapp.net" (número) ou "123456789@lid" (ID anônimo do
// WhatsApp). O resto do sistema usa "558581234567@c.us". Estas funções convertem.
const ehNumero = (jid) => typeof jid === "string" && jid.endsWith("@s.whatsapp.net");
const ehLid = (jid) => typeof jid === "string" && jid.endsWith("@lid");
// Grupo: "120363012345678901@g.us" (o mesmo formato na Baileys e no resto do sistema)
export const ehGrupo = (jid) => typeof jid === "string" && jid.endsWith("@g.us");
// "5585...:12@s.whatsapp.net" (com o número do aparelho) → "5585...@s.whatsapp.net"
const semAparelho = (jid) => String(jid ?? "").replace(/:\d+@/, "@");
const paraCus = (jid) => (ehNumero(jid) ? `${semAparelho(jid).split("@")[0]}@c.us` : jid);
const paraBaileys = (jid) => (String(jid ?? "").endsWith("@c.us") ? `${jid.split("@")[0]}@s.whatsapp.net` : jid);

// Monta e desmonta o ID serializado
export function serializarId({ fromMe, conversa, id }) {
  return `${fromMe ? "true" : "false"}_${conversa}_${id}`;
}
export function lerId(serializado) {
  const texto = String(serializado ?? "");
  const primeiro = texto.indexOf("_");
  const ultimo = texto.lastIndexOf("_");
  if (primeiro < 0 || ultimo <= primeiro) return null;
  return { fromMe: texto.slice(0, primeiro) === "true", conversa: texto.slice(primeiro + 1, ultimo), id: texto.slice(ultimo + 1) };
}
// ID serializado → a "chave" da Baileys
const chaveDe = (serializado) => {
  const partes = lerId(serializado);
  if (!partes) return null;
  return { remoteJid: paraBaileys(partes.conversa), fromMe: partes.fromMe, id: partes.id };
};

// Texto de um conteúdo da Baileys (mensagem simples, com formatação/link, ou legenda de mídia)
function textoDe(conteudo) {
  return (
    conteudo?.conversation ??
    conteudo?.extendedTextMessage?.text ??
    conteudo?.imageMessage?.caption ??
    conteudo?.videoMessage?.caption ??
    conteudo?.documentMessage?.caption ??
    ""
  );
}

// Contatos da AGENDA do celular, no formato do sistema: [{ telefone: "5585...", nome: "Dra. Ana" }].
// A Baileys manda cada contato com:
//   name   = o nome SALVO no celular da clínica (é este que queremos)
//   notify = o nome que a pessoa pôs no perfil dela (esse já chega com cada mensagem)
//   id / phoneNumber = o número ("...@s.whatsapp.net") ou o ID anônimo ("...@lid")
// Quem não está salvo no celular (sem "name") ou não tem número conhecido fica de fora.
export function contatosDaAgenda(lista) {
  const resultado = [];
  for (const c of lista ?? []) {
    const nome = String(c?.name ?? "").trim();
    const jid = [c?.phoneNumber, c?.id, c?.jid].find(ehNumero);
    if (!nome || !jid) continue;
    resultado.push({ telefone: semAparelho(jid).split("@")[0], nome: nome.slice(0, 120) });
  }
  return resultado;
}

// ============================================================
// criarClienteBaileys: UMA conexão (um número de WhatsApp, de um setor)
//   baileys      → o módulo @whiskeysockets/baileys (vem por parâmetro: os testes passam um falso)
//   pastaSessao  → onde guardar o login (para não precisar escanear de novo)
//   telefone     → opcional: conectar pelo NÚMERO (código de 8 letras) em vez do QR
//   protetor     → opcional: o "porteiro" do protecao-envio.js (limite por minuto e
//                  "digitando..."). Sem ele, as mensagens saem na hora (é o que os testes usam).
// ============================================================
export function criarClienteBaileys({ baileys, pastaSessao, telefone, esperarReconexao = 3000, protetor = null }) {
  const client = new EventEmitter();
  const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage, getContentType, normalizeMessageContent } = baileys;
  let sock = null;
  let encerrado = false; // destroy() foi chamado: não reconecta mais
  let pediuCodigo = false; // o código de 8 letras é pedido uma vez por conexão
  // "Fila": os eventos de mensagens são tratados UM DE CADA VEZ, na ordem em que chegaram.
  // (Sem isso, "entregue" e "lida" podiam chegar ao sistema invertidas.)
  let fila = Promise.resolve();
  const naFila = (tarefa) => (fila = fila.then(tarefa).catch((erro) => console.error("WhatsApp de teste:", erro.message)));
  client.info = null;

  // Conversa de uma chave da Baileys, no formato do sistema ("...@c.us"). Se o WhatsApp mandou
  // o ID anônimo (@lid), tenta achar o número: no "endereço alternativo" da própria mensagem
  // ou no "caderninho" LID → número que a Baileys vai montando.
  async function conversaDe(chave) {
    const jid = chave?.remoteJid;
    if (ehLid(jid)) {
      if (ehNumero(chave.remoteJidAlt)) return paraCus(chave.remoteJidAlt);
      const numero = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid).catch(() => null);
      if (numero) return paraCus(numero);
    }
    return paraCus(jid);
  }
  const idDe = async (chave) => serializarId({ fromMe: chave.fromMe, conversa: await conversaDe(chave), id: chave.id });

  // Mensagem da Baileys → o formato de mensagem que o adaptador conhece
  async function traduzirMensagem(m) {
    const conteudo = normalizeMessageContent(m.message);
    const tipoBaileys = getContentType(conteudo);
    let type = TIPOS[tipoBaileys] ?? tipoBaileys ?? "desconhecido";
    if (tipoBaileys === "audioMessage" && conteudo.audioMessage?.ptt) type = "ptt";
    const from = await conversaDe(m.key);
    const id = { _serialized: serializarId({ fromMe: m.key.fromMe, conversa: from, id: m.key.id }), fromMe: Boolean(m.key.fromMe) };
    // Resposta "citando" outra mensagem: o WhatsApp manda o ID dela no contextInfo
    const contexto = conteudo?.[tipoBaileys]?.contextInfo;
    return {
      id,
      from,
      fromMe: Boolean(m.key.fromMe),
      type,
      body: textoDe(conteudo),
      hasMedia: ["image", "video", "audio", "ptt", "document", "sticker"].includes(type),
      async downloadMedia() {
        // reuploadRequest: se a mídia "venceu" no servidor do WhatsApp, pede ao celular de novo
        const buffer = await downloadMediaMessage(m, "buffer", {}, { logger: loggerMudo, reuploadRequest: sock?.updateMediaMessage });
        const info = conteudo[tipoBaileys] ?? {};
        return { mimetype: info.mimetype, data: Buffer.from(buffer).toString("base64"), filename: info.fileName ?? undefined };
      },
      hasQuotedMsg: Boolean(contexto?.stanzaId),
      async getQuotedMessage() {
        if (!contexto?.stanzaId) return null;
        // Quem escreveu a citada (participant) pode vir como número OU como ID anônimo (@lid),
        // e o nosso próprio número também pode vir como @lid. Por isso comparamos com o CONTATO:
        // numa conversa a dois, se não foi o contato, fomos nós.
        const usuario = (jid) => semAparelho(jid).split("@")[0];
        const autor = usuario(contexto.participant);
        const doContato = [from, m.key.remoteJid, m.key.remoteJidAlt].some((jid) => jid && usuario(jid) === autor);
        const deMim = Boolean(autor) ? !doContato : false;
        return { id: { _serialized: serializarId({ fromMe: deMim, conversa: from, id: contexto.stanzaId }) } };
      },
      async getContact() {
        return {
          pushname: m.pushName ?? undefined,
          // Foto do perfil (pode não existir ou ser privada: aí vem null)
          getProfilePicUrl: async () => (await sock?.profilePictureUrl(paraBaileys(from), "image").catch(() => null)) ?? null,
        };
      },
    };
  }

  // Mensagem de GRUPO: a mesma tradução, mais QUEM escreveu (num grupo, o "from" é o grupo).
  // O autor vem em key.participant, como número ou como ID anônimo (@lid); tentamos achar o número.
  async function traduzirMensagemDeGrupo(m) {
    const base = await traduzirMensagem(m);
    const autorJid = m.key.participant;
    let numero = null;
    if (ehNumero(autorJid)) numero = autorJid;
    else if (ehNumero(m.key.participantAlt)) numero = m.key.participantAlt;
    else if (ehLid(autorJid)) numero = await sock?.signalRepository?.lidMapping?.getPNForLID?.(autorJid).catch(() => null);
    return {
      ...base,
      autorNome: m.pushName ?? undefined,
      autorTelefone: numero ? semAparelho(numero).split("@")[0] : undefined,
    };
  }
  // Grupo da Baileys → { jid, nome, participantes } (nome e participantes podem faltar numa atualização)
  const traduzirGrupo = (g) => ({
    jid: g.id,
    ...(g.subject !== undefined && { nome: g.subject }),
    ...(Array.isArray(g.participants) && { participantes: g.participants.length }),
  });

  // Liga (ou religa) o socket. Chamado pelo initialize e quando a conexão cai.
  async function ligar() {
    if (encerrado) return;
    const { state, saveCreds } = await useMultiFileAuthState(pastaSessao);
    if (encerrado) return;
    sock = makeWASocket({ auth: state, logger: loggerMudo, markOnlineOnConnect: false });
    const ev = sock.ev;
    ev.on("creds.update", saveCreds);

    ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
      if (qr && !state.creds.registered) {
        if (telefone) {
          // Conectar pelo número: o "qr" só avisa que já dá para pedir o código
          if (pediuCodigo) return;
          pediuCodigo = true;
          try {
            client.emit("code", await sock.requestPairingCode(telefone));
          } catch (erro) {
            encerrado = true;
            client.emit("disconnected", `O WhatsApp recusou o pedido de código (${erro?.message ?? erro}).`);
            sock?.end(undefined);
          }
        } else {
          client.emit("qr", qr);
        }
      }
      if (connection === "open") {
        // "5585...:12@s.whatsapp.net" → "5585..." (o número que conectou)
        client.info = { wid: { user: semAparelho(sock.user?.id).split("@")[0] } };
        client.emit("ready");
      }
      if (connection === "close") {
        if (encerrado) return;
        const codigo = lastDisconnect?.error?.output?.statusCode;
        // Removido pelo celular (Aparelhos conectados) ou outro lugar "tomou" a sessão: não religa
        if (codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.connectionReplaced) {
          encerrado = true;
          client.emit("disconnected", codigo === DisconnectReason.loggedOut ? "LOGOUT" : "CONFLICT");
          return;
        }
        // Ainda não tinha conectado e não é o "reinicie" normal depois de escanear: o QR/código
        // venceu ou o WhatsApp recusou. Para, e o painel mostra "Clique em Conectar".
        if (!state.creds.registered && codigo !== DisconnectReason.restartRequired) {
          encerrado = true;
          client.emit("disconnected", "TEMPO");
          return;
        }
        // 515 = "reinicie" (normal logo depois de escanear): religa na hora. Outras quedas: espera um pouco.
        setTimeout(() => ligar().catch(() => {}), codigo === DisconnectReason.restartRequired ? 0 : esperarReconexao);
      }
    });

    // Mensagens novas. "notify" = chegou agora; "append" = histórico (ignoramos).
    ev.on("messages.upsert", ({ messages, type }) => naFila(async () => {
      if (type !== "notify") return;
      for (const m of messages) {
        const conteudo = normalizeMessageContent(m.message);
        // Reações, edições e apagadas chegam pelos outros eventos
        if (!conteudo || conteudo.protocolMessage || conteudo.reactionMessage) continue;
        // GRUPO: vai para a aba Grupos (nunca para a IA). Aqui as do próprio número também
        // valem: são as que alguém da clínica mandou pelo celular, e a equipe precisa ver.
        if (ehGrupo(m.key.remoteJid)) {
          client.emit("group_message", await traduzirMensagemDeGrupo(m));
          continue;
        }
        // Conversa a dois: as nossas próprias, ignoramos
        if (m.key.fromMe) continue;
        client.emit("message", await traduzirMensagem(m));
      }
    }));

    // Reação do contato (texto vazio = tirou a reação). A chave já vem do "nosso ponto de vista".
    ev.on("messages.reaction", (lista) => naFila(async () => {
      for (const { key, reaction } of lista) {
        client.emit("message_reaction", {
          id: { fromMe: Boolean(reaction?.key?.fromMe) },
          msgId: { _serialized: await idDe(key) },
          reaction: reaction?.text ?? "",
        });
      }
    }));

    // Grupos: entrou num grupo novo (upsert) ou um grupo mudou de nome (update)
    ev.on("groups.upsert", (lista) => client.emit("groups_update", lista.map(traduzirGrupo)));
    ev.on("groups.update", (lista) => client.emit("groups_update", lista.filter((g) => g.subject !== undefined).map(traduzirGrupo)));

    // Tiques, edições e "apagada para todos" chegam como "atualizações" de mensagens que já existem
    ev.on("messages.update", (lista) => naFila(async () => {
      for (const { key, update } of lista) {
        const mensagem = { id: { _serialized: await idDe(key) }, fromMe: Boolean(key.fromMe) };
        if (update?.status !== undefined && update.status !== null && ACK_DA_BAILEYS[update.status] !== undefined) {
          client.emit("message_ack", mensagem, ACK_DA_BAILEYS[update.status]);
        }
        const editada = update?.message?.editedMessage?.message;
        if (editada) client.emit("message_edit", mensagem, textoDe(editada));
        if (update?.message === null && update?.messageStubType === baileys.WAMessageStubType?.REVOKE) {
          client.emit("message_revoke_everyone", mensagem);
        }
      }
    }));

    // AGENDA do celular (18/12): logo depois de conectar, o WhatsApp manda os contatos salvos no
    // telefone para o "aparelho conectado" (como manda para o WhatsApp Web), e depois avisa quando
    // alguém é salvo ou renomeado. Repassamos só nome + número (contatosDaAgenda).
    const repassarAgenda = (lista) => {
      const contatos = contatosDaAgenda(lista);
      if (contatos.length) client.emit("contatos", contatos);
    };
    ev.on("contacts.upsert", repassarAgenda);
    ev.on("contacts.update", repassarAgenda);
    ev.on("messaging-history.set", ({ contacts }) => repassarAgenda(contacts));
  }

  // ---------- O que o adaptador e o gerente chamam ----------
  client.initialize = () => ligar();

  // Enviar texto ou arquivo. destino: "558581234567@c.us"; opcoes: as do whatsapp-web.js,
  // mais duas nossas: automatica (resposta da IA) e urgente (orientação do SAMU)
  client.sendMessage = async (destino, conteudo, opcoes = {}) => {
    if (!sock) throw new Error("WhatsApp de teste desconectado.");
    const jid = paraBaileys(destino);
    let mensagem;
    if (conteudo instanceof MidiaBaileys) {
      const buffer = Buffer.from(conteudo.data, "base64");
      const mime = conteudo.mimetype || "application/octet-stream";
      const legenda = opcoes.caption || undefined;
      if (opcoes.sendMediaAsSticker) mensagem = { sticker: buffer };
      else if (opcoes.sendMediaAsDocument) mensagem = { document: buffer, mimetype: mime, fileName: conteudo.filename || "arquivo", caption: legenda };
      else if (mime.startsWith("image/")) mensagem = { image: buffer, mimetype: mime, caption: legenda };
      else if (mime.startsWith("video/")) mensagem = { video: buffer, mimetype: mime, caption: legenda };
      else if (mime.startsWith("audio/")) {
        // Ogg do painel (gravado no navegador) é Opus: o WhatsApp só toca a mensagem de voz no
        // celular se o tipo vier EXATAMENTE assim, com o "codecs=opus" (documentação da Baileys).
        const tipoAudio = mime.startsWith("audio/ogg") ? "audio/ogg; codecs=opus" : mime;
        mensagem = { audio: buffer, mimetype: tipoAudio, ptt: Boolean(opcoes.sendAudioAsVoice) };
      }
      else mensagem = { document: buffer, mimetype: mime, fileName: conteudo.filename || "arquivo", caption: legenda };
    } else {
      mensagem = { text: String(conteudo) };
    }
    // Citar ("responder"): a Baileys pede a mensagem citada; a chave basta para o WhatsApp achar
    const chaveCitada = opcoes.quotedMessageId ? chaveDe(opcoes.quotedMessageId) : null;
    const extras = chaveCitada ? { quoted: { key: chaveCitada, message: { conversation: "" } } } : {};
    // Sem protetor: manda na hora. Com protetor: espera a vez (limite por minuto) e mostra
    // "digitando..." antes das respostas automáticas (ver protecao-envio.js).
    const mandar = () => {
      if (!sock) throw new Error("WhatsApp de teste desconectado.");
      return sock.sendMessage(jid, mensagem, extras);
    };
    const enviada = protetor
      ? await protetor.enviar(jid, {
          texto: mensagem.text ?? mensagem.caption ?? "",
          automatica: Boolean(opcoes.automatica),
          urgente: Boolean(opcoes.urgente),
          audio: Boolean(mensagem.audio),
        }, {
          digitando: (estado) => sock?.sendPresenceUpdate?.(estado, jid),
          mandar,
        })
      : await mandar();
    return { id: { _serialized: serializarId({ fromMe: true, conversa: paraCus(jid), id: enviada.key.id }) } };
  };

  // Acha uma mensagem pelo ID serializado, para reagir, editar ou apagar
  client.getMessageById = async (serializado) => {
    const chave = chaveDe(serializado);
    if (!chave || !sock) return null;
    return {
      react: (emoji) => sock.sendMessage(chave.remoteJid, { react: { text: emoji ?? "", key: chave } }),
      // Só dá para editar as NOSSAS mensagens (e o WhatsApp só deixa até 15 minutos)
      edit: async (texto) => {
        if (!chave.fromMe) return null;
        await sock.sendMessage(chave.remoteJid, { text: texto, edit: chave });
        return true;
      },
      delete: () => sock.sendMessage(chave.remoteJid, { delete: chave }),
    };
  };

  // Todos os grupos em que o número participa (para a aba Grupos)
  client.getGroups = async () => {
    if (!sock) return [];
    return Object.values(await sock.groupFetchAllParticipating()).map(traduzirGrupo);
  };

  // Número de um contato que chegou como ID anônimo (@lid), quando já é conhecido
  client.getContactLidAndPhone = async (jids) =>
    Promise.all(
      jids.map(async (jid) => {
        const numero = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid).catch(() => null);
        return { lid: jid, pn: numero ? paraCus(numero) : undefined };
      })
    );

  // Este número tem WhatsApp? (usado antes de a equipe INICIAR uma conversa: mandar para número
  // que não existe é um dos sinais de "robô" que fazem o WhatsApp bloquear). telefone: só dígitos.
  // Devolve true / false, ou null se não deu para perguntar (desconectado, erro de rede).
  client.temWhatsapp = async (telefone) => {
    if (!sock?.onWhatsApp) return null;
    try {
      const [resultado] = await sock.onWhatsApp(`${telefone}@s.whatsapp.net`);
      return Boolean(resultado?.exists);
    } catch {
      return null;
    }
  };

  // Sair: tira este aparelho da lista do celular
  client.logout = async () => {
    encerrado = true;
    await sock?.logout().catch(() => {});
  };
  // Fechar a conexão (sem sair do WhatsApp: o login salvo continua valendo)
  client.destroy = async () => {
    encerrado = true;
    sock?.end(undefined);
  };

  return client;
}
