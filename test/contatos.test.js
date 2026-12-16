// ============================================================
// contatos.test.js — a página CONTATOS (rotas/contatos.js).
//
// O que precisa ser verdade:
//   - a atendente vê só os contatos que conversaram com o setor dela; o admin vê todos
//   - a lista vem com quem falou por último primeiro, e pagina de 20 em 20
//   - a busca acha por nome (sem acento), nome do paciente, telefone e CPF
//   - a ficha traz o contato, os pacientes ligados e o histórico de conversas (do que ela pode ver)
//   - dá para corrigir o contato e o paciente; dados errados voltam com uma mensagem clara
//   - toda edição vai para o registro de acesso com o NOME dos campos, nunca o valor
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, setor, outroSetor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco();
  // Um segundo setor, com o Roberto (atendente só dele)
  outroSetor = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000007" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outroSetor.id },
  });
});

// Cria um contato com uma conversa em cada data pedida (no setor escolhido)
async function criarContato(telefone, { nome, setorId = setor.id, datas = ["2026-12-10T10:00:00Z"], ...outros } = {}) {
  const contato = await prisma.contato.create({ data: { telefone, nome, ...outros } });
  for (const data of datas) {
    await prisma.atendimento.create({
      data: { setorEntradaId: setorId, setorId, contatoId: contato.id, canal: "SIMULADOR", status: "FECHADO", criadoEm: new Date(data) },
    });
  }
  return contato;
}

// Liga um paciente novo ao contato
async function ligarPaciente(contato, dados, parentesco = "filha") {
  const paciente = await prisma.paciente.create({ data: dados });
  await prisma.vinculo.create({ data: { contatoId: contato.id, pacienteId: paciente.id, parentesco } });
  return paciente;
}

test("CONTATOS: cada setor vê os seus, o admin vê todos, quem falou por último primeiro", async () => {
  const antigo = await criarContato("5585911110001", { nome: "Ana", datas: ["2026-12-01T10:00:00Z"] });
  const recente = await criarContato("5585911110002", { nome: "Bruno", datas: ["2026-12-02T10:00:00Z", "2026-12-12T10:00:00Z"] });
  const doFinanceiro = await criarContato("5585911110003", { nome: "Carla", setorId: outroSetor.id });
  await ligarPaciente(recente, { nome: "Zélia" });
  await ligarPaciente(recente, { nome: "Antônio" });

  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, "/api/contatos", { cookie: fernanda });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados.itens.map((c) => c.id), [recente.id, antigo.id]); // sem o do Financeiro
  assert.equal(r.dados.total, 2);
  assert.equal(r.dados.itens[0].conversas, 2);
  assert.deepEqual(r.dados.itens[0].pacientes, ["Antônio", "Zélia"]); // em ordem alfabética
  assert.equal(new Date(r.dados.itens[0].ultimaConversa).toISOString(), "2026-12-12T10:00:00.000Z");

  // O admin (Juliana) vê os três
  const juliana = await entrar(url, "juliana");
  const todos = await pedido(url, "/api/contatos", { cookie: juliana });
  assert.deepEqual(todos.dados.itens.map((c) => c.id).sort(), [antigo.id, recente.id, doFinanceiro.id].sort());

  // Sem login: 401
  assert.equal((await pedido(url, "/api/contatos")).status, 401);
});

test("CONTATOS: busca por nome sem acento, paciente, telefone e CPF", async () => {
  const joao = await criarContato("5585922220001", { nome: "João Pereira" });
  const perfil = await criarContato("5585922220002", { nomePerfil: "Mari 🌸" });
  const filha = await criarContato("5585922220003", { nome: "Lúcia" });
  await ligarPaciente(filha, { nome: "Sebastião Gomes", cpf: "12345678909" });
  const fernanda = await entrar(url, "fernanda");
  const buscar = async (termo) =>
    (await pedido(url, `/api/contatos?busca=${encodeURIComponent(termo)}`, { cookie: fernanda })).dados.itens.map((c) => c.id);

  assert.deepEqual(await buscar("joao"), [joao.id]); // sem acento acha "João"
  assert.deepEqual(await buscar("MARI"), [perfil.id]); // nome do perfil do WhatsApp
  assert.deepEqual(await buscar("sebastiao"), [filha.id]); // nome do paciente
  assert.deepEqual(await buscar("(85) 92222-0001"), [joao.id]); // telefone com pontuação
  assert.deepEqual(await buscar("456.789"), [filha.id]); // pedaço do CPF
  assert.deepEqual(await buscar("ninguem"), []);
  assert.deepEqual(await buscar("%"), []); // "%" é letra comum na busca, não "qualquer coisa"

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "buscou_contatos" } });
  assert.ok(registro); // LGPD: a busca fica anotada
});

