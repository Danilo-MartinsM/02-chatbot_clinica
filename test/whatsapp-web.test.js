// ============================================================
// test/whatsapp-web.test.js — testes do modo WhatsApp Web (src/whatsapp-web.js).
// Nada aqui abre navegador nem WhatsApp: o "cliente" é um EventEmitter de mentira
// que finge ser o WhatsApp (dispara "message", "qr", "ready"...). Assim dá para
// testar os filtros, a mídia, os tiques e o gerente de vários números em segundos.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { criarAdaptadorWeb, criarGerenteWeb } from "../src/whatsapp-web.js";
import { conferirConfiguracao } from "../src/config.js";

function preparar() {
  const client = new EventEmitter();
  const recebidas = [], enviadas = [];
  client.sendMessage = async (...args) => { enviadas.push(args); return { id: { _serialized: "saida" } }; };
  client.getContactLidAndPhone = async () => [{ pn: "5585999999999@c.us" }];
  const adaptador = criarAdaptadorWeb({ client, permitidos: new Set(["5585999999999"]), receber: async (m) => recebidas.push(m), setorId: 2 });
  const msg = { from: "5585999999999@c.us", type: "chat", body: "Olá", id: { _serialized: "entrada" } };
  return { client, recebidas, enviadas, adaptador, msg };
}

test("WEB: diagnóstico identifica rejeição por lista sem expor telefone nem texto", async () => {
  const client = new EventEmitter();
  const logs = [];
  const adaptador = criarAdaptadorWeb({ client, permitidos: new Set(["5585999999999"]), receber: async () => assert.fail("Não deve encaminhar"), setorId: 1, diagnosticar: (s) => logs.push(s) });
  client.emit("ready");
  await adaptador.processar({ from: "5585988888888@c.us", type: "chat", body: "conteúdo privado" });
  assert.match(logs.join(), /fora de WHATSAPP_TESTE_NUMEROS/);
  assert.ok(!logs.join().includes("5585988888888"));
  assert.ok(!logs.join().includes("conteúdo privado"));
});

test("WEB: ignora grupos, tipo sem arquivo, mensagens próprias e números não autorizados", async () => {
  const { client, recebidas, adaptador, msg } = preparar();
  client.emit("ready");
  for (const mudanca of [{ from: "grupo@g.us" }, { type: "image" }, { fromMe: true }, { from: "5511999999999@c.us" }]) await adaptador.processar({ ...msg, ...mudanca });
  assert.equal(recebidas.length, 0);
});

test("WEB: resolve LID e responde no mesmo chat pelo fluxo do projeto", async () => {
  const { client, recebidas, enviadas, adaptador, msg } = preparar();
  client.emit("ready");
  await adaptador.processar({ ...msg, from: "123@lid" });
  assert.deepEqual(recebidas[0], { telefone: "5585999999999", texto: "Olá", setorId: 2, idExterno: "web:entrada" });
  assert.equal((await adaptador.enviar("5585999999999", "Resposta")).statusEntrega, "ENVIADA");
  assert.deepEqual(enviadas[0], ["123@lid", "Resposta"]);
});

test("WEB: resposta da IA e urgência levam as marcas para o protetor do número", async () => {
  const { client, enviadas, adaptador } = preparar();
  client.emit("ready");
  await adaptador.enviar("5585999999999", "Resposta da IA", { automatica: true });
  await adaptador.enviar("5585999999999", "Ligue 192", { automatica: true, urgente: true });
  await adaptador.enviar("5585999999999", "Da atendente", { automatica: false, urgente: false });
  assert.deepEqual(enviadas[0][2], { automatica: true });
  assert.deepEqual(enviadas[1][2], { automatica: true, urgente: true });
  assert.equal(enviadas[2].length, 2); // atendente, sem urgência: nada a mais
});

