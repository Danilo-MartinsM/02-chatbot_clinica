// ============================================================
// nova-conversa.test.js — a ORDEM da lista e a equipe INICIANDO conversas (18/12).
//
// O que precisa ser verdade:
//   - a lista de cada aba: urgentes em cima; depois a última mensagem mais recente primeiro
//   - "Nova conversa": cria a conversa já com quem iniciou (Atendendo), sem a IA,
//     com uma nota interna e a 1ª mensagem; a resposta do contato cai na MESMA conversa
//   - nome e perfil digitados só preenchem o cadastro vazio (e ficam "conferidos")
//   - conversa aberta com o número: não cria outra (409 com o id para abrir)
//   - limite por hora, setor que não é meu, número inválido
//   - regras: número digitado → só dígitos com 55; janela de 24 h da API oficial;
//     lista de números e "tem WhatsApp?" no modo Baileys
//   - procurar: acha pelo nome (sem acento), pelo paciente e pela agenda do celular
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { normalizarTelefone, motivoParaNaoIniciar, dentroDaJanela, limitePorHora } from "../src/nova-conversa.js";
import { ordenarPelaUltima } from "../src/rotas/atendimentos.js";
import { contatosDaAgenda } from "../src/baileys-cliente.js";
import { guardarAgenda } from "../src/agenda.js";
import { EventEmitter } from "node:events";
import { criarGerenteWeb } from "../src/whatsapp-web.js";

let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco()));

const iniciar = (cookie, corpo) => pedido(url, "/api/atendimentos/nova", { metodo: "POST", cookie, corpo });
const contatoEscreve = (cookie, telefone, texto) =>
  pedido(url, "/api/simulador/mensagem", { metodo: "POST", cookie, corpo: { telefone, texto } });

// ---------- Ordem da lista ----------
test("ORDEM: urgentes primeiro; depois quem teve mensagem mais recente", () => {
  const em = (min) => new Date(Date.UTC(2026, 11, 18, 10, min));
  const lista = [
    { id: 1, urgente: false, criadoEm: em(0), mensagens: [{ enviadaEm: em(5) }] },
    { id: 2, urgente: true, criadoEm: em(0), mensagens: [{ enviadaEm: em(1) }] },
    { id: 3, urgente: false, criadoEm: em(0), mensagens: [{ enviadaEm: em(30) }] },
    { id: 4, urgente: false, criadoEm: em(20), mensagens: [] }, // sem mensagem: vale a criação
    { id: 5, urgente: true, criadoEm: em(0), mensagens: [{ enviadaEm: em(9) }] },
  ];
  assert.deepEqual(ordenarPelaUltima(lista).map((a) => a.id), [5, 2, 3, 4, 1]);
});

test("ORDEM: a rota da aba devolve na ordem nova (e a fila deixou de ser 'mais antigo primeiro')", async () => {
  const juliana = await entrar(url, "juliana");
  const contato = await prisma.contato.create({ data: { telefone: "5500970000000" } });
  const criar = async (minutosAtras, urgente = false) => {
    const a = await prisma.atendimento.create({
      data: { setorId: setor.id, setorEntradaId: setor.id, contatoId: contato.id, status: "AGUARDANDO", urgente, aguardandoDesde: new Date(Date.now() - 3600_000) },
    });
    await prisma.mensagem.create({ data: { atendimentoId: a.id, remetente: "CONTATO", texto: "oi", enviadaEm: new Date(Date.now() - minutosAtras * 60_000) } });
    return a.id;
  };
  const antiga = await criar(50);
  const recente = await criar(2);
  const urgente = await criar(90, true);
  const r = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: juliana });
  assert.deepEqual(r.dados.map((a) => a.id), [urgente, recente, antiga]);
});

