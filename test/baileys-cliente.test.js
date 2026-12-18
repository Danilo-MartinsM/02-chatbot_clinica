// ============================================================
// baileys-cliente.test.js — o "tradutor" da Baileys (src/baileys-cliente.js).
// Nada aqui fala com o WhatsApp de verdade: a "Baileys" é de mentira. Ela guarda o
// que foi pedido (mensagens enviadas, pedido de código) e deixa o teste disparar os
// eventos que a Baileys real dispararia (QR, conexão aberta, mensagem nova...).
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { criarClienteBaileys, MidiaBaileys, serializarId, lerId } from "../src/baileys-cliente.js";

// Uma Baileys falsa, só com o que o tradutor usa
function baileysFalsa({ registrado = false, lidParaNumero = {} } = {}) {
  const sockets = [];
  const estado = { creds: { registered: registrado } };
  const baileys = {
    DisconnectReason: { loggedOut: 401, connectionReplaced: 440, restartRequired: 515 },
    WAMessageStubType: { REVOKE: 1 },
    useMultiFileAuthState: async () => ({ state: estado, saveCreds: () => {} }),
    getContentType: (c) => (c ? Object.keys(c).find((k) => k !== "messageContextInfo") : undefined),
    normalizeMessageContent: (c) => c,
    downloadMediaMessage: async () => Buffer.from("FOTO"),
    default: () => {
      const sock = {
        ev: new EventEmitter(),
        enviadas: [],
        pedidosDeCodigo: [],
        encerrado: 0,
        user: { id: "558599990000:7@s.whatsapp.net" },
        signalRepository: { lidMapping: { getPNForLID: async (lid) => lidParaNumero[lid] ?? null } },
        sendMessage: async (jid, conteudo, extras) => {
          sock.enviadas.push({ jid, conteudo, extras });
          return { key: { id: `ENV${sock.enviadas.length}` } };
        },
        requestPairingCode: async (numero) => { sock.pedidosDeCodigo.push(numero); return "ABCD1234"; },
        profilePictureUrl: async () => "https://foto",
        logout: async () => {},
        end: () => { sock.encerrado++; },
      };
      sockets.push(sock);
      return sock;
    },
  };
  return { baileys, sockets, estado };
}

const esperar = () => new Promise((r) => setImmediate(r));

test("BAILEYS: ID serializado vai e volta (dá para reagir/editar depois de reiniciar)", () => {
  const id = serializarId({ fromMe: true, conversa: "558581234567@c.us", id: "3EB0ABC" });
  assert.equal(id, "true_558581234567@c.us_3EB0ABC");
  assert.deepEqual(lerId(id), { fromMe: true, conversa: "558581234567@c.us", id: "3EB0ABC" });
  assert.equal(lerId("sem-separador"), null);
});

test("BAILEYS: QR Code chega como evento 'qr' e a conexão aberta vira 'ready' com o número", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const eventos = [];
  client.on("qr", (qr) => eventos.push(["qr", qr]));
  client.on("ready", () => eventos.push(["ready", client.info.wid.user]));
  await client.initialize();
  sockets[0].ev.emit("connection.update", { qr: "2@QRTEXTO" });
  sockets[0].ev.emit("connection.update", { connection: "open" });
  assert.deepEqual(eventos, [["qr", "2@QRTEXTO"], ["ready", "558599990000"]]);
});

test("BAILEYS: conectar pelo número pede o código UMA vez e emite 'code' (sem QR)", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x", telefone: "558581234567" });
  const codigos = [], qrs = [];
  client.on("code", (c) => codigos.push(c));
  client.on("qr", (q) => qrs.push(q));
  await client.initialize();
  sockets[0].ev.emit("connection.update", { qr: "1" });
  sockets[0].ev.emit("connection.update", { qr: "2" }); // o QR se renova; o código não é pedido de novo
  await esperar();
  assert.deepEqual(sockets[0].pedidosDeCodigo, ["558581234567"]);
  assert.deepEqual(codigos, ["ABCD1234"]);
  assert.deepEqual(qrs, []);
});