test("CONTATOS: lista paginada de 20 em 20", async () => {
  for (let i = 0; i < 25; i++) {
    await criarContato(`55859333300${String(i).padStart(2, "0")}`, { datas: [new Date(Date.UTC(2026, 11, 1, i)).toISOString()] });
  }
  const fernanda = await entrar(url, "fernanda");
  const p1 = await pedido(url, "/api/contatos", { cookie: fernanda });
  const p2 = await pedido(url, "/api/contatos?pagina=2", { cookie: fernanda });
  assert.equal(p1.dados.itens.length, 20);
  assert.equal(p2.dados.itens.length, 5);
  assert.equal(p1.dados.totalPaginas, 2);
  assert.equal(p2.dados.pagina, 2);
  const ids = new Set([...p1.dados.itens, ...p2.dados.itens].map((c) => c.id));
  assert.equal(ids.size, 25); // nenhum repetido nem perdido entre as páginas
});

test("FICHA: contato, pacientes e conversas; outro setor recebe 404", async () => {
  const contato = await criarContato("5585944440001", { nome: "Lúcia", tipo: "FAMILIAR" });
  await ligarPaciente(contato, {
    nome: "Sebastião", cpf: "12345678909", numeroCarteirinha: "ABC-1", plano: "Unimed",
    dataNascimento: new Date(Date.UTC(1950, 2, 5)), endereco: "Rua A, 10",
  });
  // Uma conversa do Financeiro com o mesmo contato, com o que a IA anotou
  await prisma.atendimento.create({
    data: {
      setorEntradaId: outroSetor.id, setorId: outroSetor.id, contatoId: contato.id, canal: "SIMULADOR",
      criadoEm: new Date("2026-12-15T10:00:00Z"), dadosColetados: { nomePaciente: "Outro", motivo: "boleto" },
    },
  });

  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, `/api/contatos/${contato.id}`, { cookie: fernanda });
  assert.equal(r.status, 200);
  assert.equal(r.dados.contato.nome, "Lúcia");
  assert.equal(r.dados.contato.perfil, "FAMILIAR");
  assert.equal(r.dados.pacientes.length, 1);
  assert.equal(r.dados.pacientes[0].dataNascimento, "05/03/1950");
  assert.equal(r.dados.pacientes[0].plano, "Unimed");
  assert.equal(r.dados.pacientes[0].parentesco, "filha");
  assert.equal(r.dados.conversas.length, 1); // a do Financeiro não aparece para ela
  assert.equal(r.dados.conversas[0].podeAbrir, true);
  assert.equal(r.dados.anotadoPelaIA, null); // a anotação era de uma conversa que ela não vê

  // O admin vê as duas, mas só "abre" a do setor dele
  const juliana = await entrar(url, "juliana");
  const admin = await pedido(url, `/api/contatos/${contato.id}`, { cookie: juliana });
  assert.deepEqual(admin.dados.conversas.map((c) => c.podeAbrir), [false, true]);
  assert.equal(admin.dados.anotadoPelaIA.nome, "Outro");

  // Roberto (Financeiro) vê; um contato só da Fernanda, não
  const roberto = await entrar(url, "roberto");
  const soDaFernanda = await criarContato("5585944440002");
  assert.equal((await pedido(url, `/api/contatos/${soDaFernanda.id}`, { cookie: roberto })).status, 404);
  assert.equal((await pedido(url, "/api/contatos/999999", { cookie: fernanda })).status, 404);
  assert.equal((await pedido(url, "/api/contatos/abc", { cookie: fernanda })).status, 404);

  assert.ok(await prisma.registroAcesso.findFirst({ where: { acao: "abriu_contato" } })); // LGPD: quem viu
});