// ---------- Regras (sem banco) ----------
test("REGRAS: número digitado vira só dígitos com DDI", () => {
  assert.equal(normalizarTelefone("(85) 99999-0000"), "5585999990000");
  assert.equal(normalizarTelefone("85 3222-1111"), "558532221111");
  assert.equal(normalizarTelefone("085 99999-0000"), "5585999990000");
  assert.equal(normalizarTelefone("+55 85 99999-0000"), "5585999990000");
  assert.equal(normalizarTelefone("5585999990000"), "5585999990000");
  assert.equal(normalizarTelefone("+1 415 555 0100"), "14155550100");
  assert.equal(normalizarTelefone("9999"), null);
  assert.equal(normalizarTelefone(""), null);
  assert.equal(normalizarTelefone("abc"), null);
});

test("REGRAS: janela de 24 h (API oficial), lista de números e 'tem WhatsApp?' (Baileys)", () => {
  const agora = Date.now();
  assert.equal(dentroDaJanela(null), false);
  assert.equal(dentroDaJanela(new Date(agora - 23 * 3600_000), agora), true);
  assert.equal(dentroDaJanela(new Date(agora - 25 * 3600_000), agora), false);

  // WhatsApp desligado (desenvolvimento): nada sai, então pode
  assert.equal(motivoParaNaoIniciar({ provedor: "meta", envioLigado: false }), null);
  // Meta: escreveu há pouco pode; nunca escreveu, não (precisa de modelo aprovado)
  assert.equal(motivoParaNaoIniciar({ provedor: "meta", envioLigado: true, ultimaDoContato: new Date() }), null);
  assert.match(motivoParaNaoIniciar({ provedor: "meta", envioLigado: true, ultimaDoContato: null }), /modelo de mensagem/);
  // Baileys
  const web = (numero) => motivoParaNaoIniciar({ provedor: "web", envioLigado: true, numero });
  assert.match(web({ conectado: false }), /não está conectado/);
  assert.match(web({ conectado: true, permitido: false }), /WHATSAPP_TESTE_NUMEROS/);
  assert.match(web({ conectado: true, permitido: true, temWhatsapp: false }), /não tem WhatsApp/);
  assert.equal(web({ conectado: true, permitido: true, temWhatsapp: true }), null);
  assert.equal(web({ conectado: true, permitido: true, temWhatsapp: null }), null); // não deu para conferir: tenta

  assert.equal(limitePorHora({}), 10);
  assert.equal(limitePorHora({ NOVAS_CONVERSAS_POR_HORA: "3" }), 3);
  assert.equal(limitePorHora({ NOVAS_CONVERSAS_POR_HORA: "zero" }), 10);
});

// ---------- Iniciar ----------
test("NOVA: cria a conversa comigo, sem IA, com nota e a 1ª mensagem; a resposta cai nela", async () => {
  const fernanda = await entrar(url, "fernanda");
  const r = await iniciar(fernanda, { telefone: "(85) 99999-1111", texto: "Bom dia, Dra. Ana!", nome: "Dra. Ana", perfil: "MEDICO" });
  assert.equal(r.status, 201, JSON.stringify(r.dados));

  const a = await prisma.atendimento.findUnique({ where: { id: r.dados.id }, include: { contato: true, atendente: true } });
  assert.equal(a.status, "EM_ATENDIMENTO");
  assert.equal(a.atendente.nome, "Fernanda");
  assert.equal(a.triagem, "INICIADA_PELA_EQUIPE");
  assert.equal(a.setorEntradaId, setor.id);
  assert.equal(a.contato.telefone, "5585999991111");
  assert.equal(a.contato.nome, "Dra. Ana");
  assert.equal(a.contato.tipo, "MEDICO");
  assert.deepEqual([...a.contato.conferidos].sort(), ["nome", "tipo"]);

  const msgs = await prisma.mensagem.findMany({ where: { atendimentoId: a.id }, orderBy: { enviadaEm: "asc" } });
  assert.deepEqual(msgs.map((m) => m.remetente), ["SISTEMA", "ATENDENTE"]);
  assert.match(msgs[0].texto, /iniciada pela equipe \(Fernanda\)/);
  assert.equal(msgs[1].texto, "Bom dia, Dra. Ana!");

  // Aparece no "Atendendo" dela
  const lista = await pedido(url, "/api/atendimentos?status=EM_ATENDIMENTO&minhas=1", { cookie: fernanda });
  assert.deepEqual(lista.dados.map((x) => x.id), [a.id]);

  // A médica responde: mesma conversa, a IA fica quieta
  await contatoEscreve(fernanda, "5585999991111", "Bom dia! Pode falar.");
  const conversas = await prisma.atendimento.findMany({ where: { contatoId: a.contatoId } });
  assert.equal(conversas.length, 1);
  const depois = await prisma.mensagem.findMany({ where: { atendimentoId: a.id }, orderBy: { id: "asc" } });
  assert.deepEqual(depois.map((m) => m.remetente), ["SISTEMA", "ATENDENTE", "CONTATO"]);
});

