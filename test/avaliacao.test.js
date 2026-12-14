// ============================================================
// avaliacao.test.js — nota de 1 a 5 depois que a atendente encerra.
//
// O que precisa ser verdade:
//   - DESLIGADA por padrão: encerrar não pergunta nada
//   - só admin liga/desliga (Configurações > Setores), e só com true/false
//   - ligada: ao encerrar, o robô pergunta; "nota 5" é guardada (nota, atendente, data),
//     o contato recebe UM agradecimento e NÃO abre conversa nova
//   - qualquer outra resposta segue o fluxo normal (conversa nova) e a nota é ignorada
//   - depois de 24 h, a nota não vale mais
//   - Métricas: média, quantas, quantas de cada nota e média por atendente (só do setor)
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";
import { PERGUNTA_AVALIACAO, AGRADECIMENTO_AVALIACAO } from "../src/regras.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco())); // juliana (admin) e fernanda

// O contato escreve pelo simulador
const contatoEscreve = (cookie, telefone, texto) =>
  pedido(url, "/api/simulador/mensagem", { metodo: "POST", cookie, corpo: { telefone, texto } });

// Uma conversa que a Fernanda assumiu e ENCERROU
async function encerradaPelaFernanda(fernanda, telefone) {
  await contatoEscreve(fernanda, telefone, "quero falar com uma atendente");
  const a = await prisma.atendimento.findFirst({ where: { contato: { telefone } } });
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const r = await pedido(url, `/api/atendimentos/${a.id}/fechar`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(r.status, 200);
  return a;
}

const ligarAvaliacao = async () =>
  prisma.setor.update({ where: { id: setor.id }, data: { pedirAvaliacao: true } });
const conversasDo = (telefone) =>
  prisma.atendimento.findMany({ where: { contato: { telefone } }, orderBy: { id: "asc" } });
const textosDa = async (a) =>
  (await prisma.mensagem.findMany({ where: { atendimentoId: a.id }, orderBy: { id: "asc" } })).map((m) => m.texto);

test("AVALIAÇÃO: desligada por padrão; só admin liga, e só com true/false", async () => {
  assert.equal(setor.pedirAvaliacao, false);
  const fernanda = await entrar(url, "fernanda");
  const a = await encerradaPelaFernanda(fernanda, "5500950000001");
  assert.ok(!(await textosDa(a)).includes(PERGUNTA_AVALIACAO)); // não perguntou nada
  assert.equal((await prisma.atendimento.findUnique({ where: { id: a.id } })).avaliacaoPedidaEm, null);

  const caminho = `/api/admin/setores/${setor.id}`;
  assert.equal((await pedido(url, caminho, { metodo: "PATCH", cookie: fernanda, corpo: { pedirAvaliacao: true } })).status, 403);
  const juliana = await entrar(url, "juliana");
  assert.equal((await pedido(url, caminho, { metodo: "PATCH", cookie: juliana, corpo: { pedirAvaliacao: "sim" } })).status, 400);
  assert.equal((await pedido(url, caminho, { metodo: "PATCH", cookie: juliana, corpo: { pedirAvaliacao: true } })).status, 200);
  const lista = await pedido(url, "/api/admin/setores", { cookie: juliana });
  assert.equal(lista.dados.find((s) => s.id === setor.id).pedirAvaliacao, true);
});

test("AVALIAÇÃO: ligada, pergunta ao encerrar; 'nota 5' é guardada e agradecida UMA vez", async () => {
  await ligarAvaliacao();
  const fernanda = await entrar(url, "fernanda");
  const telefone = "5500950000002";
  const a = await encerradaPelaFernanda(fernanda, telefone);
  assert.equal((await textosDa(a)).at(-1), PERGUNTA_AVALIACAO);

  await contatoEscreve(fernanda, telefone, "Nota 5");
  const avaliada = await prisma.atendimento.findUnique({ where: { id: a.id } });
  assert.equal(avaliada.avaliacao, 5);
  assert.ok(avaliada.avaliadoEm);
  assert.equal(avaliada.atendenteId, (await prisma.atendente.findUnique({ where: { usuario: "fernanda" } })).id);
  assert.equal(avaliada.status, "FECHADO"); // continua encerrada
  assert.equal((await conversasDo(telefone)).length, 1); // não abriu conversa nova
  assert.deepEqual((await textosDa(a)).slice(-2), ["Nota 5", AGRADECIMENTO_AVALIACAO]);

  // Outro "4" depois: já avaliou, então é uma conversa NOVA (e a nota não muda)
  await contatoEscreve(fernanda, telefone, "4");
  assert.equal((await prisma.atendimento.findUnique({ where: { id: a.id } })).avaliacao, 5);
  assert.equal((await conversasDo(telefone)).length, 2);
  assert.equal((await textosDa(a)).filter((t) => t === AGRADECIMENTO_AVALIACAO).length, 1);
});

test("AVALIAÇÃO: outra resposta segue o fluxo normal e a nota é ignorada; depois de 24 h não vale", async () => {
  await ligarAvaliacao();
  const fernanda = await entrar(url, "fernanda");

  // Respondeu outra coisa: conversa nova; um "5" depois cai nessa conversa nova
  const t1 = "5500950000003";
  const a = await encerradaPelaFernanda(fernanda, t1);
  await contatoEscreve(fernanda, t1, "obrigada, tenho outra dúvida");
  await contatoEscreve(fernanda, t1, "5");
  const conversas = await conversasDo(t1);
  assert.equal(conversas.length, 2);
  assert.equal(conversas[0].avaliacao, null);
  assert.deepEqual((await textosDa(conversas[1])).filter((t) => t === "5"), ["5"]);
  assert.ok(!(await textosDa(a)).includes("5"));

  // Passou do prazo: o "5" abre conversa nova
  const t2 = "5500950000004";
  const b = await encerradaPelaFernanda(fernanda, t2);
  await prisma.atendimento.update({
    where: { id: b.id },
    data: { avaliacaoPedidaEm: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });
  await contatoEscreve(fernanda, t2, "5");
  assert.equal((await prisma.atendimento.findUnique({ where: { id: b.id } })).avaliacao, null);
  assert.equal((await conversasDo(t2)).length, 2);
});

test("AVALIAÇÃO nas MÉTRICAS: média, quantas, distribuição e por atendente (só do meu setor)", async () => {
  const fernanda = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  const juliana = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  const outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000009" } });
  const roberto = await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outro.id },
  });
  let telefone = 5500950000100;
  const avaliada = async (setorId, atendenteId, avaliacao, diasAtras = 0) => {
    const contato = await prisma.contato.create({ data: { telefone: String(telefone++) } });
    const quando = new Date(Date.now() - diasAtras * 24 * 60 * 60 * 1000);
    return prisma.atendimento.create({
      data: {
        setorId, setorEntradaId: setorId, contatoId: contato.id, canal: "SIMULADOR",
        status: "FECHADO", atendenteId, avaliacao, avaliacaoPedidaEm: quando, avaliadoEm: quando,
      },
    });
  };
  await avaliada(setor.id, fernanda.id, 5);
  await avaliada(setor.id, fernanda.id, 4);
  await avaliada(setor.id, juliana.id, 2);
  await avaliada(setor.id, juliana.id, 1, 20); // fora dos 7 dias
  await avaliada(outro.id, roberto.id, 1); // outro setor

  const cookie = await entrar(url, "fernanda");
  const { avaliacao: av } = (await pedido(url, "/api/metricas?dias=7", { cookie })).dados;
  assert.equal(av.ligada, false);
  assert.equal(av.quantas, 3);
  assert.equal(av.media, 3.7); // (5 + 4 + 2) / 3 = 3,67
  assert.deepEqual(av.distribuicao, { 1: 0, 2: 1, 3: 0, 4: 1, 5: 1 });
  assert.deepEqual(av.porAtendente, [
    { nome: "Fernanda", quantas: 2, media: 4.5 },
    { nome: "Juliana", quantas: 1, media: 2 },
  ]);

  const mes = (await pedido(url, "/api/metricas?dias=30", { cookie })).dados.avaliacao;
  assert.equal(mes.quantas, 4);
});