test("WEB: envio desconectado ou fora da lista falha sem enviar", async () => {
  const { client, enviadas, adaptador } = preparar();
  assert.equal((await adaptador.enviar("5585999999999", "Oi")).statusEntrega, "FALHOU");
  client.emit("ready");
  assert.equal((await adaptador.enviar("5511999999999", "Oi")).statusEntrega, "FALHOU");
  client.emit("disconnected");
  assert.equal((await adaptador.enviar("5585999999999", "Oi")).statusEntrega, "FALHOU");
  assert.equal(enviadas.length, 0);
});

test("WEB: configuração exige lista, aceita setor vazio (números pelo painel) e recusa produção", () => {
  const env = { DATABASE_URL: "x", JWT_SEGREDO: "a".repeat(40), GEMINI_API_KEY: "x", WHATSAPP_PROVEDOR: "web", WHATSAPP_TESTE_NUMEROS: "5585999999999", WHATSAPP_TESTE_SETOR_ID: "1" };
  assert.deepEqual(conferirConfiguracao(env).erros, []);
  assert.ok(conferirConfiguracao({ ...env, NODE_ENV: "production" }).erros.length);
  assert.ok(conferirConfiguracao({ ...env, WHATSAPP_TESTE_NUMEROS: "" }).erros.length);
  assert.deepEqual(conferirConfiguracao({ ...env, WHATSAPP_TESTE_SETOR_ID: "" }).erros, []); // agora é opcional
  assert.ok(conferirConfiguracao({ ...env, WHATSAPP_TESTE_SETOR_ID: "abc" }).erros.length);
});

test("WEB: recebe foto (com legenda) e manda áudio gravado como mensagem de voz", async () => {
  const client = new EventEmitter();
  const recebidas = [], enviadas = [];
  client.sendMessage = async (...args) => { enviadas.push(args); return { id: { _serialized: "saida" } }; };
  // MessageMedia de mentira: guarda o que recebeu
  class MessageMedia { constructor(mimetype, data, filename) { Object.assign(this, { mimetype, data, filename }); } }
  const adaptador = criarAdaptadorWeb({ client, permitidos: new Set(["5585999999999"]), receber: async (m) => recebidas.push(m), setorId: 2, MessageMedia, diagnosticar: () => {} });
  client.emit("ready");

  await adaptador.processar({
    from: "5585999999999@c.us", type: "image", hasMedia: true, body: "exame de ontem", id: { _serialized: "foto1" },
    downloadMedia: async () => ({ mimetype: "image/jpeg", data: Buffer.from("JPEG!").toString("base64"), filename: null }),
  });
  assert.equal(recebidas[0].texto, "exame de ontem");
  assert.equal(recebidas[0].anexo.mime, "image/jpeg");
  assert.equal(recebidas[0].anexo.buffer.toString(), "JPEG!");

  const r = await adaptador.enviarAnexo("5585999999999", { buffer: Buffer.from("OGG"), mime: "audio/ogg", nome: "audio.ogg", tipo: "AUDIO", legenda: "" });
  assert.equal(r.statusEntrega, "ENVIADA");
  const [destino, midia, opcoes] = enviadas[0];
  assert.equal(destino, "5585999999999@c.us");
  assert.equal(midia.mimetype, "audio/ogg");
  assert.equal(Buffer.from(midia.data, "base64").toString(), "OGG");
  assert.equal(opcoes.sendAudioAsVoice, true);

  // Número fora da lista de testes: nunca envia
  const fora = await adaptador.enviarAnexo("5511000000000", { buffer: Buffer.from("x"), mime: "image/png", nome: "a.png", tipo: "IMAGEM" });
  assert.equal(fora.statusEntrega, "FALHOU");
  assert.equal(enviadas.length, 1);
});