test("NOVA: contato que já existe mantém o nome e o perfil que tinha", async () => {
  const juliana = await entrar(url, "juliana");
  await prisma.contato.create({ data: { telefone: "5585999992222", nome: "Carla", tipo: "FAMILIAR" } });
  const r = await iniciar(juliana, { telefone: "85999992222", texto: "Oi Carla", nome: "Outro nome", perfil: "MEDICO" });
  assert.equal(r.status, 201);
  const c = await prisma.contato.findUnique({ where: { telefone: "5585999992222" } });
  assert.equal(c.nome, "Carla");
  assert.equal(c.tipo, "FAMILIAR");
});

test("NOVA: com conversa aberta no número, não cria outra (409 com o id)", async () => {
  const fernanda = await entrar(url, "fernanda");
  await contatoEscreve(fernanda, "5585999993333", "oi, quero uma atendente");
  const aberta = await prisma.atendimento.findFirst({ where: { contato: { telefone: "5585999993333" } } });
  const r = await iniciar(fernanda, { telefone: "85 99999-3333", texto: "Olá" });
  assert.equal(r.status, 409);
  assert.equal(r.dados.atendimentoId, aberta.id);
  assert.equal(await prisma.atendimento.count(), 1);
});

test("NOVA: limite por hora, setor alheio, número inválido e mensagem vazia", async () => {
  const juliana = await entrar(url, "juliana");
  for (let i = 0; i < 10; i++) {
    const r = await iniciar(juliana, { telefone: `85999990${String(i).padStart(3, "0")}`, texto: "Olá" });
    assert.equal(r.status, 201);
  }
  const passou = await iniciar(juliana, { telefone: "85999998888", texto: "Olá" });
  assert.equal(passou.status, 429);
  assert.match(passou.dados.erro, /bloquear o número/);

  const outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000001" } });
  assert.equal((await iniciar(juliana, { telefone: "85999997777", texto: "Olá", setorId: outro.id })).status, 403);
  assert.equal((await iniciar(juliana, { telefone: "123", texto: "Olá" })).status, 400);
  assert.equal((await iniciar(juliana, { telefone: "85999997777", texto: "   " })).status, 400);
});

