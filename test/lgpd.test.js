// ============================================================
// lgpd.test.js — direitos do titular (exportar e apagar) e prazo de guarda.
// No banco de teste: juliana é ADMIN, fernanda é atendente comum.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { limparAntigos } from "../src/lgpd.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco();
});

const diasAtras = (dias) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

// Cria direto no banco: contato + atendimento (com 2 mensagens) ligado a um paciente
async function criarContatoComConversa(telefone, paciente, { fechadoHaDias } = {}) {
  const contato = await prisma.contato.create({ data: { telefone, nome: `Contato ${telefone}` } });
  if (paciente) {
    await prisma.vinculo.create({ data: { contatoId: contato.id, pacienteId: paciente.id, parentesco: "Filha" } });
  }
  const atendimento = await prisma.atendimento.create({
    data: {
      setorId: setor.id,
      setorEntradaId: setor.id,
      contatoId: contato.id,
      pacienteId: paciente?.id ?? null,
      canal: "SIMULADOR",
      status: fechadoHaDias !== undefined ? "FECHADO" : "AGUARDANDO",
      fechadoEm: fechadoHaDias !== undefined ? diasAtras(fechadoHaDias) : null,
      mensagens: {
        create: [
          { remetente: "CONTATO", texto: "oi, minha mãe precisa de curativo" },
          { remetente: "IA", texto: "Vou passar para a equipe." },
        ],
      },
    },
  });
  return { contato, atendimento };
}

// ---------- Exportar ----------

test("EXPORTAR: o admin baixa tudo o que existe sobre o contato; atendente comum não", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const paciente = await prisma.paciente.create({ data: { nome: "Rosa Lima", cpf: "11122233344" } });
  const { contato } = await criarContatoComConversa("5511966660001", paciente);

  assert.equal((await pedido(url, `/api/admin/contatos/${contato.id}/exportar`, { cookie: fernanda })).status, 403);

  const r = await pedido(url, `/api/admin/contatos/${contato.id}/exportar`, { cookie: juliana });
  assert.equal(r.status, 200);
  assert.equal(r.dados.contato.telefone, "5511966660001");
  assert.equal(r.dados.pacientes[0].nome, "Rosa Lima");
  assert.equal(r.dados.atendimentos[0].mensagens.length, 2);

  assert.equal((await pedido(url, "/api/admin/contatos/9999/exportar", { cookie: juliana })).status, 404);
});

// ---------- Apagar ----------

test("APAGAR: sem a palavra de confirmação, nada é apagado", async () => {
  const juliana = await entrar(url, "juliana");
  const { contato } = await criarContatoComConversa("5511966660002");
  const r = await pedido(url, `/api/admin/contatos/${contato.id}`, { metodo: "DELETE", cookie: juliana, corpo: {} });
  assert.equal(r.status, 400);
  assert.ok(await prisma.contato.findUnique({ where: { id: contato.id } }));
});

test("APAGAR: apaga contato, conversas e o paciente que era só dele; mantém paciente de outro contato", async () => {
  const juliana = await entrar(url, "juliana");
  const pacienteSo = await prisma.paciente.create({ data: { nome: "Só do Contato A" } });
  const pacienteCompartilhado = await prisma.paciente.create({ data: { nome: "Compartilhado" } });

  const { contato: a } = await criarContatoComConversa("5511966660003", pacienteSo);
  await prisma.vinculo.create({ data: { contatoId: a.id, pacienteId: pacienteCompartilhado.id } });
  await criarContatoComConversa("5511966660004", pacienteCompartilhado); // contato B também cuida dele

  const r = await pedido(url, `/api/admin/contatos/${a.id}`, {
    metodo: "DELETE", cookie: juliana, corpo: { confirmacao: "APAGAR" },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados, { atendimentos: 1, mensagens: 2, pacientes: 1 });

  assert.equal(await prisma.contato.findUnique({ where: { id: a.id } }), null);
  assert.equal(await prisma.paciente.findUnique({ where: { id: pacienteSo.id } }), null);
  assert.ok(await prisma.paciente.findUnique({ where: { id: pacienteCompartilhado.id } })); // continua
  assert.equal(await prisma.contato.count(), 1); // só o B sobrou

  // O registro guarda a ação, mas não o telefone de quem foi apagado
  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "apagou_dados_contato" } });
  assert.ok(registro);
  assert.ok(!registro.detalhe.includes("5511966660003"));
});

// ---------- Prazo de guarda ----------

test("PRAZO DE GUARDA: apaga só as conversas encerradas há mais tempo que o prazo", async () => {
  const antigo = await criarContatoComConversa("5511966660010", null, { fechadoHaDias: 400 });
  const recente = await criarContatoComConversa("5511966660011", null, { fechadoHaDias: 10 });
  const aberto = await criarContatoComConversa("5511966660012"); // ainda na fila

  const resultado = await limparAntigos(365);
  assert.deepEqual(resultado, { atendimentos: 1, contatos: 1 });

  assert.equal(await prisma.atendimento.findUnique({ where: { id: antigo.atendimento.id } }), null);
  assert.equal(await prisma.contato.findUnique({ where: { id: antigo.contato.id } }), null);
  assert.ok(await prisma.atendimento.findUnique({ where: { id: recente.atendimento.id } }));
  assert.ok(await prisma.atendimento.findUnique({ where: { id: aberto.atendimento.id } }));
});

test("PRAZO DE GUARDA: contato com conversa antiga E conversa recente continua existindo", async () => {
  const { contato } = await criarContatoComConversa("5511966660020", null, { fechadoHaDias: 400 });
  await prisma.atendimento.create({
    data: { setorId: setor.id, setorEntradaId: setor.id, contatoId: contato.id, status: "AGUARDANDO", canal: "SIMULADOR" },
  });
  await limparAntigos(365);
  assert.ok(await prisma.contato.findUnique({ where: { id: contato.id } }));
  assert.equal(await prisma.atendimento.count({ where: { contatoId: contato.id } }), 1);
});