test("WEB: manda o nome do perfil e uma função que busca a foto (só quando pedida)", async () => {
  const client = new EventEmitter();
  const recebidas = [];
  const adaptador = criarAdaptadorWeb({ client, permitidos: new Set(["5585999999999"]), receber: async (m) => recebidas.push(m), setorId: 2, diagnosticar: () => {} });
  client.emit("ready");
  let pediuFoto = 0;
  const contato = { pushname: "Mari 🌸", getProfilePicUrl: async () => { pediuFoto++; return null; } }; // sem foto (privacidade)
  await adaptador.processar({ from: "5585999999999@c.us", type: "chat", body: "Olá", id: { _serialized: "p1" }, getContact: async () => contato });
  assert.equal(recebidas[0].nomePerfil, "Mari 🌸");
  assert.equal(typeof recebidas[0].buscarFoto, "function");
  assert.equal(pediuFoto, 0); // ainda não buscou: quem decide é o conversa.js
  assert.equal(await recebidas[0].buscarFoto(), null); // sem foto = null
  assert.equal(pediuFoto, 1);
});

test("WEB: tiques — entregue e lida chegam ao sistema; mensagens do contato são ignoradas", async () => {
  const client = new EventEmitter();
  const entregas = [];
  criarAdaptadorWeb({ client, permitidos: new Set(), receber: async () => {}, setorId: 1, diagnosticar: () => {}, aoEvento: { entrega: async (e) => entregas.push(e) } });
  client.emit("message_ack", { fromMe: true, id: { _serialized: "m1" } }, 2);
  client.emit("message_ack", { fromMe: true, id: { _serialized: "m1" } }, 3);
  client.emit("message_ack", { fromMe: true, id: { _serialized: "m2" } }, 4); // áudio ouvido = lida
  client.emit("message_ack", { fromMe: false, id: { _serialized: "m3" } }, 3); // do contato: ignora
  client.emit("message_ack", { fromMe: true, id: { _serialized: "m4" } }, 0); // 0 = ainda no celular: ignora
  assert.deepEqual(entregas, [
    { idExterno: "web:m1", status: "delivered" },
    { idExterno: "web:m1", status: "read" },
    { idExterno: "web:m2", status: "read" },
  ]);
});

// ============================================================
// GERENTE: vários números ao mesmo tempo (um por setor)
// Clientes "de mentira": um EventEmitter que anota o que foi pedido a ele.
// ============================================================
function prepararGerente({ salvos = [] } = {}) {
  const clientes = new Map(); // setorId → client de mentira
  const apagadas = [];
  const recebidas = [];
  const gerente = criarGerenteWeb({
    criarCliente: (setorId, opcoes = {}) => {
      const client = new EventEmitter();
      Object.assign(client, {
        opcoes, // o que o gerente pediu ao criar (ex.: { telefone })
        iniciou: 0, saiu: 0, fechou: 0,
        initialize: async () => { client.iniciou++; },
        logout: async () => { client.saiu++; },
        destroy: async () => { client.fechou++; },
        sendMessage: async (destino, texto) => ({ id: { _serialized: `saida-${setorId}` }, destino, texto }),
      });
      clientes.set(setorId, client);
      return client;
    },
    gerarImagemQr: async (codigo) => `data:image/png;base64,${codigo}`,
    permitidos: new Set(["5585999999999"]),
    receber: async (m) => recebidas.push(m),
    temSessaoSalva: (setorId) => salvos.includes(setorId),
    apagarSessao: async (setorId) => apagadas.push(setorId),
    diagnosticar: () => {},
  });
  // "Escaneou o QR": o WhatsApp avisa ready e informa o número conectado
  const escanear = (setorId, numero) => {
    const client = clientes.get(setorId);
    client.info = { wid: { user: numero } };
    client.emit("ready");
  };
  const esperar = () => new Promise((r) => setImmediate(r)); // deixa os "await" internos terminarem
  return { gerente, clientes, apagadas, recebidas, escanear, esperar };
}

