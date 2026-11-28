// ============================================================
// setores.test.js — vários setores e TRANSFERÊNCIA entre eles.
//
// O que precisa ser verdade:
//   - cada setor só vê as próprias conversas
//   - transferir tira a conversa de um setor e põe na FILA do outro
//   - o contato recebe um aviso, e o motivo fica só como nota interna
//   - depois de transferir, a mensagem nova do contato cai na MESMA conversa
//     (porque ele continua escrevendo para o mesmo número)
//   - só pode transferir quem tem direito (regras na rota)
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, central, financeiro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});

// Banco limpo + um 2º setor (Financeiro) com a atendente "roberto"
beforeEach(async () => {
  central = await prepararBanco(); // "Setor de Teste": juliana (admin) e fernanda
  financeiro = await prisma.setor.create({
    data: { nome: "Financeiro", telefoneWhatsapp: "15550000002", whatsappPhoneNumberId: "888" },
  });
  await prisma.atendente.create({
    data: {
      nome: "Roberto",
      usuario: "roberto",
      senhaHash: await bcrypt.hash(SENHA, 4),
      setorId: financeiro.id,
    },
  });
});

// O contato escreve pelo simulador para o número da Central.
// Pedir "atendente" manda a conversa direto para a fila (AGUARDANDO), sem depender da IA.
async function conversaNaFila(cookie, telefone = "5511955550001") {
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie,
    corpo: { telefone, texto: "Quero falar com uma atendente sobre o boleto", nome: "Maria", setorId: central.id },
  });
  return prisma.atendimento.findFirst({ where: { contato: { telefone } } });
}

function transferir(cookie, id, corpo) {
  return pedido(url, `/api/atendimentos/${id}/transferir`, { metodo: "PATCH", cookie, corpo });
}

test("SETORES: a lista para transferir traz todos os setores e marca o meu", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, "/api/atendimentos/setores", { cookie: juliana });
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.dados.map((s) => [s.nome, s.meu]),
    [["Setor de Teste", true], ["Financeiro", false]]
  );
});

test("TRANSFERIR: da fila da Central para a fila do Financeiro", async () => {
  const fernanda = await entrar(url, "fernanda");
  const roberto = await entrar(url, "roberto");
  const a = await conversaNaFila(fernanda);
  assert.equal(a.status, "AGUARDANDO");

  // Antes: o Financeiro não enxerga a conversa
  assert.equal((await pedido(url, `/api/atendimentos/${a.id}`, { cookie: roberto })).status, 404);

  const r = await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "Assunto de boleto" });
  assert.equal(r.status, 200);

  const depois = await prisma.atendimento.findUnique({
    where: { id: a.id },
    include: { mensagens: { orderBy: { id: "asc" } } },
  });
  assert.equal(depois.setorId, financeiro.id); // quem cuida mudou
  assert.equal(depois.setorEntradaId, central.id); // o número de entrada NÃO muda
  assert.equal(depois.status, "AGUARDANDO");
  assert.equal(depois.atendenteId, null);

  // Nota interna com o motivo + aviso para o contato SEM o motivo
  const nota = depois.mensagens.find((m) => m.remetente === "SISTEMA");
  assert.match(nota.texto, /Fernanda transferiu de Setor de Teste para Financeiro\. Motivo: Assunto de boleto/);
  const aviso = depois.mensagens.at(-1);
  assert.equal(aviso.remetente, "IA");
  assert.match(aviso.texto, /encaminhada para o setor \*Financeiro\*/);
  assert.doesNotMatch(aviso.texto, /boleto/);

  // Agora: a Central não vê mais, o Financeiro vê na fila
  assert.equal((await pedido(url, `/api/atendimentos/${a.id}`, { cookie: fernanda })).status, 404);
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: roberto });
  assert.deepEqual(fila.dados.map((x) => x.id), [a.id]);

  // E fica no registro de acesso (LGPD)
  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "transferiu" } });
  assert.equal(registro.detalhe, "Setor de Teste → Financeiro");
});

test("TRANSFERIR: mensagem nova do contato cai na MESMA conversa (agora no Financeiro)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await transferir(fernanda, a.id, { setorId: financeiro.id });

  // O contato continua escrevendo para o número da Central
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { telefone: "5511955550001", texto: "Alguém aí?", setorId: central.id },
  });

  assert.equal(await prisma.atendimento.count(), 1); // não abriu outra conversa
  const ultima = await prisma.mensagem.findFirst({ where: { atendimentoId: a.id }, orderBy: { id: "desc" } });
  assert.equal(ultima.texto, "Alguém aí?");
});

test("TRANSFERIR: o simulador (celular do contato) não mostra a nota interna", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "segredo interno" });

  const r = await pedido(url, `/api/simulador/conversa?telefone=5511955550001&setorId=${central.id}`, {
    cookie: fernanda,
  });
  assert.ok(r.dados.length > 0);
  assert.ok(r.dados.every((m) => m.remetente !== "SISTEMA"));
  assert.ok(r.dados.every((m) => !m.texto.includes("segredo interno")));
});

test("TRANSFERIR: em atendimento, só quem assumiu (ou admin) pode transferir", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana"); // admin
  const a = await conversaNaFila(fernanda);
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });

  // Outra atendente que não é admin: crio uma 3ª pessoa na Central
  await prisma.atendente.create({
    data: { nome: "Carla", usuario: "carla", senhaHash: await bcrypt.hash(SENHA, 4), setorId: central.id },
  });
  const carla = await entrar(url, "carla");
  assert.equal((await transferir(carla, a.id, { setorId: financeiro.id })).status, 409);

  // A admin pode
  assert.equal((await transferir(juliana, a.id, { setorId: financeiro.id })).status, 200);
});

test("TRANSFERIR: conversa ainda com a IA não pode ser transferida", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await prisma.atendimento.update({ where: { id: a.id }, data: { status: "IA_ATENDENDO" } });
  assert.equal((await transferir(fernanda, a.id, { setorId: financeiro.id })).status, 409);
});

test("TRANSFERIR: pedidos inválidos são recusados", async () => {
  const fernanda = await entrar(url, "fernanda");
  const roberto = await entrar(url, "roberto");
  const a = await conversaNaFila(fernanda);

  // Sem setor, setor que não existe, o próprio setor, motivo gigante
  assert.equal((await transferir(fernanda, a.id, {})).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: 9999 })).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: central.id })).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "x".repeat(501) })).status, 400);

  // Atendente de OUTRO setor não consegue nem ver (404), muito menos transferir
  assert.equal((await transferir(roberto, a.id, { setorId: financeiro.id })).status, 404);

  // Nada mudou
  const igual = await prisma.atendimento.findUnique({ where: { id: a.id } });
  assert.equal(igual.setorId, central.id);
});

test("SETORES: o mesmo contato escrevendo para 2 números diferentes = 2 conversas", async () => {
  const fernanda = await entrar(url, "fernanda");
  await conversaNaFila(fernanda);
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { telefone: "5511955550001", texto: "oi", setorId: financeiro.id },
  });
  const conversas = await prisma.atendimento.findMany({ orderBy: { id: "asc" } });
  assert.deepEqual(
    conversas.map((c) => [c.setorId, c.setorEntradaId]),
    [[central.id, central.id], [financeiro.id, financeiro.id]]
  );
});
