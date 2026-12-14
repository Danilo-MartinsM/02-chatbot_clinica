// ============================================================
// api.test.js — testes do servidor "por fora", como o painel usa:
// login, triagem pelo simulador e a TRAVA de atendimento.
// Usa o banco de teste (clinica_teste), que é apagado antes de cada teste.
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
beforeEach(prepararBanco); // cada teste começa com o banco limpo

// Atalho: manda uma mensagem pelo simulador como se fosse o paciente
async function mensagemDoPaciente(cookie, telefone, texto) {
  const r = await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie,
    corpo: { telefone, texto, nome: "Paciente Teste" },
  });
  assert.equal(r.status, 200);
}

async function atendimentoDo(telefone) {
  return prisma.atendimento.findFirst({
    where: { contato: { telefone } },
    orderBy: { id: "desc" },
    include: { mensagens: { orderBy: { id: "asc" } } },
  });
}

// ---------------- Login ----------------

test("LOGIN: sem login, as rotas do painel respondem 401", async () => {
  const r = await pedido(url, "/api/atendimentos/contagem");
  assert.equal(r.status, 401);
});

test("LOGIN: senha errada é recusada com mensagem genérica", async () => {
  const r = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario: "juliana", senha: "errada" },
  });
  assert.equal(r.status, 401);
  assert.equal(r.dados.erro, "Usuário ou senha incorretos.");
});

test("LOGIN: usuário inexistente recebe a MESMA mensagem (não revela quem existe)", async () => {
  const r = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario: "ninguem", senha: "x" },
  });
  assert.equal(r.status, 401);
  assert.equal(r.dados.erro, "Usuário ou senha incorretos.");
});

test("LOGIN: senha certa entra, com cookie httpOnly, e /api/eu diz quem é", async () => {
  const r = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario: "juliana", senha: "senha-de-teste" },
  });
  assert.equal(r.status, 200);
  assert.match(r.cookie, /HttpOnly/i); // o JavaScript da página não consegue ler o cookie
  const eu = await pedido(url, "/api/eu", { cookie: r.cookie.split(";")[0] });
  assert.equal(eu.dados.nome, "Juliana");
});

test("LOGIN: atendente desativada não entra", async () => {
  await prisma.atendente.update({ where: { usuario: "fernanda" }, data: { ativo: false } });
  const r = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario: "fernanda", senha: "senha-de-teste" },
  });
  assert.equal(r.status, 401);
});

// ---------------- Triagem ----------------

test("TRIAGEM: urgência manda para a fila na hora, marcada como urgente e com o 192", async () => {
  const cookie = await entrar(url, "juliana");
  await mensagemDoPaciente(cookie, "5511900000001", "Minha mãe está com falta de ar");

  const atendimento = await atendimentoDo("5511900000001");
  assert.equal(atendimento.status, "AGUARDANDO");
  assert.equal(atendimento.urgente, true);
  const respostaIA = atendimento.mensagens.find((m) => m.remetente === "IA");
  assert.match(respostaIA.texto, /192/);
  assert.match(respostaIA.texto, /LGPD/); // aviso de privacidade na 1ª resposta
});

test("TRIAGEM: pedir 'atendente' passa para a fila", async () => {
  const cookie = await entrar(url, "juliana");
  await mensagemDoPaciente(cookie, "5511900000002", "oi");
  await mensagemDoPaciente(cookie, "5511900000002", "quero falar com um atendente");
  assert.equal((await atendimentoDo("5511900000002")).status, "AGUARDANDO");
});

test("TRIAGEM: o aviso de privacidade vai só na PRIMEIRA resposta", async () => {
  const cookie = await entrar(url, "juliana");
  await mensagemDoPaciente(cookie, "5511900000003", "oi");
  await mensagemDoPaciente(cookie, "5511900000003", "sou a Ana");
  const respostas = (await atendimentoDo("5511900000003")).mensagens.filter(
    (m) => m.remetente === "IA"
  );
  assert.equal(respostas.length, 2);
  assert.match(respostas[0].texto, /LGPD/);
  assert.doesNotMatch(respostas[1].texto, /LGPD/);
});