test("GERENTE: conectar mostra o QR, e ao escanear fica conectado com o número", async () => {
  const { gerente, clientes, escanear, esperar } = prepararGerente();
  assert.equal(gerente.situacao(1).estado, "DESCONECTADO");
  assert.equal(gerente.conectar(1).estado, "INICIANDO");
  assert.equal(clientes.get(1).iniciou, 1);

  clientes.get(1).emit("qr", "CODIGO1");
  await esperar();
  assert.equal(gerente.situacao(1).estado, "AGUARDANDO_QR");
  assert.equal(gerente.situacao(1).qr, "data:image/png;base64,CODIGO1");

  // Clicar de novo enquanto espera não abre um 2º navegador
  gerente.conectar(1);
  assert.equal(clientes.get(1).iniciou, 1);

  escanear(1, "5585900000001");
  assert.deepEqual(gerente.situacao(1), { estado: "CONECTADO", qr: null, codigo: null, numero: "5585900000001", erro: null });
});

test("GERENTE: dois setores ao mesmo tempo, e cada resposta sai pelo número do seu setor", async () => {
  const { gerente, clientes, recebidas, escanear } = prepararGerente();
  gerente.conectar(1);
  gerente.conectar(2);
  escanear(1, "5585900000001");
  escanear(2, "5585900000002");
  assert.equal(gerente.situacao(1).estado, "CONECTADO");
  assert.equal(gerente.situacao(2).estado, "CONECTADO");

  // Mensagem que chega no número do setor 2 entra no setor 2
  await gerente.adaptadorDo(2).processar({ from: "5585999999999@c.us", type: "chat", body: "Oi", id: { _serialized: "e1" } });
  assert.equal(recebidas[0].setorId, 2);

  // Envio pelo setor 1 usa o client do setor 1
  const r = await gerente.adaptadorDo(1).enviar("5585999999999", "Olá");
  assert.equal(r.idExterno, "web:saida-1");
  assert.equal(gerente.adaptadorDo(3), undefined); // setor sem WhatsApp: nada para enviar
  assert.ok(clientes.get(1) !== clientes.get(2));
});

test("GERENTE: o mesmo celular não pode ficar em dois setores", async () => {
  const { gerente, clientes, escanear } = prepararGerente();
  gerente.conectar(1);
  escanear(1, "5585900000001");
  gerente.conectar(2);
  escanear(2, "5585900000001"); // escaneou com o mesmo celular
  assert.equal(gerente.situacao(2).estado, "DESCONECTADO");
  assert.match(gerente.situacao(2).erro, /outro setor/);
  assert.equal(clientes.get(2).saiu, 1); // tirou o aparelho extra do celular
  assert.equal(gerente.situacao(1).estado, "CONECTADO"); // o primeiro continua
});

test("GERENTE: desconectar tira o aparelho, fecha o navegador e apaga o login salvo", async () => {
  const { gerente, clientes, apagadas, escanear } = prepararGerente();
  gerente.conectar(1);
  escanear(1, "5585900000001");
  const client = clientes.get(1);
  assert.equal((await gerente.desconectar(1)).estado, "DESCONECTADO");
  assert.equal(client.saiu, 1);
  assert.equal(client.fechou, 1);
  assert.deepEqual(apagadas, [1]);
  // Eventos atrasados da conexão velha não "ressuscitam" o setor
  client.emit("ready");
  assert.equal(gerente.situacao(1).estado, "DESCONECTADO");
});

test("GERENTE: removido pelo celular vira desconectado com o motivo; ao ligar, religa só quem tem login salvo", async () => {
  const { gerente, clientes, escanear } = prepararGerente({ salvos: [2] });
  gerente.religarSalvos([1, 2, 3]);
  assert.deepEqual([...clientes.keys()], [2]); // só o setor 2 já tinha escaneado
  escanear(2, "5585900000002");
  clientes.get(2).emit("disconnected", "LOGOUT");
  assert.equal(gerente.situacao(2).estado, "DESCONECTADO");
  assert.match(gerente.situacao(2).erro, /pelo celular/);
  assert.equal(clientes.get(2).fechou, 1);
});

