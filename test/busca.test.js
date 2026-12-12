// ============================================================
// busca.test.js — BUSCA PELO TEXTO DAS MENSAGENS (aba Busca do painel).
//
// O que precisa ser verdade:
//   - acha pela mensagem, sem diferenciar maiúsculas nem acentos ("joao" acha "João")
//   - devolve o trecho com o termo (para o painel destacar) e o id da mensagem
//   - nota interna também é achada, marcada como nota
//   - mensagem apagada não é achada; outro setor não vê
//   - "%" e "_" no termo são letras normais (não "qualquer coisa")
//   - a busca por nome continua funcionando, e há páginas (30 por vez)
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { dobrar, trechoComTermo, padraoParaLike } from "../src/trecho.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco()));

// Cria uma conversa direto no banco, com as mensagens dadas ([remetente, texto, apagada?])
async function conversa(telefone, mensagens, { setorId = setor.id, nome = null } = {}) {
  const contato = await prisma.contato.create({ data: { telefone, nome } });
  const a = await prisma.atendimento.create({
    data: { status: "AGUARDANDO", setorId, setorEntradaId: setorId, contatoId: contato.id, canal: "SIMULADOR" },
  });
  const criadas = [];
  for (const [i, [remetente, texto, apagada]] of mensagens.entries()) {
    criadas.push(
      await prisma.mensagem.create({
        data: {
          atendimentoId: a.id,
          remetente,
          texto,
          enviadaEm: new Date(Date.now() - (mensagens.length - i) * 1000), // em ordem
          apagadaEm: apagada ? new Date() : null,
        },
      })
    );
  }
  return { a, mensagens: criadas };
}

const buscar = (cookie, texto, pagina = 1) =>
  pedido(url, `/api/atendimentos/busca?texto=${encodeURIComponent(texto)}&pagina=${pagina}`, { cookie });

// ---------- Funções puras (trecho.js) ----------
test("TRECHO: dobra acento/maiúscula e recorta em volta do termo", () => {
  assert.equal(dobrar("Olá, JOÃO! Ação"), "ola, joao! acao");
  assert.deepEqual(trechoComTermo("Bom dia, a consulta da Maria é amanhã", "MARIA", { antes: 10, depois: 10 }), {
    antes: "…nsulta da ", // 10 letras antes do termo
    achado: "Maria", // do jeito que está escrito na mensagem
    depois: " é amanhã",
  });
  // Termo sem acento acha o texto com acento (e o achado mantém o acento)
  assert.equal(trechoComTermo("Remédio da tarde", "remedio").achado, "Remédio");
  // Caracteres especiais do LIKE são escapados com "!"
  assert.equal(padraoParaLike(" 50%_a! "), "%50!%!_a!!%");
});

// ---------- Rota /busca ----------
test("BUSCA NO TEXTO: acha sem acento, devolve trecho e a mensagem mais recente que combina", async () => {
  const fernanda = await entrar(url, "fernanda");
  const { a, mensagens } = await conversa("5500900000001", [
    ["CONTATO", "Preciso do remédio da manhã"],
    ["ATENDENTE", "Qual remédio?"],
    ["CONTATO", "Outro assunto"],
  ]);
  await conversa("5500900000002", [["CONTATO", "Bom dia"]]); // não combina

  const r = await buscar(fernanda, "REMEDIO");
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.map((i) => i.id), [a.id]);
  const achada = r.dados.itens[0].encontrada;
  assert.equal(achada.mensagemId, mensagens[1].id); // a mais recente com "remédio"
  assert.equal(achada.achado, "remédio");
  assert.equal(achada.nota, false);
});

test("BUSCA NO TEXTO: nota interna é achada (marcada); apagada não; outro setor não vê", async () => {
  const fernanda = await entrar(url, "fernanda");
  const nota = await conversa("5500900000003", [["SISTEMA", "Transferido: família pediu orçamento"]]);
  await conversa("5500900000004", [["CONTATO", "orçamento secreto", true]]); // apagada
  const outroSetor = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000009" } });
  await conversa("5500900000005", [["CONTATO", "orçamento do outro setor"]], { setorId: outroSetor.id });

  const r = await buscar(fernanda, "orcamento");
  assert.deepEqual(r.dados.itens.map((i) => i.id), [nota.a.id]);
  assert.equal(r.dados.itens[0].encontrada.nota, true);
});

test("BUSCA NO TEXTO: '%' e '_' são letras normais", async () => {
  const fernanda = await entrar(url, "fernanda");
  // (termo "17%": os telefones dos testes não têm "17", senão a busca por telefone acharia)
  const certa = await conversa("5500900000006", [["CONTATO", "desconto de 17% no plano"]]);
  await conversa("5500900000007", [["CONTATO", "paguei 17 reais"]]);
  assert.deepEqual((await buscar(fernanda, "17%")).dados.itens.map((i) => i.id), [certa.a.id]);
  assert.deepEqual((await buscar(fernanda, "o_d")).dados.itens, []);
});

test("BUSCA: nome continua achando (sem trecho) e há páginas de 30", async () => {
  const fernanda = await entrar(url, "fernanda");
  const porNome = await conversa("5500900000008", [["CONTATO", "oi"]], { nome: "Teresa Lima" });
  const r = await buscar(fernanda, "teresa");
  assert.deepEqual(r.dados.itens.map((i) => i.id), [porNome.a.id]);
  assert.equal(r.dados.itens[0].encontrada, null); // veio pelo nome, não pela mensagem

  for (let i = 0; i < 31; i++) await conversa(`55009100000${String(i).padStart(2, "0")}`, [["CONTATO", "exame pronto"]]);
  const p1 = await buscar(fernanda, "exame");
  const p2 = await buscar(fernanda, "exame", 2);
  assert.equal(p1.dados.itens.length, 30);
  assert.equal(p1.dados.temMais, true);
  assert.equal(p2.dados.itens.length, 1);
  assert.equal(p2.dados.temMais, false);
});
