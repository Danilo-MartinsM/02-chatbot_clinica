import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { criarAdaptadorWeb, localizarNavegador } from "../src/whatsapp-web.js";
import { conferirConfiguracao } from "../src/config.js";

test("WEB: navegador explícito prevalece e caminho inválido tem erro claro", () => {
  assert.equal(localizarNavegador({ env: { WHATSAPP_TESTE_BROWSER_PATH: "browser" }, existe: (p) => p === "browser", padrao: "padrao" }), "browser");
  assert.throws(() => localizarNavegador({ env: { WHATSAPP_TESTE_BROWSER_PATH: "ausente" }, existe: () => false }), /WHATSAPP_TESTE_BROWSER_PATH/);
});

test("WEB: usa Chrome baixado primeiro e procura navegador do Windows se ausente", () => {
  assert.equal(localizarNavegador({ env: {}, padrao: "baixado", existe: (p) => p === "baixado" }), "baixado");
  assert.match(localizarNavegador({ env: {}, plataforma: "win32", existe: (p) => p.endsWith("msedge.exe") }), /msedge\.exe$/);
  assert.throws(() => localizarNavegador({ env: {}, plataforma: "linux", existe: () => false }), /browser:whatsapp-web/);
});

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

test("WEB: envio desconectado ou fora da lista falha sem enviar", async () => {
  const { client, enviadas, adaptador } = preparar();
  assert.equal((await adaptador.enviar("5585999999999", "Oi")).statusEntrega, "FALHOU");
  client.emit("ready");
  assert.equal((await adaptador.enviar("5511999999999", "Oi")).statusEntrega, "FALHOU");
  client.emit("disconnected");
  assert.equal((await adaptador.enviar("5585999999999", "Oi")).statusEntrega, "FALHOU");
  assert.equal(enviadas.length, 0);
});

test("WEB: configuração exige lista e setor e recusa produção", () => {
  const env = { DATABASE_URL: "x", JWT_SEGREDO: "a".repeat(40), GEMINI_API_KEY: "x", WHATSAPP_PROVEDOR: "web", WHATSAPP_TESTE_NUMEROS: "5585999999999", WHATSAPP_TESTE_SETOR_ID: "1" };
  assert.deepEqual(conferirConfiguracao(env).erros, []);
  assert.ok(conferirConfiguracao({ ...env, NODE_ENV: "production" }).erros.length);
  assert.ok(conferirConfiguracao({ ...env, WHATSAPP_TESTE_NUMEROS: "" }).erros.length);
  assert.ok(conferirConfiguracao({ ...env, WHATSAPP_TESTE_SETOR_ID: "" }).erros.length);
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
