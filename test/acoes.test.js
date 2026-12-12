// ============================================================
// acoes.test.js — responder, reagir, editar, apagar e encaminhar (como no WhatsApp).
// Usa o provedor "web" (o único que permite editar e apagar) e conversas do SIMULADOR.
// ============================================================
import "./usar-provedor-web.js"; // tem que ser o 1º import (veja o arquivo)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { reacaoDoContato, edicaoDoContato, apagadaPeloContato, comNomeDaAtendente } from "../src/conversa.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

// Uma conversa já ASSUMIDA pela Fernanda, com uma mensagem do contato e uma dela
async function conversaComigo(fernanda, telefone = "5511933330001") {
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { telefone, texto: "quero falar com uma atendente" },
  });
  const a = await prisma.atendimento.findFirst({ where: { contato: { telefone } } });
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const doContato = await prisma.mensagem.findFirst({ where: { atendimentoId: a.id, remetente: "CONTATO" } });
  const r = await pedido(url, `/api/atendimentos/${a.id}/mensagens`, {
    metodo: "POST",
    cookie: fernanda,
    corpo: { texto: "Olá, em que posso ajudar?" },
  });
  return { a, doContato, minha: await prisma.mensagem.findUnique({ where: { id: r.dados.id } }) };
}

const lista = async (cookie, a) => (await pedido(url, `/api/atendimentos/${a.id}/mensagens`, { cookie })).dados;

test("RESPONDER: a resposta guarda a mensagem citada; citar de outra conversa é recusado", async () => {
  const fernanda = await entrar(url, "fernanda");
  const { a, doContato } = await conversaComigo(fernanda);
  const outra = await conversaComigo(fernanda, "5511933330002");

  const r = await pedido(url, `/api/atendimentos/${a.id}/mensagens`, {
    metodo: "POST",
    cookie: fernanda,
    corpo: { texto: "Sim, pode falar", respondeA: doContato.id },
  });
  assert.equal(r.status, 201);
  const resposta = (await lista(fernanda, a)).find((m) => m.id === r.dados.id);
  assert.equal(resposta.respondeA.id, doContato.id);
  assert.equal(resposta.respondeA.texto, "quero falar com uma atendente");

  const errada = await pedido(url, `/api/atendimentos/${a.id}/mensagens`, {
    metodo: "POST",
    cookie: fernanda,
    corpo: { texto: "x", respondeA: outra.doContato.id },
  });
  assert.equal(errada.status, 400);
});

test("REAGIR: uma reação da clínica por mensagem (troca e tira); só emoji; precisa ter assumido", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana");
  const { a, doContato } = await conversaComigo(fernanda);
  const reagir = (cookie, emoji) =>
    pedido(url, `/api/mensagens/${doContato.id}/reacao`, { metodo: "POST", cookie, corpo: { emoji } });

  assert.equal((await reagir(fernanda, "👍")).status, 200);
  assert.equal((await reagir(fernanda, "❤️")).status, 200);
  let msg = (await lista(fernanda, a)).find((m) => m.id === doContato.id);
  assert.deepEqual(msg.reacoes, [{ emoji: "❤️", deContato: false }]); // trocou, não somou

  assert.equal((await reagir(fernanda, "")).status, 200); // tirou
  msg = (await lista(fernanda, a)).find((m) => m.id === doContato.id);
  assert.deepEqual(msg.reacoes, []);

  assert.equal((await reagir(fernanda, "abc")).status, 400);
  assert.equal((await reagir(juliana, "👍")).status, 403); // não assumiu esta conversa
});

test("EDITAR: só a própria mensagem de texto, até 15 minutos", async () => {
  const fernanda = await entrar(url, "fernanda");
  const { a, doContato, minha } = await conversaComigo(fernanda);
  const editar = (id, texto) => pedido(url, `/api/mensagens/${id}`, { metodo: "PATCH", cookie: fernanda, corpo: { texto } });

  assert.equal((await editar(minha.id, "Olá! Como posso ajudar?")).status, 200);
  const editada = (await lista(fernanda, a)).find((m) => m.id === minha.id);
  assert.equal(editada.texto, "Olá! Como posso ajudar?");
  assert.equal(editada.editada, true);

  assert.equal((await editar(doContato.id, "mudei o que o contato disse")).status, 403);
  assert.equal((await editar(minha.id, "   ")).status, 400);
  // Passou do prazo
  await prisma.mensagem.update({ where: { id: minha.id }, data: { enviadaEm: new Date(Date.now() - 16 * 60 * 1000) } });
  assert.equal((await editar(minha.id, "tarde demais")).status, 403);
  assert.equal((await lista(fernanda, a)).find((m) => m.id === minha.id).pode.editar, false);
});