test("TRIAGEM: urgentes aparecem primeiro na fila", async () => {
  const cookie = await entrar(url, "juliana");
  await mensagemDoPaciente(cookie, "5511900000004", "quero falar com atendente");
  await mensagemDoPaciente(cookie, "5511900000005", "meu pai desmaiou");
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie });
  assert.equal(fila.dados.length, 2);
  assert.equal(fila.dados[0].urgente, true);
});

test("TRIAGEM: conversa do simulador é marcada como SIMULADOR (nunca vai ao WhatsApp)", async () => {
  const cookie = await entrar(url, "juliana");
  await mensagemDoPaciente(cookie, "5511900000006", "oi");
  const atendimento = await atendimentoDo("5511900000006");
  assert.equal(atendimento.canal, "SIMULADOR");
  assert.ok(atendimento.mensagens.every((m) => m.statusEntrega === null));
});

// ---------------- Trava de atendimento ----------------

test("TRAVA: só quem assumiu responde; a outra só lê; ninguém assume duas vezes", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  await mensagemDoPaciente(juliana, "5511900000010", "quero falar com atendente");
  const { id } = await atendimentoDo("5511900000010");

  // Antes de assumir, ninguém responde
  let r = await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "oi" },
  });
  assert.equal(r.status, 403);

  // Juliana assume; Fernanda tenta assumir o mesmo → 409 (conflito)
  r = await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  assert.equal(r.status, 200);
  r = await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(r.status, 409);

  // Fernanda não pode responder, nem devolver, nem encerrar
  r = await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: fernanda, corpo: { texto: "oi" },
  });
  assert.equal(r.status, 403);
  r = await pedido(url, `/api/atendimentos/${id}/devolver`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(r.status, 409);
  r = await pedido(url, `/api/atendimentos/${id}/fechar`, { metodo: "PATCH", cookie: fernanda });
  assert.equal(r.status, 409);

  // Mas Fernanda consegue LER a conversa
  r = await pedido(url, `/api/atendimentos/${id}/mensagens`, { cookie: fernanda });
  assert.equal(r.status, 200);

  // Juliana responde: mensagem vazia é recusada, a de verdade é salva
  r = await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "   " },
  });
  assert.equal(r.status, 400);
  r = await pedido(url, `/api/atendimentos/${id}/mensagens`, {
    metodo: "POST", cookie: juliana, corpo: { texto: "Olá, aqui é a Juliana" },
  });
  assert.equal(r.status, 201);
});

test("TRAVA: devolver volta para a fila sem atendente; encerrar tira das abas", async () => {
  const juliana = await entrar(url, "juliana");
  await mensagemDoPaciente(juliana, "5511900000011", "quero falar com atendente");
  const { id } = await atendimentoDo("5511900000011");

  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  let r = await pedido(url, `/api/atendimentos/${id}/devolver`, { metodo: "PATCH", cookie: juliana });
  assert.equal(r.status, 200);
  let a = await prisma.atendimento.findUnique({ where: { id } });
  assert.equal(a.status, "AGUARDANDO");
  assert.equal(a.atendenteId, null);

  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  r = await pedido(url, `/api/atendimentos/${id}/fechar`, { metodo: "PATCH", cookie: juliana });
  assert.equal(r.status, 200);
  a = await prisma.atendimento.findUnique({ where: { id } });
  assert.equal(a.status, "FECHADO");
  assert.ok(a.fechadoEm);

  const contagem = await pedido(url, "/api/atendimentos/contagem", { cookie: juliana });
  assert.deepEqual(contagem.dados, { IA_ATENDENDO: 0, AGUARDANDO: 0, EM_ATENDIMENTO: 0, naoLidas: 0 });
});

