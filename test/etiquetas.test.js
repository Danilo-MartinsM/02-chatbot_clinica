// ============================================================
// etiquetas.test.js — ETIQUETAS das conversas.
//
// O que precisa ser verdade:
//   - só o ADMIN cria/edita/apaga etiquetas, e só no próprio setor (cores da paleta fixa)
//   - qualquer atendente do setor aplica e tira etiquetas de uma conversa
//   - a lista mostra as etiquetas e filtra por etiqueta (abas e Resolvidos)
//   - outro setor não vê nem usa as etiquetas (nem as conversas) do setor
//   - apagar a etiqueta tira ela de todas as conversas
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, setor, financeiro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});

// Banco limpo ("Setor de Teste": juliana = admin, fernanda) + Financeiro com o admin "roberto"
beforeEach(async () => {
  setor = await prepararBanco();
  financeiro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000002" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", admin: true, senhaHash: await bcrypt.hash(SENHA, 4), setorId: financeiro.id },
  });
});

// Uma conversa direto no banco (status à escolha)
async function conversa(telefone, status = "AGUARDANDO", setorId = setor.id) {
  const contato = await prisma.contato.create({ data: { telefone } });
  return prisma.atendimento.create({
    data: {
      status,
      setorId,
      setorEntradaId: setorId,
      contatoId: contato.id,
      canal: "SIMULADOR",
      fechadoEm: status === "FECHADO" ? new Date() : null,
    },
  });
}

const criar = (cookie, corpo) => pedido(url, "/api/admin/etiquetas", { metodo: "POST", cookie, corpo });
const aplicar = (cookie, a, e) => pedido(url, `/api/atendimentos/${a.id}/etiquetas/${e.id}`, { metodo: "PUT", cookie });
const tirar = (cookie, a, e) => pedido(url, `/api/atendimentos/${a.id}/etiquetas/${e.id}`, { metodo: "DELETE", cookie });

test("ETIQUETAS: admin cria (nome único, cor da paleta); atendente comum não cria", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");

  const r = await criar(juliana, { nome: " Orçamento ", cor: "azul" });
  assert.equal(r.status, 201);
  // setorId: o painel de quem atende em vários setores mostra só as do setor da conversa
  assert.deepEqual(r.dados, { id: r.dados.id, nome: "Orçamento", cor: "azul", setorId: r.dados.setorId });

  assert.equal((await criar(juliana, { nome: "Orçamento", cor: "verde" })).status, 409); // repetido
  assert.equal((await criar(juliana, { nome: "Outra", cor: "fucsia" })).status, 400); // fora da paleta
  assert.equal((await criar(juliana, { nome: "", cor: "azul" })).status, 400);
  assert.equal((await criar(fernanda, { nome: "Minha", cor: "azul" })).status, 403); // não é admin

  // Todas as atendentes do setor leem a lista
  const lista = await pedido(url, "/api/etiquetas", { cookie: fernanda });
  assert.deepEqual(lista.dados.map((e) => e.nome), ["Orçamento"]);

  // Editar e apagar (admin)
  const id = r.dados.id;
  assert.equal((await pedido(url, `/api/admin/etiquetas/${id}`, { metodo: "PATCH", cookie: juliana, corpo: { cor: "roxo" } })).status, 200);
  assert.equal((await prisma.etiqueta.findUnique({ where: { id } })).cor, "roxo");
});

test("ETIQUETAS: atendente aplica e tira; lista mostra e filtra (abertas e resolvidos)", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const retorno = (await criar(juliana, { nome: "Retorno", cor: "verde" })).dados;
  const urgente = (await criar(juliana, { nome: "Exame", cor: "laranja" })).dados;
  const a1 = await conversa("5500920000001");
  const a2 = await conversa("5500920000002");
  const fechada = await conversa("5500920000003", "FECHADO");

  assert.equal((await aplicar(fernanda, a1, retorno)).status, 200);
  assert.equal((await aplicar(fernanda, a1, retorno)).status, 200); // de novo: não duplica
  await aplicar(fernanda, a1, urgente);
  await aplicar(fernanda, fechada, retorno);

  // A lista traz as etiquetas em ordem alfabética
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: fernanda });
  const item1 = fila.dados.find((a) => a.id === a1.id);
  assert.deepEqual(item1.etiquetas.map((e) => e.nome), ["Exame", "Retorno"]);
  assert.deepEqual(fila.dados.find((a) => a.id === a2.id).etiquetas, []);

  // Filtro: só as conversas com "Retorno"
  const filtrada = await pedido(url, `/api/atendimentos?status=AGUARDANDO&etiqueta=${retorno.id}`, { cookie: fernanda });
  assert.deepEqual(filtrada.dados.map((a) => a.id), [a1.id]);
  const resolvidos = await pedido(url, `/api/atendimentos/historico?etiqueta=${retorno.id}`, { cookie: fernanda });
  assert.deepEqual(resolvidos.dados.itens.map((a) => a.id), [fechada.id]);

  // Tirar
  assert.equal((await tirar(fernanda, a1, retorno)).status, 200);
  const depois = await pedido(url, `/api/atendimentos/${a1.id}`, { cookie: fernanda });
  assert.deepEqual(depois.dados.etiquetas.map((e) => e.nome), ["Exame"]);

  // Registro de acesso guarda quem aplicou/tirou
  const acoes = (await prisma.registroAcesso.findMany({ where: { atendimentoId: a1.id } })).map((r) => r.acao);
  assert.ok(acoes.includes("aplicou_etiqueta") && acoes.includes("tirou_etiqueta"));

  // Apagar a etiqueta tira ela de todas as conversas
  await pedido(url, `/api/admin/etiquetas/${urgente.id}`, { metodo: "DELETE", cookie: juliana });
  assert.equal(await prisma.atendimentoEtiqueta.count({ where: { etiquetaId: urgente.id } }), 0);
});

test("ETIQUETAS: outro setor não vê, não usa e não mexe", async () => {
  const juliana = await entrar(url, "juliana");
  const roberto = await entrar(url, "roberto"); // admin do Financeiro
  const daCentral = (await criar(juliana, { nome: "Retorno", cor: "verde" })).dados;
  const doFinanceiro = (await criar(roberto, { nome: "Boleto", cor: "amarelo" })).dados;
  const minha = await conversa("5500920000004");
  const deles = await conversa("5500920000005", "AGUARDANDO", financeiro.id);

  // Cada setor só lista as suas (e o mesmo nome pode existir em setores diferentes)
  assert.deepEqual((await pedido(url, "/api/etiquetas", { cookie: roberto })).dados.map((e) => e.nome), ["Boleto"]);
  assert.equal((await criar(roberto, { nome: "Retorno", cor: "azul" })).status, 201);

  // Etiqueta de outro setor não entra na minha conversa; e não mexo na conversa deles
  assert.equal((await aplicar(juliana, minha, doFinanceiro)).status, 404);
  assert.equal((await aplicar(juliana, deles, daCentral)).status, 404);
  // Admin não edita nem apaga etiqueta de outro setor
  assert.equal((await pedido(url, `/api/admin/etiquetas/${daCentral.id}`, { metodo: "PATCH", cookie: roberto, corpo: { nome: "X" } })).status, 404);
  assert.equal((await pedido(url, `/api/admin/etiquetas/${daCentral.id}`, { metodo: "DELETE", cookie: roberto })).status, 404);
});
