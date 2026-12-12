// ============================================================
// anteriores.test.js — "Conversas anteriores" do contato (drawer Dados).
//
// O que precisa ser verdade:
//   - lista as outras conversas do MESMO contato, só do MEU setor, as mais recentes primeiro
//   - não inclui a própria conversa; traz quem atendeu, como terminou e as etiquetas
//   - outro setor não consegue pedir a lista (404)
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco()));

test("ANTERIORES: outras conversas do contato no meu setor, com quem atendeu e etiquetas", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  const outroSetor = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000007" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outroSetor.id },
  });
  const contato = await prisma.contato.create({ data: { telefone: "5500940000001" } });
  const nova = (dados) =>
    prisma.atendimento.create({
      data: { setorEntradaId: setor.id, setorId: setor.id, contatoId: contato.id, canal: "SIMULADOR", ...dados },
    });
  const antiga = await nova({ status: "FECHADO", criadoEm: new Date("2026-12-01T10:00:00Z"), fechadoEm: new Date("2026-12-01T11:00:00Z"), atendenteId: juliana.id, triagem: "CONCLUIDA" });
  const meio = await nova({ status: "FECHADO", criadoEm: new Date("2026-12-05T10:00:00Z"), fechadoEm: new Date("2026-12-05T10:30:00Z") });
  const atual = await nova({ status: "AGUARDANDO" });
  // Do mesmo contato, mas de OUTRO setor: não aparece
  await prisma.atendimento.create({
    data: { status: "FECHADO", setorId: outroSetor.id, setorEntradaId: outroSetor.id, contatoId: contato.id, canal: "SIMULADOR" },
  });
  // Etiqueta na antiga
  const etiqueta = await prisma.etiqueta.create({ data: { nome: "Retorno", cor: "verde", setorId: setor.id } });
  await prisma.atendimentoEtiqueta.create({ data: { atendimentoId: antiga.id, etiquetaId: etiqueta.id } });

  const r = await pedido(url, `/api/atendimentos/${atual.id}/anteriores`, { cookie: fernanda });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.map((a) => a.id), [meio.id, antiga.id]); // mais recente primeiro, sem a atual
  assert.equal(r.dados[1].atendente, "Juliana");
  assert.equal(r.dados[1].triagem, "CONCLUIDA");
  assert.deepEqual(r.dados[1].etiquetas.map((e) => e.nome), ["Retorno"]);
  assert.equal(r.dados[0].atendente, null); // só com a IA

  const roberto = await entrar(url, "roberto");
  assert.equal((await pedido(url, `/api/atendimentos/${atual.id}/anteriores`, { cookie: roberto })).status, 404);
});
