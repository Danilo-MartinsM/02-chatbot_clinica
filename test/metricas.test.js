// ============================================================
// metricas.test.js — os números da tela de Métricas.
// Criamos conversas com horários CONTROLADOS ("entrou na fila há 10 min,
// foi assumida há 4 min" = 6 min de espera) e conferimos as contas.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, setor, outro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco(); // juliana (admin) e fernanda
  outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000002" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outro.id },
  });
});

const minutosAtras = (min) => new Date(Date.now() - min * 60 * 1000);
let telefone = 5511900000000;

// Cria uma conversa direto no banco, com os horários que o teste quiser
async function conversa({ setorId = setor.id, criada = 0, ...campos }) {
  const contato = await prisma.contato.create({ data: { telefone: String(telefone++) } });
  return prisma.atendimento.create({
    data: {
      setorId,
      setorEntradaId: setorId,
      contatoId: contato.id,
      canal: "SIMULADOR",
      criadoEm: minutosAtras(criada),
      ...campos,
    },
  });
}

const metricas = (cookie, consulta = "dias=7") => pedido(url, `/api/metricas?${consulta}`, { cookie });

test("MÉTRICAS: espera média/maior, duração, triagem e volume do período", async () => {
  // Assumida: 6 min de espera; encerrada 3 min depois de assumir
  await conversa({
    criada: 12, status: "FECHADO", triagem: "CONCLUIDA",
    aguardandoDesde: minutosAtras(10), assumidoEm: minutosAtras(4), fechadoEm: minutosAtras(1),
  });
  // Assumida: 10 min de espera; ainda em atendimento
  await conversa({
    criada: 22, status: "EM_ATENDIMENTO", triagem: "URGENTE", urgente: true,
    aguardandoDesde: minutosAtras(20), assumidoEm: minutosAtras(10),
  });
  // Na fila há 15 min; a IA pediu humano
  await conversa({ criada: 16, status: "AGUARDANDO", triagem: "PEDIU_HUMANO", aguardandoDesde: minutosAtras(15) });
  // Ainda com a IA
  await conversa({ criada: 1 });
  // De OUTRO setor: não pode entrar na conta
  await conversa({ setorId: outro.id, criada: 5, triagem: "ERRO_IA" });

  const r = await metricas(await entrar(url, "fernanda"));
  assert.equal(r.status, 200);
  const m = r.dados;
  assert.equal(m.setor.nome, "Setor de Teste");
  assert.equal(m.volume.total, 4);
  assert.equal(m.volume.encerradas, 1);
  assert.equal(m.volume.urgentes, 1);
  assert.equal(m.espera.quantas, 2);
  assert.equal(m.espera.mediaMin, 8); // (6 + 10) / 2
  assert.equal(m.espera.maiorMin, 10);
  assert.equal(m.duracao.mediaMin, 3);
  assert.deepEqual(m.triagem, {
    CONCLUIDA: 1, PEDIU_HUMANO: 1, URGENTE: 1, ERRO_IA: 0, INTERROMPIDA: 0, SEM_AVANCO: 0, RETORNO: 0, INICIADA_PELA_EQUIPE: 0, COM_A_IA: 1,
  });
  assert.deepEqual(
    { IA: m.agora.IA_ATENDENDO, fila: m.agora.AGUARDANDO, atendendo: m.agora.EM_ATENDIMENTO },
    { IA: 1, fila: 1, atendendo: 1 }
  );
  assert.equal(Math.round(m.agora.esperandoHaMaisTempoMin), 15);

  // Um item por dia (dias sem conversa = 0), e a soma bate com o total
  assert.equal(m.volume.porDia.length, 7);
  assert.equal(m.volume.porDia.reduce((s, d) => s + d.total, 0), 4);
});

test("MÉTRICAS: o período corta as conversas antigas (hoje × 7 dias × 30 dias)", async () => {
  await conversa({ criada: 0 }); // agora
  await conversa({ criada: 3 * 24 * 60 }); // há 3 dias
  await conversa({ criada: 20 * 24 * 60 }); // há 20 dias
  await conversa({ criada: 40 * 24 * 60 }); // há 40 dias: fora de todos

  const fernanda = await entrar(url, "fernanda");
  assert.equal((await metricas(fernanda, "dias=1")).dados.volume.total, 1);
  assert.equal((await metricas(fernanda, "dias=7")).dados.volume.total, 2);
  assert.equal((await metricas(fernanda, "dias=30")).dados.volume.total, 3);
  assert.equal((await metricas(fernanda, "dias=30")).dados.volume.porDia.length, 30);
});

test("MÉTRICAS: cada setor vê o seu; só admin escolhe outro; período inválido = 400", async () => {
  await conversa({ setorId: outro.id });
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana"); // admin
  const roberto = await entrar(url, "roberto");

  assert.equal((await metricas(fernanda, `dias=7&setorId=${outro.id}`)).status, 403);
  assert.equal((await metricas(roberto)).dados.volume.total, 1); // o Financeiro dele
  const admin = await metricas(juliana, `dias=7&setorId=${outro.id}`);
  assert.equal(admin.dados.setor.nome, "Financeiro");
  assert.equal(admin.dados.volume.total, 1);
  assert.equal((await metricas(juliana, "dias=7&setorId=9999")).status, 400);
  assert.equal((await metricas(fernanda, "dias=5")).status, 400);
  assert.equal((await pedido(url, "/api/metricas")).status, 401); // sem login
});

test("ASSUMIR guarda a hora; assumir direto da IA marca a triagem como INTERROMPIDA", async () => {
  const fernanda = await entrar(url, "fernanda");
  const daIA = await conversa({ status: "IA_ATENDENDO" });
  const daFila = await conversa({ status: "AGUARDANDO", triagem: "CONCLUIDA", aguardandoDesde: minutosAtras(5) });

  for (const a of [daIA, daFila]) {
    const r = await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
    assert.equal(r.status, 200);
  }
  const ia = await prisma.atendimento.findUnique({ where: { id: daIA.id } });
  const fila = await prisma.atendimento.findUnique({ where: { id: daFila.id } });
  assert.equal(ia.triagem, "INTERROMPIDA");
  assert.equal(fila.triagem, "CONCLUIDA"); // não muda
  assert.ok(ia.assumidoEm && fila.assumidoEm);
  // Assumir de novo (já está em atendimento): 409
  assert.equal((await pedido(url, `/api/atendimentos/${daFila.id}/assumir`, { metodo: "PATCH", cookie: fernanda })).status, 409);
});

test("TRIAGEM: a conversa guarda como a triagem terminou (pedir atendente / urgência)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const enviar = (tel, texto) =>
    pedido(url, "/api/simulador/mensagem", { metodo: "POST", cookie: fernanda, corpo: { telefone: tel, texto } });

  await enviar("5511955550001", "quero falar com uma atendente");
  await enviar("5511955550002", "meu pai está com falta de ar");
  const pediu = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5511955550001" } } });
  const urgente = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5511955550002" } } });
  assert.equal(pediu.triagem, "PEDIU_HUMANO");
  assert.equal(urgente.triagem, "URGENTE");
});
