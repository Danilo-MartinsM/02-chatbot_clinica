// ============================================================
// recursos.test.js — histórico com busca, respostas rápidas e
// horário de funcionamento (com a mensagem de "fora do horário").
// No banco de teste: juliana é ADMIN, fernanda é atendente comum.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { horaLocal, MENSAGEM_FORA_HORARIO_PADRAO } from "../src/regras.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

// Cria um atendimento pelo simulador, assume e encerra (vai para o Histórico)
async function atendimentoEncerrado(cookie, telefone, nome) {
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST", cookie, corpo: { telefone, nome, texto: "quero falar com atendente" },
  });
  const { id } = await prisma.atendimento.findFirst({ where: { contato: { telefone } } });
  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie });
  await pedido(url, `/api/atendimentos/${id}/fechar`, { metodo: "PATCH", cookie });
  return id;
}

// ---------- Histórico ----------

test("HISTÓRICO: mostra só os encerrados, e a busca acha por nome e por telefone", async () => {
  const juliana = await entrar(url, "juliana");
  await atendimentoEncerrado(juliana, "5511977770001", "Roberta Alves");
  await atendimentoEncerrado(juliana, "5511977770002", "Carlos Dias");
  // um aberto, que NÃO pode aparecer no histórico
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST", cookie: juliana, corpo: { telefone: "5511977770003", nome: "Aberto", texto: "oi" },
  });

  let r = await pedido(url, "/api/atendimentos/historico", { cookie: juliana });
  assert.equal(r.dados.itens.length, 2);
  assert.equal(r.dados.temMais, false);

  r = await pedido(url, "/api/atendimentos/historico?busca=roberta", { cookie: juliana });
  assert.deepEqual(r.dados.itens.map((a) => a.nome), ["Roberta Alves"]);

  r = await pedido(url, "/api/atendimentos/historico?busca=770002", { cookie: juliana });
  assert.deepEqual(r.dados.itens.map((a) => a.nome), ["Carlos Dias"]);
});

test("HISTÓRICO: conversa encerrada pode ser lida, mas ninguém responde nem assume", async () => {
  const juliana = await entrar(url, "juliana");
  const id = await atendimentoEncerrado(juliana, "5511977770004", "Encerrada");
  assert.equal((await pedido(url, `/api/atendimentos/${id}/mensagens`, { cookie: juliana })).status, 200);
  const responder = await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "oi" },
  });
  assert.equal(responder.status, 403);
  const assumir = await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  assert.equal(assumir.status, 409);
});

// ---------- Respostas rápidas ----------

test("RESPOSTAS: o admin cadastra e apaga; todas leem; atendente comum não cadastra", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const nova = { titulo: "Endereço", texto: "Rua das Flores, 100" };
  const criar = (cookie, corpo) =>
    pedido(url, "/api/admin/respostas-rapidas", { metodo: "POST", cookie, corpo });

  assert.equal((await criar(fernanda, nova)).status, 403);
  assert.equal((await criar(juliana, { titulo: "", texto: "x" })).status, 400);
  const criada = await criar(juliana, nova);
  assert.equal(criada.status, 201);

  const lista = await pedido(url, "/api/respostas-rapidas", { cookie: fernanda });
  assert.deepEqual(lista.dados.map((x) => x.titulo), ["Endereço"]);

  const caminho = `/api/admin/respostas-rapidas/${criada.dados.id}`;
  assert.equal((await pedido(url, caminho, { metodo: "DELETE", cookie: juliana })).status, 200);
  assert.equal((await pedido(url, caminho, { metodo: "DELETE", cookie: juliana })).status, 404);
});

// ---------- Horário de funcionamento ----------

const salvarHorario = (cookie, corpo) =>
  pedido(url, "/api/admin/horario", { metodo: "PUT", cookie, corpo });

test("HORÁRIO: valida formato, ordem e dias", async () => {
  const juliana = await entrar(url, "juliana");
  const status = async (corpo) => (await salvarHorario(juliana, corpo)).status;
  assert.equal(await status({ horarioInicio: "8h", horarioFim: "18:00", diasAtendimento: "1" }), 400);
  assert.equal(await status({ horarioInicio: "18:00", horarioFim: "08:00", diasAtendimento: "1" }), 400);
  assert.equal(await status({ horarioInicio: "08:00", horarioFim: "18:00", diasAtendimento: "" }), 400);
  assert.equal(await status({ horarioInicio: "08:00", horarioFim: "18:00", diasAtendimento: "1,2" }), 200);
  // Vazio = sem horário (atende sempre)
  assert.equal(await status({ horarioInicio: "", horarioFim: "", diasAtendimento: "1" }), 200);
});

async function respostaAoPedirAtendente(cookie, telefone) {
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST", cookie, corpo: { telefone, texto: "quero falar com atendente" },
  });
  const a = await prisma.atendimento.findFirst({
    where: { contato: { telefone } },
    include: { mensagens: { where: { remetente: "IA" } } },
  });
  return a.mensagens.at(-1).texto;
}

test("HORÁRIO: fora do horário, ao passar para a fila, avisa que a equipe responde depois", async () => {
  const juliana = await entrar(url, "juliana");
  // Atende só "amanhã": então hoje está, com certeza, fora do horário
  const amanha = (horaLocal().dia + 1) % 7;
  await salvarHorario(juliana, { horarioInicio: "00:00", horarioFim: "23:59", diasAtendimento: String(amanha) });
  const texto = await respostaAoPedirAtendente(juliana, "5511977770010");
  assert.ok(texto.includes(MENSAGEM_FORA_HORARIO_PADRAO));
});

test("HORÁRIO: dentro do horário, não manda o aviso", async () => {
  const juliana = await entrar(url, "juliana");
  await salvarHorario(juliana, { horarioInicio: "00:00", horarioFim: "23:59", diasAtendimento: "0,1,2,3,4,5,6" });
  const texto = await respostaAoPedirAtendente(juliana, "5511977770011");
  assert.ok(!texto.includes(MENSAGEM_FORA_HORARIO_PADRAO));
});