// ---------- Procurar ----------
test("PROCURAR: acha pelo nome sem acento, pelo paciente, pelo número e pela agenda do celular", async () => {
  const juliana = await entrar(url, "juliana");
  const joao = await prisma.contato.create({ data: { telefone: "5585988880001", nome: "João Médico", tipo: "MEDICO" } });
  const filha = await prisma.contato.create({ data: { telefone: "5585988880002", nomePerfil: "Lu" } });
  const paciente = await prisma.paciente.create({ data: { nome: "Dona Zélia" } });
  await prisma.vinculo.create({ data: { contatoId: filha.id, pacienteId: paciente.id } });
  await guardarAgenda(setor.id, [
    { telefone: "5585977770001", nome: "Dr. Joaquim Cardio" },
    { telefone: "5585988880001", nome: "Joao (repetido do sistema)" }, // já está no sistema: não repete
  ]);
  const outro = await prisma.setor.create({ data: { nome: "Outro", telefoneWhatsapp: "15550000002" } });
  await guardarAgenda(outro.id, [{ telefone: "5585977770002", nome: "Joana de outro setor" }]);

  const procurar = async (texto) => (await pedido(url, `/api/atendimentos/nova/procurar?texto=${encodeURIComponent(texto)}`, { cookie: juliana })).dados;

  const porNome = await procurar("joa");
  assert.deepEqual(porNome.map((r) => [r.origem, r.telefone]), [
    ["sistema", joao.telefone],
    ["celular", "5585977770001"],
  ]);
  assert.equal(porNome[0].perfil, "MEDICO");

  const porPaciente = await procurar("zelia");
  assert.equal(porPaciente.length, 1);
  assert.equal(porPaciente[0].telefone, filha.telefone);
  assert.equal(porPaciente[0].pacientes, "Dona Zélia");

  assert.equal((await procurar("88880002"))[0].telefone, filha.telefone);
  assert.deepEqual(await procurar("a"), []); // menos de 2 letras: nada
});

test("AGENDA: a Baileys manda os contatos; só os salvos no celular (com nome) e com número", async () => {
  const lista = contatosDaAgenda([
    { id: "5585911110000@s.whatsapp.net", name: "Dra. Ana", notify: "Ana 🌸" },
    { id: "123456@lid", phoneNumber: "5585922220000@s.whatsapp.net", name: "Enf. Bia" },
    { id: "999@lid", name: "Sem número conhecido" },
    { id: "5585933330000@s.whatsapp.net", notify: "Não salvo no celular" },
    { id: "5585944440000:12@s.whatsapp.net", name: "  Com aparelho  " },
  ]);
  assert.deepEqual(lista, [
    { telefone: "5585911110000", nome: "Dra. Ana" },
    { telefone: "5585922220000", nome: "Enf. Bia" },
    { telefone: "5585944440000", nome: "Com aparelho" },
  ]);
  // Gravar duas vezes o mesmo número só atualiza o nome
  await guardarAgenda(setor.id, [{ telefone: "5585911110000", nome: "Dra. Ana" }]);
  await guardarAgenda(setor.id, [{ telefone: "5585911110000", nome: "Dra. Ana Cardio" }, { telefone: "12", nome: "inválido" }]);
  const salvos = await prisma.contatoAgenda.findMany();
  assert.equal(salvos.length, 1);
  assert.equal(salvos[0].nome, "Dra. Ana Cardio");
});

test("AGENDA: o gerente repassa a agenda do número conectado; o adaptador confere lista e 'tem WhatsApp?'", async () => {
  const agendas = [];
  let client;
  const gerente = criarGerenteWeb({
    criarCliente: () => {
      client = new EventEmitter();
      Object.assign(client, {
        initialize: async () => {},
        destroy: async () => {},
        logout: async () => {},
        temWhatsapp: async (telefone) => telefone !== "5585900000000",
      });
      return client;
    },
    gerarImagemQr: async () => "",
    permitidos: new Set(["5585911110000", "5585900000000"]),
    receber: async () => {},
    aoEvento: { agenda: async (setorId, contatos) => agendas.push({ setorId, contatos }) },
    diagnosticar: () => {},
  });
  gerente.conectar(7);
  client.info = { wid: { user: "5585999990000" } };
  client.emit("ready");
  client.emit("contatos", [{ telefone: "5585911110000", nome: "Dra. Ana" }]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(agendas, [{ setorId: 7, contatos: [{ telefone: "5585911110000", nome: "Dra. Ana" }] }]);

  const adaptador = gerente.adaptadorDo(7);
  assert.equal(adaptador.permitido("5585911110000"), true);
  assert.equal(adaptador.permitido("5585922220000"), false);
  assert.equal(await adaptador.temWhatsapp("5585911110000"), true);
  assert.equal(await adaptador.temWhatsapp("5585900000000"), false);
});