test("BAILEYS: depois de escanear (515) religa sozinho; removido pelo celular avisa LOGOUT e não religa", async () => {
  const { baileys, sockets, estado } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x", esperarReconexao: 0 });
  const motivos = [];
  client.on("disconnected", (m) => motivos.push(m));
  await client.initialize();
  estado.creds.registered = true; // escaneou
  sockets[0].ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 515 } } } });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(sockets.length, 2); // religou
  sockets[1].ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(motivos, ["LOGOUT"]);
  assert.equal(sockets.length, 2); // não religou
});

test("BAILEYS: QR vencido antes de escanear avisa TEMPO e para", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x", esperarReconexao: 0 });
  const motivos = [];
  client.on("disconnected", (m) => motivos.push(m));
  await client.initialize();
  sockets[0].ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 408 } } } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(motivos, ["TEMPO"]);
  assert.equal(sockets.length, 1);
});

test("BAILEYS: mensagem de texto vira o formato do sistema (número @c.us, citação, nome do perfil)", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const recebidas = [];
  client.on("message", (m) => recebidas.push(m));
  await client.initialize();
  sockets[0].ev.emit("connection.update", { connection: "open" });
  sockets[0].ev.emit("messages.upsert", {
    type: "notify",
    messages: [{
      key: { remoteJid: "558581234567@s.whatsapp.net", fromMe: false, id: "M1" },
      pushName: "Maria",
      message: { extendedTextMessage: { text: "Oi", contextInfo: { stanzaId: "M0", participant: "558599990000@s.whatsapp.net" } } },
    }],
  });
  await esperar();
  const m = recebidas[0];
  assert.equal(m.from, "558581234567@c.us");
  assert.equal(m.type, "chat");
  assert.equal(m.body, "Oi");
  assert.equal(m.id._serialized, "false_558581234567@c.us_M1");
  assert.equal(m.hasQuotedMsg, true);
  assert.equal((await m.getQuotedMessage()).id._serialized, "true_558581234567@c.us_M0"); // citou uma nossa
  assert.equal((await m.getContact()).pushname, "Maria");
});

test("BAILEYS: contato com ID anônimo (@lid) vira o número quando ele é conhecido; histórico e mensagens nossas são ignorados", async () => {
  const { baileys, sockets } = baileysFalsa({ lidParaNumero: { "999@lid": "558581234567@s.whatsapp.net" } });
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const recebidas = [];
  client.on("message", (m) => recebidas.push(m));
  await client.initialize();
  const msg = (key) => ({ key, message: { conversation: "Oi" } });
  sockets[0].ev.emit("messages.upsert", { type: "append", messages: [msg({ remoteJid: "558581234567@s.whatsapp.net", id: "H" })] });
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [msg({ remoteJid: "558581234567@s.whatsapp.net", fromMe: true, id: "EU" })] });
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [msg({ remoteJid: "999@lid", id: "L1" })] });
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [msg({ remoteJid: "888@lid", remoteJidAlt: "558500000000@s.whatsapp.net", id: "L2" })] });
  await esperar();
  assert.deepEqual(recebidas.map((m) => m.from), ["558581234567@c.us", "558500000000@c.us"]);
});

test("BAILEYS: foto com legenda baixa o arquivo; áudio gravado é 'ptt'", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const recebidas = [];
  client.on("message", (m) => recebidas.push(m));
  await client.initialize();
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [
    { key: { remoteJid: "558581234567@s.whatsapp.net", id: "F" }, message: { imageMessage: { caption: "Receita", mimetype: "image/jpeg" } } },
    { key: { remoteJid: "558581234567@s.whatsapp.net", id: "A" }, message: { audioMessage: { ptt: true, mimetype: "audio/ogg; codecs=opus" } } },
  ] });
  await esperar();
  assert.equal(recebidas[0].type, "image");
  assert.equal(recebidas[0].body, "Receita");
  assert.equal(recebidas[0].hasMedia, true);
  const midia = await recebidas[0].downloadMedia();
  assert.equal(Buffer.from(midia.data, "base64").toString(), "FOTO");
  assert.equal(midia.mimetype, "image/jpeg");
  assert.equal(recebidas[1].type, "ptt");
});