test("GERENTE: falha ao abrir o navegador aparece como erro no painel", async () => {
  let fechou = 0;
  const gerente = criarGerenteWeb({
    criarCliente: () => Object.assign(new EventEmitter(), {
      initialize: async () => { throw new Error("sem navegador"); },
      destroy: async () => { fechou++; },
    }),
    gerarImagemQr: async () => null,
    permitidos: new Set(),
    receber: async () => {},
    diagnosticar: () => {},
  });
  gerente.conectar(1);
  await new Promise((r) => setImmediate(r));
  assert.equal(gerente.situacao(1).estado, "DESCONECTADO");
  assert.match(gerente.situacao(1).erro, /sem navegador/);
  assert.equal(fechou, 1);
});

test("GERENTE: conectar pelo número mostra o código de 8 letras (com tracinho) e ao confirmar fica conectado", () => {
  const { gerente, clientes, escanear } = prepararGerente();
  gerente.conectar(1, { telefone: "558581234567" });
  assert.deepEqual(clientes.get(1).opcoes, { telefone: "558581234567" });
  clientes.get(1).emit("code", "ABCD1234");
  assert.equal(gerente.situacao(1).estado, "AGUARDANDO_CODIGO");
  assert.equal(gerente.situacao(1).codigo, "ABCD-1234");
  escanear(1, "558581234567"); // digitou o código no celular
  assert.deepEqual(gerente.situacao(1), { estado: "CONECTADO", qr: null, codigo: null, numero: "558581234567", erro: null });
});

// ---------- Aba Grupos ----------
test("WEB: mensagem de grupo vai para a aba Grupos (sem IA e sem a lista de teste), com mídia", async () => {
  const client = new EventEmitter();
  const recebidas = [], deGrupo = [], sincronizadas = [];
  client.getGroups = async () => [{ jid: "1@g.us", nome: "Equipe", participantes: 4 }];
  const aoEvento = {
    grupoMensagem: async (m) => deGrupo.push(m),
    grupos: async (g) => sincronizadas.push(g),
  };
  criarAdaptadorWeb({ client, permitidos: new Set(), receber: async (m) => recebidas.push(m), setorId: 3, aoEvento });
  client.emit("ready");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sincronizadas, [{ setorId: 3, grupos: [{ jid: "1@g.us", nome: "Equipe", participantes: 4 }], completa: true }]);

  const base = { from: "1@g.us", id: { _serialized: "false_1@g.us_A" }, autorNome: "Carla", autorTelefone: "5585911112222" };
  client.emit("group_message", { ...base, type: "chat", body: "Paciente sem curativo" });
  client.emit("group_message", { ...base, id: { _serialized: "false_1@g.us_B" }, type: "image", hasMedia: true, body: "foto", downloadMedia: async () => ({ mimetype: "image/png", data: "AAAA" }) });
  client.emit("group_message", { ...base, type: "e2e_notification", body: "" }); // aviso do sistema: ignora
  client.emit("groups_update", [{ jid: "1@g.us", nome: "Equipe Noite" }]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(recebidas.length, 0); // nada para a IA
  assert.deepEqual(deGrupo[0], { setorId: 3, grupoJid: "1@g.us", idExterno: "web:false_1@g.us_A", daClinica: false, autorNome: "Carla", autorTelefone: "5585911112222", texto: "Paciente sem curativo" });
  assert.equal(deGrupo[1].anexo.mime, "image/png");
  assert.equal(deGrupo[1].texto, "foto");
  assert.equal(deGrupo.length, 2);
  assert.deepEqual(sincronizadas[1], { setorId: 3, grupos: [{ jid: "1@g.us", nome: "Equipe Noite" }], completa: false });
});

test("WEB: escrever num grupo (só jid de grupo, só conectado)", async () => {
  const { client, enviadas, adaptador } = preparar();
  assert.equal((await adaptador.enviarGrupo("1@g.us", "Oi")).statusEntrega, "FALHOU"); // ainda não conectou
  client.emit("ready");
  assert.deepEqual(await adaptador.enviarGrupo("1@g.us", "Oi"), { idExterno: "web:saida", statusEntrega: "ENVIADA" });
  assert.equal((await adaptador.enviarGrupo("5585999999999@c.us", "Oi")).statusEntrega, "FALHOU");
  assert.deepEqual(enviadas, [["1@g.us", "Oi"]]);
});
