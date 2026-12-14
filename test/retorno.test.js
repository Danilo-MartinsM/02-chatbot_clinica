// ============================================================
// retorno.test.js — o contato volta a escrever logo depois de a atendente encerrar.
//
// O que precisa ser verdade:
//   - até N minutos (padrão 10) depois de encerrar: conversa NOVA direto em "Aguardando",
//     sem a IA (sem aviso da LGPD), com o resumo/dados da anterior e uma nota interna
//   - a lista do painel mostra "retorno" e com quem era a conversa anterior
//   - "obrigada!", "ok 👍": NÃO abre nada; fica guardado na conversa encerrada
//   - urgência continua valendo: entra como URGENTE e o contato recebe a orientação do 192
//   - passou do tempo, ou o setor desligou (0): volta a ser como antes (conversa nova com a IA)
//   - só admin muda o tempo, e só de 0 a 120 minutos
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco())); // juliana (admin) e fernanda

const contatoEscreve = (cookie, telefone, texto) =>
  pedido(url, "/api/simulador/mensagem", { metodo: "POST", cookie, corpo: { telefone, texto } });
const conversasDo = (telefone) =>
  prisma.atendimento.findMany({ where: { contato: { telefone } }, orderBy: { id: "asc" } });
const mensagensDa = (a) => prisma.mensagem.findMany({ where: { atendimentoId: a.id }, orderBy: { id: "asc" } });

// Uma conversa que a Fernanda assumiu e ENCERROU (com um resumo, para ver se ele é copiado)
async function encerradaPelaFernanda(fernanda, telefone) {
  await contatoEscreve(fernanda, telefone, "quero falar com uma atendente");
  const a = await prisma.atendimento.findFirst({ where: { contato: { telefone } } });
  await prisma.atendimento.update({
    where: { id: a.id },
    data: { resumoIA: "Pediu a visita da enfermeira", dadosColetados: { nomePaciente: "José" } },
  });
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const r = await pedido(url, `/api/atendimentos/${a.id}/fechar`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(r.status, 200);
  return a;
}

test("RETORNO: escreveu logo depois de encerrar → conversa nova na fila, sem IA, com o resumo da anterior", async () => {
  const fernanda = await entrar(url, "fernanda");
  const telefone = "5500960000001";
  const anterior = await encerradaPelaFernanda(fernanda, telefone);

  await contatoEscreve(fernanda, telefone, "Esqueci de perguntar: a visita é de manhã?");
  const conversas = await conversasDo(telefone);
  assert.equal(conversas.length, 2);
  const nova = conversas[1];
  assert.equal(nova.status, "AGUARDANDO");
  assert.equal(nova.triagem, "RETORNO");
  assert.equal(nova.retornoDeId, anterior.id);
  assert.equal(nova.urgente, false);
  assert.ok(nova.aguardandoDesde);
  // O resumo e os dados são os da anterior (como ficaram depois do resumo final do encerramento)
  const anteriorAgora = await prisma.atendimento.findUnique({ where: { id: anterior.id } });
  assert.ok(nova.resumoIA);
  assert.equal(nova.resumoIA, anteriorAgora.resumoIA);
  assert.deepEqual(nova.dadosColetados, anteriorAgora.dadosColetados);
  assert.equal(nova.dadosColetados.nomePaciente, "José");

  // Só a nota interna e a mensagem do contato: a IA não respondeu (nem o aviso da LGPD)
  const msgs = await mensagensDa(nova);
  assert.deepEqual(msgs.map((m) => m.remetente), ["SISTEMA", "CONTATO"]);
  assert.match(msgs[0].texto, /^Retorno: .*Fernanda encerrar/);

  // A lista da fila mostra o selo de retorno com o nome de quem atendeu antes
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: fernanda });
  const item = fila.dados.find((x) => x.id === nova.id);
  assert.deepEqual(item.retorno, { atendente: "Fernanda" });

  // E as métricas contam o retorno à parte
  const juliana = await entrar(url, "juliana");
  const m = await pedido(url, "/api/metricas?dias=1", { cookie: juliana });
  assert.equal(m.dados.triagem.RETORNO, 1);
});