test("EDITAR CONTATO: nome e perfil; telefone não muda; perfil inválido = 400", async () => {
  const contato = await criarContato("5585955550001", { nome: "Lucia" });
  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, `/api/contatos/${contato.id}`, {
    metodo: "PATCH", cookie: fernanda, corpo: { nome: "  Lúcia Gomes ", perfil: "FAMILIAR", telefone: "000" },
  });
  assert.equal(r.status, 200);
  const salvo = await prisma.contato.findUnique({ where: { id: contato.id } });
  assert.equal(salvo.nome, "Lúcia Gomes");
  assert.equal(salvo.tipo, "FAMILIAR");
  assert.equal(salvo.telefone, "5585955550001");

  const ruim = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { perfil: "CHEFE" } });
  assert.equal(ruim.status, 400);
  const vazio = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: fernanda, corpo: {} });
  assert.equal(vazio.status, 400);

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "editou_contato" } });
  assert.match(registro.detalhe, /nome, perfil/);
  assert.doesNotMatch(registro.detalhe, /Gomes/); // o VALOR não vai para o registro

  const roberto = await entrar(url, "roberto");
  const deOutro = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: roberto, corpo: { nome: "X" } });
  assert.equal(deOutro.status, 404);
});

test("PACIENTE: cadastrar, corrigir e conferir CPF, data e dono", async () => {
  const contato = await criarContato("5585966660001");
  const fernanda = await entrar(url, "fernanda");
  const caminho = `/api/contatos/${contato.id}/pacientes`;

  // Cadastrar
  const novo = await pedido(url, caminho, {
    metodo: "POST", cookie: fernanda,
    corpo: { nome: "Sebastião", cpf: "123.456.789-09", dataNascimento: "05/03/1950", plano: "Unimed", parentesco: "pai" },
  });
  assert.equal(novo.status, 201);
  const paciente = await prisma.paciente.findUnique({ where: { id: novo.dados.id }, include: { vinculos: true } });
  assert.equal(paciente.cpf, "12345678909"); // só os números
  assert.equal(paciente.dataNascimento.toISOString(), "1950-03-05T00:00:00.000Z");
  assert.equal(paciente.vinculos[0].contatoId, contato.id);
  assert.equal(paciente.vinculos[0].parentesco, "pai");

  // Erros com mensagem clara
  const semNome = await pedido(url, caminho, { metodo: "POST", cookie: fernanda, corpo: { cpf: "" } });
  assert.equal(semNome.status, 400);
  const cpfCurto = await pedido(url, caminho, { metodo: "POST", cookie: fernanda, corpo: { nome: "X", cpf: "123" } });
  assert.match(cpfCurto.dados.erro, /11 números/);
  const dataRuim = await pedido(url, caminho, { metodo: "POST", cookie: fernanda, corpo: { nome: "X", dataNascimento: "31/02/1950" } });
  assert.match(dataRuim.dados.erro, /Data de nascimento/);
  const repetido = await pedido(url, caminho, { metodo: "POST", cookie: fernanda, corpo: { nome: "X", cpf: "12345678909" } });
  assert.equal(repetido.status, 409);

  // Corrigir (só o que veio muda; vazio apaga o campo)
  const editar = (id, corpo) => pedido(url, `${caminho}/${id}`, { metodo: "PATCH", cookie: fernanda, corpo });
  assert.equal((await editar(paciente.id, { endereco: "Rua B, 20", plano: "", parentesco: "esposo" })).status, 200);
  const depois = await prisma.paciente.findUnique({ where: { id: paciente.id }, include: { vinculos: true } });
  assert.equal(depois.endereco, "Rua B, 20");
  assert.equal(depois.plano, null);
  assert.equal(depois.nome, "Sebastião"); // não veio: ficou igual
  assert.equal(depois.vinculos[0].parentesco, "esposo");
  assert.equal((await editar(paciente.id, { nome: "" })).status, 400); // nome não pode ficar vazio

  // CPF de outro paciente: 409
  const outro = await ligarPaciente(contato, { nome: "Maria", cpf: "98765432100" });
  assert.equal((await editar(outro.id, { cpf: "12345678909" })).status, 409);

  // Paciente que NÃO é deste contato: 404 (não dá para editar qualquer paciente pelo id)
  const estranho = await prisma.paciente.create({ data: { nome: "Estranho" } });
  assert.equal((await editar(estranho.id, { nome: "Hackeado" })).status, 404);

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "editou_paciente" } });
  for (const campo of ["endereço", "plano", "parentesco"]) assert.match(registro.detalhe, new RegExp(campo));
  assert.doesNotMatch(registro.detalhe, /Rua B/);
});