test("TRAVA: depois de encerrado, uma mensagem nova abre um atendimento NOVO", async () => {
  const juliana = await entrar(url, "juliana");
  await mensagemDoPaciente(juliana, "5511900000012", "quero falar com atendente");
  const primeiro = await atendimentoDo("5511900000012");
  await pedido(url, `/api/atendimentos/${primeiro.id}/assumir`, { metodo: "PATCH", cookie: juliana });
  await pedido(url, `/api/atendimentos/${primeiro.id}/fechar`, { metodo: "PATCH", cookie: juliana });

  await mensagemDoPaciente(juliana, "5511900000012", "oi de novo");
  const segundo = await atendimentoDo("5511900000012");
  assert.notEqual(segundo.id, primeiro.id);
  // Logo depois de encerrar, a conversa nova é um RETORNO: vai direto para a fila, sem a IA
  // (o "depois de 10 minutos volta para a IA" está em retorno.test.js)
  assert.equal(segundo.status, "AGUARDANDO");
  assert.equal(segundo.retornoDeId, primeiro.id);
});

test("STATUS: só aceita os status das 3 abas", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, "/api/atendimentos?status=FECHADO", { cookie: juliana });
  assert.equal(r.status, 400);
});

// ---------------- Resumo depois da triagem ----------------

test("RESUMO: depois que a atendente assume, 'Atualizar' relê a conversa toda; encerrar também atualiza", async () => {
  const juliana = await entrar(url, "juliana");
  await mensagemDoPaciente(juliana, "5511900000077", "quero falar com atendente");
  const { id } = await atendimentoDo("5511900000077");
  await pedido(url, `/api/atendimentos/${id}/assumir`, { metodo: "PATCH", cookie: juliana });
  await pedido(url, `/api/atendimentos/${id}/mensagens`, { metodo: "POST", cookie: juliana, corpo: { texto: "Qual o CPF?" } });
  await mensagemDoPaciente(juliana, "5511900000077", "123.456.789-00");

  // Sem chave do Gemini (testes), a IA "falsa" diz quantas mensagens leu: prova que leu tudo
  let r = await pedido(url, `/api/atendimentos/${id}/resumo`, { metodo: "POST", cookie: juliana });
  assert.equal(r.status, 200);
  const total = (await atendimentoDo("5511900000077")).mensagens.filter((m) => m.remetente !== "SISTEMA").length;
  assert.match(r.dados.resumo, new RegExp(`${total} mensagens`));
  assert.equal((await prisma.atendimento.findUnique({ where: { id } })).resumoIA, r.dados.resumo);

  // Outro setor não pode
  const outro = await prisma.setor.create({ data: { nome: "Outro", telefoneWhatsapp: "15550000001", whatsappPhoneNumberId: "998" } });
  await prisma.atendente.update({ where: { usuario: "fernanda" }, data: { setorId: outro.id } });
  r = await pedido(url, `/api/atendimentos/${id}/resumo`, { metodo: "POST", cookie: await entrar(url, "fernanda") });
  assert.equal(r.status, 404);

  // Encerrar: o resumo é refeito "por trás" (a resposta não espera a IA)
  await prisma.atendimento.update({ where: { id }, data: { resumoIA: "antigo" } });
  r = await pedido(url, `/api/atendimentos/${id}/fechar`, { metodo: "PATCH", cookie: juliana });
  assert.equal(r.status, 200);
  let resumo = "antigo";
  for (let i = 0; i < 50 && resumo === "antigo"; i++) {
    await new Promise((ok) => setTimeout(ok, 20));
    resumo = (await prisma.atendimento.findUnique({ where: { id } })).resumoIA;
  }
  assert.match(resumo, /Resumo de teste/);
});

test("RESUMO: CPF dito à atendente completa o MESMO paciente da triagem (não cria outro)", async () => {
  const juliana = await entrar(url, "juliana");
  await mensagemDoPaciente(juliana, "5511900000078", "quero falar com atendente");
  const { id } = await atendimentoDo("5511900000078");
  const paciente = await prisma.paciente.create({ data: { nome: "Maria Souza" } });
  await prisma.atendimento.update({ where: { id }, data: { pacienteId: paciente.id, dadosColetados: { cpf: "123.456.789-09", plano: "Unimed" } } });
  const r = await pedido(url, `/api/atendimentos/${id}/resumo`, { metodo: "POST", cookie: juliana });
  assert.equal(r.status, 200);
  assert.equal(await prisma.paciente.count(), 1);
  assert.equal((await prisma.paciente.findUnique({ where: { id: paciente.id } })).cpf, "12345678909");
});