test("APAGAR: some do painel (\"apagada\"), mas o texto original fica no banco", async () => {
  const fernanda = await entrar(url, "fernanda");
  const { a, doContato, minha } = await conversaComigo(fernanda);

  assert.equal((await pedido(url, `/api/mensagens/${doContato.id}`, { metodo: "DELETE", cookie: fernanda })).status, 403);
  assert.equal((await pedido(url, `/api/mensagens/${minha.id}`, { metodo: "DELETE", cookie: fernanda })).status, 200);

  const naTela = (await lista(fernanda, a)).find((m) => m.id === minha.id);
  assert.equal(naTela.apagada, true);
  assert.equal(naTela.texto, "");
  assert.deepEqual(naTela.pode, { reagir: false, responder: false, editar: false, apagar: false });
  const noBanco = await prisma.mensagem.findUnique({ where: { id: minha.id } });
  assert.equal(noBanco.texto, "Olá, em que posso ajudar?");
  assert.ok(noBanco.apagadaEm);
  // Apagar de novo: já está apagada
  assert.equal((await pedido(url, `/api/mensagens/${minha.id}`, { metodo: "DELETE", cookie: fernanda })).status, 403);
});

test("ENCAMINHAR: copia texto para outra conversa minha, marcado como encaminhada", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana");
  const origem = await conversaComigo(fernanda);
  const destino = await conversaComigo(fernanda, "5511933330002");

  const r = await pedido(url, "/api/mensagens/encaminhar", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { ids: [origem.doContato.id, origem.minha.id], destinoId: destino.a.id },
  });
  assert.equal(r.status, 200);
  const encaminhadas = (await lista(fernanda, destino.a)).filter((m) => m.encaminhada);
  assert.deepEqual(encaminhadas.map((m) => m.texto), ["quero falar com uma atendente", "Olá, em que posso ajudar?"]);

  // Destino que não está com quem encaminha
  const daJuliana = await conversaComigo(juliana, "5511933330003");
  const negado = await pedido(url, "/api/mensagens/encaminhar", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { ids: [origem.doContato.id], destinoId: daJuliana.a.id },
  });
  assert.equal(negado.status, 403);
  assert.equal(
    (await pedido(url, "/api/mensagens/encaminhar", { metodo: "POST", cookie: fernanda, corpo: { ids: [], destinoId: destino.a.id } })).status,
    400
  );
});

test("CONTATO: reação, edição e 'apagar para todos' feitos no celular aparecem no painel", async () => {
  const fernanda = await entrar(url, "fernanda");
  const { a, doContato, minha } = await conversaComigo(fernanda);
  await prisma.mensagem.update({ where: { id: doContato.id }, data: { idExterno: "web:contato1" } });
  await prisma.mensagem.update({ where: { id: minha.id }, data: { idExterno: "web:clinica1" } });

  await reacaoDoContato({ idExterno: "web:clinica1", emoji: "🙏" });
  await edicaoDoContato({ idExterno: "web:contato1", texto: "quero falar com a enfermeira" });
  let msgs = await lista(fernanda, a);
  assert.deepEqual(msgs.find((m) => m.id === minha.id).reacoes, [{ emoji: "🙏", deContato: true }]);
  const editada = msgs.find((m) => m.id === doContato.id);
  assert.equal(editada.texto, "quero falar com a enfermeira");
  assert.equal(editada.editada, true);

  // O contato NÃO consegue "editar" uma mensagem da clínica por aqui
  await edicaoDoContato({ idExterno: "web:clinica1", texto: "hackeado" });
  await apagadaPeloContato({ idExterno: "web:contato1" });
  msgs = await lista(fernanda, a);
  assert.equal(msgs.find((m) => m.id === minha.id).texto, "Olá, em que posso ajudar?");
  assert.equal(msgs.find((m) => m.id === doContato.id).apagada, true);
});

test("NOME DA ATENDENTE: no WhatsApp o nome vem em negrito numa linha e o texto na linha de baixo", () => {
  assert.equal(comNomeDaAtendente("Juliana", "Bom dia!"), "*Juliana:*\nBom dia!");
});

test("TRAVA: quem não assumiu a conversa não consegue enviar mensagem (403) e nada é salvo", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana"); // mesmo setor, mas a conversa é da Fernanda
  const { a } = await conversaComigo(fernanda);
  const antes = await prisma.mensagem.count({ where: { atendimentoId: a.id } });

  const r = await pedido(url, `/api/atendimentos/${a.id}/mensagens`, {
    metodo: "POST",
    cookie: juliana,
    corpo: { texto: "😊 tentando responder a conversa da colega" },
  });
  assert.equal(r.status, 403);
  assert.equal(await prisma.mensagem.count({ where: { atendimentoId: a.id } }), antes);
});
