// ============================================================
// fila-urgencia.test.js — o contato escreve enquanto espera na fila, e o pedido
// de urgência "genérico" ("é urgente", "socorro").
//
// O que precisa ser verdade:
//   FILA ("Aguardando"):
//   - escreveu de novo: recebe "Recebi sua mensagem 👍..." (a IA continua quieta)
//   - escreveu mais vezes logo em seguida: NÃO recebe de novo (uma vez a cada X minutos)
//   - "ok", "obrigada", 👍: não recebe nada
//   - passou o tempo: recebe de novo; FILA_MINUTOS_ENTRE_AVISOS="0" desliga
//   - fora do horário: o aviso diz que a equipe responde depois
//   - a prévia da lista continua mostrando a mensagem do CONTATO, não o aviso
//   - sinal de urgência ("ela desmaiou"): vira URGENTE, recebe a orientação do 192 e o
//     painel toca o alarme; o 192 não é repetido a cada mensagem
//   URGÊNCIA GENÉRICA:
//   - "é urgente!", "socorro": pergunta O QUE está acontecendo (sem pedir nome), sem alarme
//   - repetiu sem contar o que houve: passa para uma atendente
//   - "socorro, ela desmaiou": urgência de verdade, como sempre
// ============================================================
import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { detectarSinais, minutosEntreAvisosNaFila, AVISO_NA_FILA, PERGUNTA_URGENCIA } from "../src/regras.js";
import { montarInstrucoes } from "../src/ia.js";
import { rotaEventos } from "../src/eventos.js";

// Um "painel" de mentira ouvindo os eventos do setor (sem navegador): guarda o que chegou.
// Devolve a lista de eventos e a função para desligar.
function ouvirPainel(setorId) {
  const eventos = [];
  const aoFechar = [];
  const req = { atendente: { setorId, id: 0 }, on: (_, fn) => aoFechar.push(fn) };
  const res = {
    set() {},
    flushHeaders() {},
    write(texto) {
      const [, nome, dados] = /^event: (.+)\ndata: (.+)\n/.exec(texto) ?? [];
      if (nome) eventos.push({ nome, dados: JSON.parse(dados) });
    },
  };
  rotaEventos(req, res);
  return { eventos, parar: () => aoFechar.forEach((fn) => fn()) };
}

let url, fechar, setor, cookie;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco();
  cookie = await entrar(url, "fernanda");
});
afterEach(() => delete process.env.FILA_MINUTOS_ENTRE_AVISOS);

const escreve = (telefone, texto) =>
  pedido(url, "/api/simulador/mensagem", { metodo: "POST", cookie, corpo: { telefone, texto } });
const conversaDo = (telefone) => prisma.atendimento.findFirst({ where: { contato: { telefone } } });
const mensagensDa = (a) => prisma.mensagem.findMany({ where: { atendimentoId: a.id }, orderBy: { id: "asc" } });
const daIA = async (a) => (await mensagensDa(a)).filter((m) => m.remetente === "IA").map((m) => m.texto);

// Uma conversa que já está na fila (a pessoa pediu atendente: a IA passa direto)
async function naFila(telefone) {
  await escreve(telefone, "quero falar com uma atendente");
  const a = await conversaDo(telefone);
  assert.equal(a.status, "AGUARDANDO");
  return a;
}

// ---------- regras puras ----------
test("detectarSinais: pedido genérico de urgência x sinal clínico", () => {
  for (const t of ["é urgente", "Socorro!!!", "preciso de ajuda rápido", "É URGENTE, por favor 🙏", "emergência!", "oi, é urgente"]) {
    const s = detectarSinais(t);
    assert.equal(s.urgente, false, t);
    assert.equal(s.pedidoUrgente, true, t);
    assert.equal(s.soPedidoUrgente, true, t);
  }
  // Disse que é urgente E contou o que houve: a IA responde ao assunto (não a pergunta fixa)
  const comAssunto = detectarSinais("é urgente, acabou a fralda do meu pai");
  assert.equal(comAssunto.pedidoUrgente, true);
  assert.equal(comAssunto.soPedidoUrgente, false);
  // Sinal clínico: é urgência de verdade (e não "pedido genérico")
  const desmaio = detectarSinais("socorro, ela desmaiou");
  assert.equal(desmaio.urgente, true);
  assert.equal(desmaio.pedidoUrgente, false);
  // Nada de urgência
  for (const t of ["quero marcar uma visita", "preciso de ajuda com a carteirinha", "a entrega chegou rápido"]) {
    assert.equal(detectarSinais(t).pedidoUrgente, false, t);
  }
});