test("BAILEYS: enviar texto, citar, e mandar áudio como mensagem de voz", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  await client.initialize();
  const r = await client.sendMessage("558581234567@c.us", "Olá", { quotedMessageId: "false_558581234567@c.us_M1" });
  assert.equal(r.id._serialized, "true_558581234567@c.us_ENV1");
  assert.deepEqual(sockets[0].enviadas[0], {
    jid: "558581234567@s.whatsapp.net",
    conteudo: { text: "Olá" },
    extras: { quoted: { key: { remoteJid: "558581234567@s.whatsapp.net", fromMe: false, id: "M1" }, message: { conversation: "" } } },
  });
  await client.sendMessage("558581234567@c.us", new MidiaBaileys("audio/ogg", Buffer.from("SOM").toString("base64"), "a.ogg"), { sendAudioAsVoice: true });
  assert.equal(sockets[0].enviadas[1].conteudo.ptt, true);
  assert.equal(sockets[0].enviadas[1].conteudo.mimetype, "audio/ogg; codecs=opus"); // senão o celular não mostra
  assert.equal(sockets[0].enviadas[1].conteudo.audio.toString(), "SOM");
});

test("BAILEYS: reagir, editar (só as nossas) e apagar usam a chave remontada do ID", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  await client.initialize();
  const nossa = await client.getMessageById("true_558581234567@c.us_ENV1");
  await nossa.react("👍");
  assert.equal(await nossa.edit("corrigido"), true);
  await nossa.delete(true);
  const chave = { remoteJid: "558581234567@s.whatsapp.net", fromMe: true, id: "ENV1" };
  assert.deepEqual(sockets[0].enviadas.map((e) => e.conteudo), [
    { react: { text: "👍", key: chave } },
    { text: "corrigido", edit: chave },
    { delete: chave },
  ]);
  const doContato = await client.getMessageById("false_558581234567@c.us_M1");
  assert.equal(await doContato.edit("x"), null); // não dá para editar a do contato
});

test("BAILEYS: tiques, reação, edição e 'apagada para todos' do contato chegam como antes", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const eventos = [];
  client.on("message_ack", (m, ack) => eventos.push(["ack", m.id._serialized, ack]));
  client.on("message_reaction", (r) => eventos.push(["reacao", r.msgId._serialized, r.reaction]));
  client.on("message_edit", (m, texto) => eventos.push(["edit", m.id._serialized, texto]));
  client.on("message_revoke_everyone", (m) => eventos.push(["apagada", m.id._serialized]));
  await client.initialize();
  const nossa = { remoteJid: "558581234567@s.whatsapp.net", fromMe: true, id: "ENV1" };
  const doContato = { remoteJid: "558581234567@s.whatsapp.net", fromMe: false, id: "M1" };
  sockets[0].ev.emit("messages.update", [{ key: nossa, update: { status: 3 } }, { key: nossa, update: { status: 4 } }]);
  sockets[0].ev.emit("messages.reaction", [{ key: nossa, reaction: { text: "❤️", key: { fromMe: false } } }]);
  sockets[0].ev.emit("messages.update", [{ key: doContato, update: { message: { editedMessage: { message: { conversation: "novo" } } } } }]);
  sockets[0].ev.emit("messages.update", [{ key: doContato, update: { message: null, messageStubType: 1 } }]);
  await esperar();
  assert.deepEqual(eventos, [
    ["ack", "true_558581234567@c.us_ENV1", 2],
    ["ack", "true_558581234567@c.us_ENV1", 3],
    ["reacao", "true_558581234567@c.us_ENV1", "❤️"],
    ["edit", "false_558581234567@c.us_M1", "novo"],
    ["apagada", "false_558581234567@c.us_M1"],
  ]);
});