test("RETORNO: 'obrigada 🙏' e 'ok' não reabrem nada; ficam na conversa encerrada", async () => {
  const fernanda = await entrar(url, "fernanda");
  const telefone = "5500960000002";
  const anterior = await encerradaPelaFernanda(fernanda, telefone);

  await contatoEscreve(fernanda, telefone, "Muito obrigada! 🙏");
  await contatoEscreve(fernanda, telefone, "ok");
  const conversas = await conversasDo(telefone);
  assert.equal(conversas.length, 1);
  assert.equal(conversas[0].status, "FECHADO");
  const textos = (await mensagensDa(anterior)).map((m) => m.texto);
  assert.deepEqual(textos.slice(-2), ["Muito obrigada! 🙏", "ok"]);
});

test("RETORNO com URGÊNCIA: entra como urgente e o contato recebe a orientação do 192", async () => {
  const fernanda = await entrar(url, "fernanda");
  const telefone = "5500960000003";
  await encerradaPelaFernanda(fernanda, telefone);

  await contatoEscreve(fernanda, telefone, "ok, mas agora ele está com falta de ar");
  const nova = (await conversasDo(telefone))[1];
  assert.equal(nova.status, "AGUARDANDO");
  assert.equal(nova.urgente, true);
  assert.equal(nova.triagem, "URGENTE");
  const daIA = (await mensagensDa(nova)).filter((m) => m.remetente === "IA");
  assert.equal(daIA.length, 1);
  assert.match(daIA[0].texto, /192/);
});

test("RETORNO: depois do tempo, ou com o retorno desligado, volta a ser conversa nova com a IA", async () => {
  const fernanda = await entrar(url, "fernanda");

  // Encerrada há 11 minutos (o padrão é 10)
  const t1 = "5500960000004";
  const a = await encerradaPelaFernanda(fernanda, t1);
  await prisma.atendimento.update({ where: { id: a.id }, data: { fechadoEm: new Date(Date.now() - 11 * 60 * 1000) } });
  await contatoEscreve(fernanda, t1, "Bom dia, preciso de outra coisa");
  const nova1 = (await conversasDo(t1))[1];
  assert.equal(nova1.retornoDeId, null);
  assert.notEqual(nova1.triagem, "RETORNO");
  assert.ok((await mensagensDa(nova1)).some((m) => m.remetente === "IA")); // a IA respondeu

  // Setor com o retorno desligado (0)
  await prisma.setor.update({ where: { id: setor.id }, data: { minutosRetorno: 0 } });
  const t2 = "5500960000005";
  await encerradaPelaFernanda(fernanda, t2);
  await contatoEscreve(fernanda, t2, "Esqueci de perguntar uma coisa");
  const nova2 = (await conversasDo(t2))[1];
  assert.equal(nova2.retornoDeId, null);
  assert.ok((await mensagensDa(nova2)).some((m) => m.remetente === "IA"));
});

test("RETORNO: só admin muda o tempo, e só de 0 a 120 minutos", async () => {
  assert.equal(setor.minutosRetorno, 10); // padrão
  const caminho = `/api/admin/setores/${setor.id}`;
  const fernanda = await entrar(url, "fernanda");
  assert.equal((await pedido(url, caminho, { metodo: "PATCH", cookie: fernanda, corpo: { minutosRetorno: 5 } })).status, 403);
  const juliana = await entrar(url, "juliana");
  for (const errado of ["10", 2.5, -1, 121]) {
    const r = await pedido(url, caminho, { metodo: "PATCH", cookie: juliana, corpo: { minutosRetorno: errado } });
    assert.equal(r.status, 400, String(errado));
  }
  assert.equal((await pedido(url, caminho, { metodo: "PATCH", cookie: juliana, corpo: { minutosRetorno: 15 } })).status, 200);
  const lista = await pedido(url, "/api/admin/setores", { cookie: juliana });
  assert.equal(lista.dados.find((s) => s.id === setor.id).minutosRetorno, 15);
});
