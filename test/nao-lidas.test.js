// ============================================================
// nao-lidas.test.js — a bolinha verde de "não lidas" e a prévia
// da última mensagem na lista de conversas.
//
// O contador é da CONVERSA (igual ao Ticketz), não de cada atendente:
//   - sobe 1 a cada mensagem do CONTATO (as da IA e das atendentes não contam)
//   - volta a 0 quando alguém do setor abre a conversa (PATCH /:id/lida)
// No banco de teste: juliana (admin) e fernanda, as duas do "Setor de Teste".
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

// O "familiar" manda uma mensagem pelo simulador
function contatoEscreve(cookie, telefone, texto) {
  return pedido(url, "/api/simulador/mensagem", {
    metodo: "POST", cookie, corpo: { telefone, nome: "Maria Teste", texto },
  });
}

// O item desta conversa na lista (como o painel recebe). Procura nas 3 sub-abas de "Abertas",
// porque a IA (falsa, nos testes) pode passar a conversa para a fila no meio do caminho.
async function itemNaLista(cookie, id) {
  for (const status of ["IA_ATENDENDO", "AGUARDANDO", "EM_ATENDIMENTO"]) {
    const r = await pedido(url, `/api/atendimentos?status=${status}`, { cookie });
    const item = r.dados.find((a) => a.id === id);
    if (item) return item;
  }
  throw new Error(`A conversa ${id} não está em nenhuma aba.`);
}

test("NÃO LIDAS: sobe a cada mensagem do contato e zera quando alguém abre", async () => {
  const juliana = await entrar(url, "juliana");
  await contatoEscreve(juliana, "5500900000001", "oi");
  await contatoEscreve(juliana, "5500900000001", "tudo bem?");
  const { id } = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5500900000001" } } });

  // 2 do contato (as 2 respostas da IA não contam)
  assert.equal((await itemNaLista(juliana, id)).naoLidas, 2);

  // Fernanda abre a conversa: zera para o setor todo (inclusive na lista da Juliana)
  const fernanda = await entrar(url, "fernanda");
  const lida = await pedido(url, `/api/atendimentos/${id}/lida`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(lida.status, 200);
  assert.equal((await itemNaLista(juliana, id)).naoLidas, 0);

  // Chegou mais uma: volta a contar a partir do zero
  await contatoEscreve(juliana, "5500900000001", "alô?");
  assert.equal((await itemNaLista(juliana, id)).naoLidas, 1);
});

test("NÃO LIDAS: mensagem da atendente não conta; outro setor não consegue zerar", async () => {
  const juliana = await entrar(url, "juliana");
  await contatoEscreve(juliana, "5500900000002", "quero falar com atendente");
  const { id } = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5500900000002" } } });
  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "Bom dia! Sou a Juliana." },
  });
  assert.equal((await prisma.atendimento.findUnique({ where: { id } })).naoLidas, 1);

  // Uma atendente de OUTRO setor tenta marcar como lida: nada muda
  const outroSetor = await prisma.setor.create({ data: { nome: "Outro", telefoneWhatsapp: "15550000001" } });
  const { senhaHash } = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  await prisma.atendente.create({ data: { nome: "Patrícia", usuario: "patricia", senhaHash, setorId: outroSetor.id } });
  const patricia = await entrar(url, "patricia");
  await pedido(url, `/api/atendimentos/${id}/lida`, { metodo: "PATCH", cookie: patricia });
  assert.equal((await prisma.atendimento.findUnique({ where: { id } })).naoLidas, 1);
});

test("PRÉVIA: a lista traz a última mensagem (sem as notas internas)", async () => {
  const juliana = await entrar(url, "juliana");
  await contatoEscreve(juliana, "5500900000003", "quero falar com atendente");
  const { id } = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5500900000003" } } });

  // Na fila: a última é a resposta da IA
  const naFila = await itemNaLista(juliana, id);
  assert.equal(naFila.ultima.remetente, "IA");

  // A atendente responde: a prévia passa a ser a dela, com quem mandou
  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "Oi Maria, pode falar." },
  });
  // Uma nota interna DEPOIS não pode virar a prévia (é só para a equipe)
  await prisma.mensagem.create({ data: { atendimentoId: id, remetente: "SISTEMA", texto: "nota interna" } });

  const comigo = await itemNaLista(juliana, id);
  assert.equal(comigo.ultima.remetente, "ATENDENTE");
  assert.equal(comigo.ultima.texto, "Oi Maria, pode falar.");
  assert.equal(comigo.ultima.atendente, "Juliana");
  assert.equal(comigo.ultima.apagada, false);
});

test("NÃO LIDAS: a contagem diz quantas conversas abertas do setor têm não lidas (título da aba)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const setor = await prisma.setor.findFirst();
  const outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000008" } });
  // Cria conversas direto no banco: [status, não lidas, setor]
  const casos = [
    ["AGUARDANDO", 3, setor.id], // conta
    ["IA_ATENDENDO", 1, setor.id], // conta
    ["EM_ATENDIMENTO", 0, setor.id], // sem não lidas: não conta
    ["FECHADO", 2, setor.id], // resolvida: não conta
    ["AGUARDANDO", 5, outro.id], // outro setor: não conta
  ];
  for (const [i, [status, naoLidas, setorId]] of casos.entries()) {
    const contato = await prisma.contato.create({ data: { telefone: `550093000000${i}` } });
    await prisma.atendimento.create({
      data: { status, naoLidas, setorId, setorEntradaId: setorId, contatoId: contato.id, canal: "SIMULADOR" },
    });
  }
  const r = await pedido(url, "/api/atendimentos/contagem", { cookie: fernanda });
  assert.equal(r.dados.naoLidas, 2); // conversas, e não mensagens (3 + 1 mensagens = 2 conversas)
});
