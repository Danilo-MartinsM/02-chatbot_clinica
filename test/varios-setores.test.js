// ============================================================
// varios-setores.test.js — atendente em MAIS DE UM setor (15/12).
//
// A Fernanda é do "Setor de Teste" (principal) e também atende no Financeiro (extra):
//   - a lista mostra as conversas dos dois juntas, cada uma com o setorId;
//   - o filtro ?setor= mostra só um deles, e nunca um setor que não é dela;
//   - ela abre, assume e responde conversas dos dois; de um terceiro setor, não;
//   - o admin escolhe os setores extras no PATCH (setoresExtras) e não tira um setor
//     de quem está atendendo uma conversa dele.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";

let url, fechar, setor, financeiro, enfermagem, fernanda;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});

beforeEach(async () => {
  setor = await prepararBanco();
  financeiro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000002" } });
  enfermagem = await prisma.setor.create({ data: { nome: "Enfermagem", telefoneWhatsapp: "15550000003" } });
  fernanda = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
});

async function conversa(telefone, setorId, status = "AGUARDANDO") {
  const contato = await prisma.contato.create({ data: { telefone } });
  return prisma.atendimento.create({
    data: { status, setorId, setorEntradaId: setorId, contatoId: contato.id, canal: "SIMULADOR" },
  });
}

// O admin (Juliana) põe os setores extras da Fernanda
const mudarExtras = (admin, ids) =>
  pedido(url, `/api/admin/atendentes/${fernanda.id}`, { metodo: "PATCH", cookie: admin, corpo: { setoresExtras: ids } });

test("VÁRIOS SETORES: a lista junta os setores dela, com o setorId, e o filtro separa", async () => {
  const juliana = await entrar(url, "juliana");
  assert.equal((await mudarExtras(juliana, [financeiro.id])).status, 200);
  const minha = await conversa("5500930000001", setor.id);
  const doFinanceiro = await conversa("5500930000002", financeiro.id);
  await conversa("5500930000003", enfermagem.id); // de um setor que não é dela

  const cookie = await entrar(url, "fernanda"); // entra DEPOIS da mudança (o login antigo cai)
  const eu = (await pedido(url, "/api/eu", { cookie })).dados;
  assert.deepEqual(eu.setores.map((s) => s.nome), ["Setor de Teste", "Financeiro"]);

  const lista = (await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie })).dados;
  assert.deepEqual(lista.map((a) => a.id).sort(), [minha.id, doFinanceiro.id].sort());
  assert.equal(lista.find((a) => a.id === doFinanceiro.id).setorId, financeiro.id);
  assert.equal((await pedido(url, "/api/atendimentos/contagem", { cookie })).dados.AGUARDANDO, 2);

  // Filtro Setor: só um; setor que não é dela → lista vazia (nunca mostra o de outro)
  const soFinanceiro = (await pedido(url, `/api/atendimentos?status=AGUARDANDO&setor=${financeiro.id}`, { cookie })).dados;
  assert.deepEqual(soFinanceiro.map((a) => a.id), [doFinanceiro.id]);
  assert.deepEqual((await pedido(url, `/api/atendimentos?status=AGUARDANDO&setor=${enfermagem.id}`, { cookie })).dados, []);
  assert.equal((await pedido(url, `/api/atendimentos/contagem?setor=${financeiro.id}`, { cookie })).dados.AGUARDANDO, 1);
});

test("VÁRIOS SETORES: abre e assume conversa do setor extra; de outro setor, não", async () => {
  const juliana = await entrar(url, "juliana");
  await mudarExtras(juliana, [financeiro.id]);
  const doFinanceiro = await conversa("5500930000004", financeiro.id);
  const daEnfermagem = await conversa("5500930000005", enfermagem.id);
  const cookie = await entrar(url, "fernanda");

  assert.equal((await pedido(url, `/api/atendimentos/${doFinanceiro.id}`, { cookie })).status, 200);
  assert.equal((await pedido(url, `/api/atendimentos/${doFinanceiro.id}/assumir`, { metodo: "PATCH", cookie })).status, 200);
  assert.equal((await pedido(url, `/api/atendimentos/${daEnfermagem.id}`, { cookie })).status, 404);
  assert.equal((await pedido(url, `/api/atendimentos/${daEnfermagem.id}/assumir`, { metodo: "PATCH", cookie })).status, 404);
});

test("VÁRIOS SETORES: o admin muda os extras; não tira setor de quem está atendendo nele", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await mudarExtras(juliana, [financeiro.id, enfermagem.id, setor.id]);
  assert.equal(r.status, 200);
  // O principal não se repete nos extras
  assert.deepEqual(r.dados.setoresExtras.map((s) => s.nome).sort(), ["Enfermagem", "Financeiro"]);
  assert.equal((await mudarExtras(juliana, [99999])).status, 400); // setor que não existe
  assert.equal((await mudarExtras(juliana, ["abc"])).status, 400);

  // Fernanda assume uma conversa do Financeiro: tirar o Financeiro dela é barrado
  const doFinanceiro = await conversa("5500930000006", financeiro.id);
  const cookie = await entrar(url, "fernanda");
  await pedido(url, `/api/atendimentos/${doFinanceiro.id}/assumir`, { metodo: "PATCH", cookie });
  assert.equal((await mudarExtras(juliana, [enfermagem.id])).status, 409);
  // Tirar a Enfermagem (onde ela não atende nada) pode; e o login dela cai (precisa entrar de novo)
  assert.equal((await mudarExtras(juliana, [financeiro.id])).status, 200);
  assert.equal((await pedido(url, "/api/eu", { cookie })).status, 401);

  // Transferir para ela pelo setor EXTRA funciona (ela "é" do Financeiro também).
  // Quem transfere é a Juliana, que ganha o Financeiro como extra direto no banco.
  const outra = await conversa("5500930000007", financeiro.id);
  await prisma.atendente.update({ where: { usuario: "juliana" }, data: { setoresExtras: { set: [{ id: financeiro.id }] } } });
  const t = await pedido(url, `/api/atendimentos/${outra.id}/transferir`, {
    metodo: "PATCH",
    cookie: juliana,
    corpo: { setorId: financeiro.id, atendenteId: fernanda.id },
  });
  assert.equal(t.status, 200, JSON.stringify(t.dados));
});