test("minutosEntreAvisosNaFila: padrão 10, aceita 0 (desliga), ignora valor estranho", () => {
  assert.equal(minutosEntreAvisosNaFila(undefined), 10);
  assert.equal(minutosEntreAvisosNaFila(""), 10);
  assert.equal(minutosEntreAvisosNaFila("0"), 0);
  assert.equal(minutosEntreAvisosNaFila("30"), 30);
  assert.equal(minutosEntreAvisosNaFila("abc"), 10);
  assert.equal(minutosEntreAvisosNaFila("-5"), 10);
});

test("montarInstrucoes: com pedido de urgência vai o lembrete de perguntar o que houve", () => {
  assert.match(montarInstrucoes({}, { pedidoUrgente: true }, ""), /ATENÇÃO: a última mensagem diz que é URGENTE/);
  assert.doesNotMatch(montarInstrucoes({}, {}, ""), /ATENÇÃO: a última mensagem/);
});

// ---------- fila ----------
test("FILA: escreveu de novo → recebe o aviso UMA vez; cortesia e mensagens seguidas não recebem", async () => {
  const telefone = "5500970000001";
  const a = await naFila(telefone);
  const antes = (await daIA(a)).length;

  await escreve(telefone, "Esqueci de falar: o soro também acabou");
  let ia = await daIA(a);
  assert.equal(ia.length, antes + 1);
  assert.equal(ia.at(-1), AVISO_NA_FILA);

  // Logo em seguida: nada de novo (nem para outra mensagem, nem para "obrigada")
  await escreve(telefone, "e a gaze também");
  await escreve(telefone, "obrigada 🙏");
  ia = await daIA(a);
  assert.equal(ia.length, antes + 1);

  // A conversa continua na fila e as mensagens do contato estão todas lá (não lidas)
  const agora = await conversaDo(telefone);
  assert.equal(agora.status, "AGUARDANDO");
  assert.equal(agora.urgente, false);

  // A prévia da lista mostra o que o CONTATO escreveu, não o aviso automático
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie });
  const item = fila.dados.find((x) => x.id === a.id);
  assert.equal(item.ultima.remetente, "CONTATO");
  assert.equal(item.ultima.texto, "obrigada 🙏");
});

test("FILA: só cortesia logo depois de entrar na fila → não recebe nada", async () => {
  const telefone = "5500970000002";
  const a = await naFila(telefone);
  const antes = (await daIA(a)).length;
  await escreve(telefone, "ok, obrigada!");
  assert.equal((await daIA(a)).length, antes);
});

test("FILA: passou o tempo → recebe de novo; \"0\" desliga o aviso", async () => {
  const telefone = "5500970000003";
  const a = await naFila(telefone);
  await escreve(telefone, "alguém aí?");
  // Finge que o aviso saiu há 11 minutos (o padrão é 10)
  const aviso = (await mensagensDa(a)).filter((m) => m.texto === AVISO_NA_FILA).at(-1);
  await prisma.mensagem.update({ where: { id: aviso.id }, data: { enviadaEm: new Date(Date.now() - 11 * 60000) } });
  await prisma.atendimento.update({ where: { id: a.id }, data: { aguardandoDesde: new Date(Date.now() - 20 * 60000) } });
  await escreve(telefone, "ainda estou esperando");
  assert.equal((await daIA(a)).filter((t) => t === AVISO_NA_FILA).length, 2);

  // Desligado: nada mais sai, mesmo depois do tempo
  process.env.FILA_MINUTOS_ENTRE_AVISOS = "0";
  await prisma.mensagem.updateMany({
    where: { atendimentoId: a.id, texto: AVISO_NA_FILA },
    data: { enviadaEm: new Date(Date.now() - 60 * 60000) },
  });
  await escreve(telefone, "e agora?");
  assert.equal((await daIA(a)).filter((t) => t === AVISO_NA_FILA).length, 2);
});