test("BAILEYS: citação do contato funciona mesmo quando o WhatsApp manda o autor como ID anônimo (@lid)", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const recebidas = [];
  client.on("message", (m) => recebidas.push(m));
  await client.initialize();
  const citando = (participant, id) => ({
    key: { remoteJid: "558581234567@s.whatsapp.net", fromMe: false, id },
    message: { extendedTextMessage: { text: "esta", contextInfo: { stanzaId: "Q", participant } } },
  });
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [
    citando("777777@lid", "C1"), // o NOSSO número, em formato @lid → citou uma nossa
    citando("558581234567@s.whatsapp.net", "C2"), // o próprio contato → citou uma dele
  ] });
  await esperar();
  assert.equal((await recebidas[0].getQuotedMessage()).id._serialized, "true_558581234567@c.us_Q");
  assert.equal((await recebidas[1].getQuotedMessage()).id._serialized, "false_558581234567@c.us_Q");
});

// ---------- Aba Grupos ----------
test("BAILEYS: mensagem de GRUPO vira 'group_message' (com autor), inclusive a do celular da clínica, e nunca 'message'", async () => {
  const { baileys, sockets } = baileysFalsa({ lidParaNumero: { "777@lid": "558577777777@s.whatsapp.net" } });
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const conversas = [], grupos = [];
  client.on("message", (m) => conversas.push(m));
  client.on("group_message", (m) => grupos.push(m));
  await client.initialize();
  const grupo = "120363000000000001@g.us";
  sockets[0].ev.emit("messages.upsert", {
    type: "notify",
    messages: [
      { key: { remoteJid: grupo, participant: "558581234567@s.whatsapp.net", id: "G1" }, pushName: "Enf. Carla", message: { conversation: "Bom dia" } },
      { key: { remoteJid: grupo, participant: "777@lid", id: "G2" }, message: { conversation: "Oi" } },
      { key: { remoteJid: grupo, fromMe: true, id: "G3" }, message: { conversation: "Do celular da clínica" } },
    ],
  });
  await esperar();
  await esperar();
  assert.equal(conversas.length, 0);
  assert.deepEqual(grupos.map((m) => [m.from, m.fromMe, m.autorNome, m.autorTelefone, m.body]), [
    [grupo, false, "Enf. Carla", "558581234567", "Bom dia"],
    [grupo, false, undefined, "558577777777", "Oi"],
    [grupo, true, undefined, undefined, "Do celular da clínica"],
  ]);
  assert.equal(grupos[0].id._serialized, `false_${grupo}_G1`);
});

test("BAILEYS: lista de grupos (getGroups) e grupo novo ou renomeado (groups_update)", async () => {
  const { baileys, sockets } = baileysFalsa();
  const client = criarClienteBaileys({ baileys, pastaSessao: "x" });
  const atualizacoes = [];
  client.on("groups_update", (l) => atualizacoes.push(l));
  await client.initialize();
  sockets[0].groupFetchAllParticipating = async () => ({
    "1@g.us": { id: "1@g.us", subject: "Equipe Enfermagem", participants: [{}, {}, {}] },
  });
  assert.deepEqual(await client.getGroups(), [{ jid: "1@g.us", nome: "Equipe Enfermagem", participantes: 3 }]);
  sockets[0].ev.emit("groups.update", [{ id: "1@g.us", subject: "Enfermagem Noite" }, { id: "1@g.us", announce: true }]);
  sockets[0].ev.emit("groups.upsert", [{ id: "2@g.us", subject: "Novo", participants: [{}] }]);
  assert.deepEqual(atualizacoes, [[{ jid: "1@g.us", nome: "Enfermagem Noite" }], [{ jid: "2@g.us", nome: "Novo", participantes: 1 }]]);
});
