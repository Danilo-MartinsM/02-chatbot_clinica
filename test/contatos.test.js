// ============================================================
// contatos.test.js — a página CONTATOS (rotas/contatos.js).
//
// O que precisa ser verdade:
//   - todos os setores veem todos os contatos (com o histórico inteiro)
//   - editar: só quem é de um setor com o qual o contato conversou (o admin edita todos)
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

test("CONTATOS: todos os setores veem todos, quem falou por último primeiro", async () => {
  const antigo = await criarContato("5585911110001", { nome: "Ana", datas: ["2026-12-01T10:00:00Z"] });
  const recente = await criarContato("5585911110002", { nome: "Bruno", datas: ["2026-12-02T10:00:00Z", "2026-12-12T10:00:00Z"] });
  const doFinanceiro = await criarContato("5585911110003", { nome: "Carla", setorId: outroSetor.id });
  await ligarPaciente(recente, { nome: "Zélia" });
  await ligarPaciente(recente, { nome: "Antônio" });

  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, "/api/contatos", { cookie: fernanda });
  assert.equal(r.status, 200);
  // O do Financeiro também aparece para ela
  assert.deepEqual(r.dados.itens.map((c) => c.id), [recente.id, doFinanceiro.id, antigo.id]);
  assert.equal(r.dados.total, 3);
  assert.equal(r.dados.itens[0].conversas, 2);
  assert.deepEqual(r.dados.itens[0].pacientes, ["Antônio", "Zélia"]); // em ordem alfabética
  assert.equal(new Date(r.dados.itens[0].ultimaConversa).toISOString(), "2026-12-12T10:00:00.000Z");

  // O Roberto (Financeiro) também vê os três
  const roberto = await entrar(url, "roberto");
  const todos = await pedido(url, "/api/contatos", { cookie: roberto });
  assert.equal(todos.dados.total, 3);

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

test("FICHA: contato, pacientes e conversas de todos os setores; outro setor vê mas não edita", async () => {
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
  // Ela vê as duas conversas (a do Financeiro também), mas só "abre" a do setor dela
  assert.deepEqual(r.dados.conversas.map((c) => c.setor), ["Financeiro", "Setor de Teste"]);
  assert.deepEqual(r.dados.conversas.map((c) => c.podeAbrir), [false, true]);
  assert.equal(r.dados.anotadoPelaIA.nome, "Outro"); // o que a IA anotou na mais recente
  assert.equal(r.dados.podeEditar, true); // o contato conversou com o setor dela

  // Um contato que só conversou com o setor da Fernanda: o Roberto vê, mas não pode editar
  const roberto = await entrar(url, "roberto");
  const soDaFernanda = await criarContato("5585944440002");
  const deOutroSetor = await pedido(url, `/api/contatos/${soDaFernanda.id}`, { cookie: roberto });
  assert.equal(deOutroSetor.status, 200);
  assert.equal(deOutroSetor.dados.podeEditar, false);
  // O admin (Juliana) pode editar qualquer um
  const juliana = await entrar(url, "juliana");
  const doFinanceiro = await criarContato("5585944440003", { setorId: outroSetor.id });
  assert.equal((await pedido(url, `/api/contatos/${doFinanceiro.id}`, { cookie: juliana })).dados.podeEditar, true);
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

  // Outro setor: vê, mas não edita (403), nem cadastra paciente
  const roberto = await entrar(url, "roberto");
  const deOutro = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: roberto, corpo: { nome: "X" } });
  assert.equal(deOutro.status, 403);
  const paciente = await pedido(url, `/api/contatos/${contato.id}/pacientes`, { metodo: "POST", cookie: roberto, corpo: { nome: "X" } });
  assert.equal(paciente.status, 403);
  assert.equal((await prisma.contato.findUnique({ where: { id: contato.id } })).nome, "Lúcia Gomes"); // não mudou
  // O admin edita (qualquer contato)
  const juliana = await entrar(url, "juliana");
  const admin = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: juliana, corpo: { nome: "Lúcia G." } });
  assert.equal(admin.status, 200);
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

test("FILTROS: perfil, plano e sem paciente cadastrado; lista de planos sem repetir", async () => {
  const familiar = await criarContato("5585977770001", { tipo: "FAMILIAR", datas: ["2026-12-03T10:00:00Z"] });
  const medico = await criarContato("5585977770002", { tipo: "MEDICO", datas: ["2026-12-02T10:00:00Z"] });
  const semPerfil = await criarContato("5585977770003", { datas: ["2026-12-01T10:00:00Z"] });
  await ligarPaciente(familiar, { nome: "Rosa", plano: "Unimed" });
  await ligarPaciente(medico, { nome: "Pedro", plano: " unimed " }); // mesmo plano, escrito diferente
  await ligarPaciente(medico, { nome: "Ana", plano: "Camed" });
  const fernanda = await entrar(url, "fernanda");
  const listar = async (filtros) =>
    (await pedido(url, `/api/contatos?${new URLSearchParams(filtros)}`, { cookie: fernanda })).dados.itens.map((c) => c.id);

  assert.deepEqual(await listar({ perfil: "FAMILIAR" }), [familiar.id]);
  assert.deepEqual(await listar({ perfil: "SEM" }), [semPerfil.id]);
  assert.deepEqual(await listar({ plano: "UNIMED" }), [familiar.id, medico.id]);
  assert.deepEqual(await listar({ plano: "Camed" }), [medico.id]);
  assert.deepEqual(await listar({ semPaciente: "1" }), [semPerfil.id]);
  assert.deepEqual(await listar({ perfil: "MEDICO", plano: "Unimed" }), [medico.id]); // os filtros se somam
  assert.deepEqual(await listar({ perfil: "QUALQUER" }), [familiar.id, medico.id, semPerfil.id]); // inválido = ignora

  const planos = await pedido(url, "/api/contatos/planos", { cookie: fernanda });
  assert.equal(planos.status, 200);
  assert.deepEqual(planos.dados.map((p) => p.toLowerCase()), ["camed", "unimed"]);
});

test("OBSERVAÇÕES: salvar na ficha, aparecer no painel Dados e só o setor do contato edita", async () => {
  const contato = await criarContato("5585988880001");
  const conversa = await prisma.atendimento.findFirst({ where: { contatoId: contato.id } });
  const fernanda = await entrar(url, "fernanda");
  const texto = "Prefere ligação à tarde.\nMãe alérgica a dipirona.";
  const r = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { observacoes: texto } });
  assert.equal(r.status, 200);

  const ficha = await pedido(url, `/api/contatos/${contato.id}`, { cookie: fernanda });
  assert.equal(ficha.dados.contato.observacoes, texto); // as quebras de linha ficam
  const lista = await pedido(url, "/api/contatos", { cookie: fernanda });
  assert.equal(lista.dados.itens[0].temObservacoes, true);
  const dados = await pedido(url, `/api/atendimentos/${conversa.id}`, { cookie: fernanda });
  assert.equal(dados.dados.contato.observacoes, texto); // aparece no drawer Dados

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "editou_contato" } });
  assert.match(registro.detalhe, /observações/);
  assert.doesNotMatch(registro.detalhe, /dipirona/); // o texto não vai para o registro

  // Apagar = mandar vazio
  await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { observacoes: "  " } });
  assert.equal((await prisma.contato.findUnique({ where: { id: contato.id } })).observacoes, null);

  const roberto = await entrar(url, "roberto");
  const deOutro = await pedido(url, `/api/contatos/${contato.id}`, { metodo: "PATCH", cookie: roberto, corpo: { observacoes: "x" } });
  assert.equal(deOutro.status, 403);
});
