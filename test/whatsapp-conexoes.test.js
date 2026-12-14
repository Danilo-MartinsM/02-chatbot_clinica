// ============================================================
// whatsapp-conexoes.test.js — rotas da seção "WhatsApp" da página Configurações.
// Roda com o provedor "web" (o import abaixo vem PRIMEIRO de propósito), mas
// sem ligar nenhum WhatsApp de verdade: o gerente não é iniciado nos testes.
// (As regras de conectar/desconectar são testadas em whatsapp-web.test.js, com
// clientes "de mentira".)
// ============================================================
import "./usar-provedor-web.js";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco()));

test("WHATSAPP: admin vê cada setor com a situação da conexão", async () => {
  const juliana = await entrar(url, "juliana"); // admin
  const r = await pedido(url, "/api/admin/whatsapp", { cookie: juliana });
  assert.equal(r.status, 200);
  assert.equal(r.dados.modoWeb, true);
  assert.equal(r.dados.iniciado, false); // nos testes o WhatsApp não liga
  assert.deepEqual(r.dados.setores, [
    { id: setor.id, nome: "Setor de Teste", telefoneWhatsapp: "15550000000", estado: "DESCONECTADO", qr: null, codigo: null, numero: null, erro: null },
  ]);
});

test("WHATSAPP: só admin pode ver e conectar", async () => {
  const fernanda = await entrar(url, "fernanda"); // não é admin
  assert.equal((await pedido(url, "/api/admin/whatsapp", { cookie: fernanda })).status, 403);
  const r = await pedido(url, `/api/admin/whatsapp/${setor.id}/conectar`, { metodo: "POST", cookie: fernanda });
  assert.equal(r.status, 403);
});

test("WHATSAPP: setor que não existe = 404; WhatsApp ainda não iniciado = 409 com o motivo", async () => {
  const juliana = await entrar(url, "juliana");
  assert.equal((await pedido(url, "/api/admin/whatsapp/999/conectar", { metodo: "POST", cookie: juliana })).status, 404);
  const r = await pedido(url, `/api/admin/whatsapp/${setor.id}/conectar`, { metodo: "POST", cookie: juliana });
  assert.equal(r.status, 409);
  assert.match(r.dados.erro, /ainda não iniciou/);
});

test("WHATSAPP: conectar pelo número recusa número inválido com 400", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, `/api/admin/whatsapp/${setor.id}/conectar`, { metodo: "POST", cookie: juliana, corpo: { telefone: "123" } });
  assert.equal(r.status, 400);
  assert.match(r.dados.erro, /DDI e DDD/);
});