test("AVALIAÇÃO: profissional de saúde recebe também o link do Google; os outros, só a nota", async () => {
  const { perguntaDeAvaliacao } = await import("../src/regras.js");
  const link = "https://g.page/r/exemplo/review";
  assert.equal(perguntaDeAvaliacao("FAMILIAR", link), PERGUNTA_AVALIACAO);
  assert.equal(perguntaDeAvaliacao("MEDICO", ""), PERGUNTA_AVALIACAO); // sem link configurado
  assert.equal(perguntaDeAvaliacao("MEDICO", "g.page/sem-https"), PERGUNTA_AVALIACAO); // link inválido
  const texto = perguntaDeAvaliacao("MEDICO", link);
  assert.ok(texto.startsWith(PERGUNTA_AVALIACAO));
  assert.ok(texto.endsWith(link));

  // De ponta a ponta: o contato é profissional de saúde e a clínica configurou o link
  await ligarAvaliacao();
  process.env.GOOGLE_AVALIACAO_LINK = link;
  try {
    const fernanda = await entrar(url, "fernanda");
    await contatoEscreve(fernanda, "5500950000099", "quero falar com uma atendente");
    const a = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5500950000099" } } });
    await prisma.contato.update({ where: { id: a.contatoId }, data: { tipo: "MEDICO" } });
    await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
    await pedido(url, `/api/atendimentos/${a.id}/fechar`, { metodo: "PATCH", cookie: fernanda });
    assert.equal((await textosDa(a)).at(-1), texto);
  } finally {
    delete process.env.GOOGLE_AVALIACAO_LINK;
  }
});