test("FILA: fora do horário → o aviso diz que a equipe responde depois", async () => {
  // Setor que nunca está aberto: das 00:00 até 00:00 não sobra nenhum minuto (vale em qualquer dia)
  await prisma.setor.update({
    where: { id: setor.id },
    data: { horarioInicio: "00:00", horarioFim: "00:00", diasAtendimento: "0,1,2,3,4,5,6", mensagemForaHorario: "Estamos fechados agora." },
  });
  const telefone = "5500970000004";
  const a = await naFila(telefone);
  await escreve(telefone, "tem alguém aí?");
  assert.equal((await daIA(a)).at(-1), "Recebi sua mensagem 👍 Estamos fechados agora.");
});

test("FILA: sinal de urgência enquanto espera → vira URGENTE, 192 na hora e alarme; não repete o 192", async () => {
  const telefone = "5500970000005";
  const a = await naFila(telefone);
  const { eventos, parar } = ouvirPainel(setor.id);
  try {
    await escreve(telefone, "Ela desmaiou agora!");
  } finally {
    parar();
  }
  const agora = await conversaDo(telefone);
  assert.equal(agora.urgente, true);
  assert.equal(agora.status, "AGUARDANDO");
  const msgs = await mensagensDa(a);
  assert.match(msgs.filter((m) => m.remetente === "IA").at(-1).texto, /192/);
  assert.ok(msgs.some((m) => m.remetente === "SISTEMA" && /Ficou URGENTE/.test(m.texto)));
  // O alarme (nova_na_fila urgente) e o aviso de mensagem já como urgente
  assert.ok(eventos.some((e) => e.nome === "nova_na_fila" && e.dados.urgente === true));
  assert.ok(eventos.some((e) => e.nome === "mensagem_do_contato" && e.dados.urgente === true));

  // Escreveu de novo a urgência logo depois: o 192 não vai outra vez
  const com192 = (await daIA(a)).filter((t) => t.includes("192")).length;
  await escreve(telefone, "ela continua desmaiada");
  assert.equal((await daIA(a)).filter((t) => t.includes("192")).length, com192);
});

// ---------- urgência genérica (ainda com a IA) ----------
test("URGÊNCIA GENÉRICA: \"é urgente!\" → pergunta o que está acontecendo, sem pedir nome e sem alarme", async () => {
  const telefone = "5500970000006";
  await escreve(telefone, "É urgente!!");
  const a = await conversaDo(telefone);
  assert.equal(a.status, "IA_ATENDENDO"); // continua com a IA, esperando a pessoa contar
  assert.equal(a.urgente, false);
  const ia = await daIA(a);
  assert.equal(ia.length, 1);
  // A pergunta vem PRIMEIRO, o aviso da LGPD depois; nada de "qual é o seu nome"
  assert.ok(ia[0].startsWith(PERGUNTA_URGENCIA), ia[0]);
  assert.match(ia[0], /LGPD/);
  assert.doesNotMatch(ia[0], /seu nome/i);

  // Contou o que houve e é grave: urgência de verdade, como sempre
  await escreve(telefone, "minha mãe está com falta de ar");
  const depois = await conversaDo(telefone);
  assert.equal(depois.urgente, true);
  assert.equal(depois.status, "AGUARDANDO");
  assert.equal(depois.triagem, "URGENTE");
});

test("URGÊNCIA GENÉRICA: repetiu \"socorro\" sem contar o que houve → passa para uma atendente", async () => {
  const telefone = "5500970000007";
  await escreve(telefone, "socorro");
  await escreve(telefone, "SOCORRO, rápido por favor");
  const a = await conversaDo(telefone);
  assert.equal(a.status, "AGUARDANDO");
  assert.equal(a.triagem, "PEDIU_HUMANO");
  assert.equal(a.urgente, false); // sem sinal clínico, sem alarme de urgência
  assert.match(a.resumoIA, /não contou o que está acontecendo/);
  assert.match((await daIA(a)).at(-1), /chamar uma atendente/);
});
