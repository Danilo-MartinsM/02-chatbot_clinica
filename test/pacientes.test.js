// ============================================================
// pacientes.test.js — a página PACIENTES (rotas/pacientes.js) e as sugestões da IA (ficha-ia.js).
//
// O que precisa ser verdade:
//   - todos veem; edita quem é de um setor que conversou sobre o paciente (admin: todos);
//     paciente cadastrado à mão, sem conversa nenhuma: qualquer atendente edita
//   - lista com busca (sem acento), plano e "com sugestões", conversa mais recente primeiro
//   - a equipe adiciona, corrige, suspende, reativa e apaga remédios, alergias e cuidados
//   - a IA NUNCA grava direto: só SUGERIDO; Ignorar não volta a ser sugerido
//   - ligar e desligar contatos; observações gerais
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";
import { registrarSugestoesClinicas } from "../src/ficha-ia.js";

let url, fechar, setor, outroSetor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco();
  outroSetor = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000007" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outroSetor.id },
  });
});

// Um paciente ligado a um contato, com uma conversa no setor pedido
async function criarPaciente(nome, { setorId = setor.id, telefone = "5585900001" + Math.floor(Math.random() * 1000), data = "2026-12-10T10:00:00Z", ...dados } = {}) {
  const contato = await prisma.contato.create({ data: { telefone, nome: `Contato de ${nome}` } });
  const paciente = await prisma.paciente.create({ data: { nome, ...dados } });
  await prisma.vinculo.create({ data: { contatoId: contato.id, pacienteId: paciente.id, parentesco: "filha" } });
  const conversa = await prisma.atendimento.create({
    data: { setorEntradaId: setorId, setorId, contatoId: contato.id, pacienteId: paciente.id, canal: "SIMULADOR", status: "FECHADO", criadoEm: new Date(data) },
  });
  return { paciente, contato, conversa };
}

test("LISTA: todos veem, busca sem acento, filtro de plano, mais recente primeiro", async () => {
  const { paciente: rosa } = await criarPaciente("Rosa Freitas", { plano: "Unimed", data: "2026-12-01T10:00:00Z" });
  const { paciente: joao } = await criarPaciente("João Lima", { setorId: outroSetor.id, cpf: "12345678909", data: "2026-12-12T10:00:00Z" });
  const manual = await prisma.paciente.create({ data: { nome: "Sem Conversa" } });
  const fernanda = await entrar(url, "fernanda");
  const listar = async (q = "") => (await pedido(url, `/api/pacientes${q}`, { cookie: fernanda })).dados;

  const tudo = await listar();
  assert.deepEqual(tudo.itens.map((p) => p.id), [joao.id, rosa.id, manual.id]); // sem conversa vai para o fim
  assert.equal(tudo.itens[1].contatos[0].parentesco, "filha");
  assert.deepEqual((await listar("?busca=joao")).itens.map((p) => p.id), [joao.id]);
  assert.deepEqual((await listar("?busca=456.789")).itens.map((p) => p.id), [joao.id]);
  assert.deepEqual((await listar("?plano=unimed")).itens.map((p) => p.id), [rosa.id]);
  assert.deepEqual((await pedido(url, "/api/pacientes/planos", { cookie: fernanda })).dados, ["Unimed"]);
});

test("FICHA: quem edita; paciente à mão; observações; ligar contato", async () => {
  const { paciente: doFinanceiro, conversa } = await criarPaciente("Rosa", { setorId: outroSetor.id });
  const fernanda = await entrar(url, "fernanda");
  const ficha = await pedido(url, `/api/pacientes/${doFinanceiro.id}`, { cookie: fernanda });
  assert.equal(ficha.status, 200); // todos veem
  assert.equal(ficha.dados.podeEditar, false);
  assert.equal(ficha.dados.conversas[0].id, conversa.id);
  assert.equal(ficha.dados.conversas[0].podeAbrir, false);
  const negado = await pedido(url, `/api/pacientes/${doFinanceiro.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { plano: "X" } });
  assert.equal(negado.status, 403);

  // Cadastrar à mão (sem conversa): qualquer atendente edita
  const novo = await pedido(url, "/api/pacientes", { metodo: "POST", cookie: fernanda, corpo: { nome: "Pedro Alves", dataNascimento: "01/02/1940", observacoes: "Acamado" } });
  assert.equal(novo.status, 201);
  const fichaNovo = await pedido(url, `/api/pacientes/${novo.dados.id}`, { cookie: fernanda });
  assert.equal(fichaNovo.dados.podeEditar, true);
  assert.equal(fichaNovo.dados.paciente.observacoes, "Acamado");
  assert.deepEqual(fichaNovo.dados.paciente.aConferir, []); // escrito pela equipe: já conferido

  const salvar = await pedido(url, `/api/pacientes/${novo.dados.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { observacoes: "Acamado, usa fralda" } });
  assert.equal(salvar.status, 200);

  // Ligar um contato que existe, mudar o parentesco, desligar
  const contato = await prisma.contato.create({ data: { telefone: "5585911112222", nome: "Ana" } });
  const base = `/api/pacientes/${novo.dados.id}/contatos`;
  assert.equal((await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { contatoId: contato.id, parentesco: "neta" } })).status, 201);
  assert.equal((await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { contatoId: contato.id } })).status, 409);
  assert.equal((await pedido(url, `${base}/${contato.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { parentesco: "sobrinha" } })).status, 200);
  const comContato = await pedido(url, `/api/pacientes/${novo.dados.id}`, { cookie: fernanda });
  assert.equal(comContato.dados.contatos[0].parentesco, "sobrinha");
  assert.equal((await pedido(url, `${base}/${contato.id}`, { metodo: "DELETE", cookie: fernanda })).status, 200);
  assert.equal(await prisma.vinculo.count({ where: { pacienteId: novo.dados.id } }), 0);
});

test("REMÉDIOS: adicionar, corrigir, suspender, reativar e apagar", async () => {
  const { paciente } = await criarPaciente("Rosa");
  const fernanda = await entrar(url, "fernanda");
  const base = `/api/pacientes/${paciente.id}/itens`;
  const novo = await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { tipo: "REMEDIO", nome: "Losartana", dose: "50 mg", comoUsar: "de manhã" } });
  assert.equal(novo.status, 201);
  assert.equal((await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { tipo: "OUTRO", nome: "X" } })).status, 400);
  assert.equal((await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { tipo: "ALERGIA", nome: " " } })).status, 400);
  const item = `${base}/${novo.dados.id}`;
  assert.equal((await pedido(url, item, { metodo: "PATCH", cookie: fernanda, corpo: { dose: "100 mg" } })).status, 200);
  assert.equal((await pedido(url, `${item}/suspender`, { metodo: "POST", cookie: fernanda })).status, 200);
  let salvo = await prisma.pacienteItem.findUnique({ where: { id: novo.dados.id } });
  assert.equal(salvo.situacao, "SUSPENSO");
  assert.equal(salvo.dose, "100 mg");
  assert.ok(salvo.suspensoEm);
  const ficha = await pedido(url, `/api/pacientes/${paciente.id}`, { cookie: fernanda });
  assert.equal(ficha.dados.itens[0].criadoPor, "Fernanda");
  assert.equal(ficha.dados.itens[0].suspensoPor, "Fernanda");
  assert.equal((await pedido(url, `${item}/reativar`, { metodo: "POST", cookie: fernanda })).status, 200);
  salvo = await prisma.pacienteItem.findUnique({ where: { id: novo.dados.id } });
  assert.equal(salvo.situacao, "ATIVO");
  assert.equal(salvo.suspensoEm, null);
  assert.equal((await pedido(url, item, { metodo: "DELETE", cookie: fernanda })).status, 200);
  assert.equal(await prisma.pacienteItem.count(), 0);

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "adicionou_item_paciente" } });
  assert.doesNotMatch(registro.detalhe, /Losartana/); // o nome do remédio não vai para o registro

  const roberto = await entrar(url, "roberto");
  assert.equal((await pedido(url, base, { metodo: "POST", cookie: roberto, corpo: { tipo: "REMEDIO", nome: "X" } })).status, 403);
});

test("IA: só sugere; Adicionar com correção; Ignorar não volta", async () => {
  const { paciente, conversa } = await criarPaciente("Rosa");
  await prisma.pacienteItem.create({ data: { pacienteId: paciente.id, tipo: "REMEDIO", nome: "Dipirona", dose: "500 mg" } });
  const ouvido = {
    remedios: [
      { nome: "Losartana", dose: "50 mg", comoUsar: "de manhã", trecho: "ela toma losartana 50 mg de manhã" },
      { nome: "dipirona", dose: "500 mg", trecho: "e dipirona" }, // já existe: não sugere
      { nome: "", trecho: "vazio" }, // sem nome: ignorado
    ],
    alergias: [{ nome: "Penicilina", trecho: "é alérgica a penicilina" }],
  };
  assert.equal(await registrarSugestoesClinicas(paciente.id, conversa.id, ouvido), 2);
  assert.equal(await registrarSugestoesClinicas(paciente.id, conversa.id, ouvido), 0); // de novo: nada repetido
  const sugeridos = await prisma.pacienteItem.findMany({ where: { situacao: "SUGERIDO" }, orderBy: { nome: "asc" } });
  assert.deepEqual(sugeridos.map((i) => i.nome), ["Losartana", "Penicilina"]);
  assert.equal(sugeridos[0].trechoIA, "ela toma losartana 50 mg de manhã");

  const fernanda = await entrar(url, "fernanda");
  const base = `/api/pacientes/${paciente.id}/itens`;
  const lista = await pedido(url, "/api/pacientes", { cookie: fernanda });
  assert.equal(lista.dados.itens[0].temSugestoes, true);
  // Sugestão não se edita direto: só Adicionar/Ignorar
  assert.equal((await pedido(url, `${base}/${sugeridos[0].id}`, { metodo: "PATCH", cookie: fernanda, corpo: { dose: "1" } })).status, 400);
  // Adicionar corrigindo a dose
  assert.equal((await pedido(url, `${base}/${sugeridos[0].id}/aceitar`, { metodo: "POST", cookie: fernanda, corpo: { dose: "25 mg" } })).status, 200);
  const aceito = await prisma.pacienteItem.findUnique({ where: { id: sugeridos[0].id }, include: { criadoPor: true } });
  assert.equal(aceito.situacao, "ATIVO");
  assert.equal(aceito.dose, "25 mg");
  assert.equal(aceito.criadoPor.nome, "Fernanda");
  // Ignorar: some da ficha e não volta a ser sugerido
  assert.equal((await pedido(url, `${base}/${sugeridos[1].id}/ignorar`, { metodo: "POST", cookie: fernanda })).status, 200);
  assert.equal(await registrarSugestoesClinicas(paciente.id, conversa.id, { alergias: [{ nome: "penicilina", trecho: "x" }] }), 0);
  const ficha = await pedido(url, `/api/pacientes/${paciente.id}`, { cookie: fernanda });
  assert.equal(ficha.dados.itens.some((i) => i.nome === "Penicilina"), false);
});

test("PROFISSIONAIS: cadastrar na hora ou escolher, papel, tirar da ficha; quem edita", async () => {
  const { paciente } = await criarPaciente("Rosa");
  const { paciente: outro } = await criarPaciente("João");
  const fernanda = await entrar(url, "fernanda"); // mesmo setor das conversas: edita
  const roberto = await entrar(url, "roberto"); // outro setor: só vê
  const base = `/api/pacientes/${paciente.id}/profissionais`;

  // Cadastra e liga de uma vez; nome e função são obrigatórios
  let r = await pedido(url, base, { metodo: "POST", cookie: fernanda, corpo: { novo: { nome: "Dra. Ana" } } });
  assert.equal(r.status, 400);
  r = await pedido(url, base, {
    metodo: "POST", cookie: fernanda,
    corpo: { novo: { nome: "Dra. Ana Souza", funcao: "Médico(a)", especialidade: "Geriatria", registro: "CRM-CE 1234" }, papel: "médica responsável" },
  });
  assert.equal(r.status, 201);
  const anaId = r.dados.profissionalId;

  // O mesmo profissional acompanha outro paciente: escolhe da lista (busca sem cadastrar de novo)
  const busca = await pedido(url, "/api/profissionais?busca=geria", { cookie: roberto });
  assert.deepEqual(busca.dados.itens.map((p) => [p.id, p.pacientes]), [[anaId, 1]]);
  r = await pedido(url, `/api/pacientes/${outro.id}/profissionais`, { metodo: "POST", cookie: fernanda, corpo: { profissionalId: anaId } });
  assert.equal(r.status, 201);
  r = await pedido(url, `/api/pacientes/${outro.id}/profissionais`, { metodo: "POST", cookie: fernanda, corpo: { profissionalId: anaId } });
  assert.equal(r.status, 409); // já acompanha
  assert.equal((await pedido(url, "/api/profissionais", { cookie: fernanda })).dados.itens[0].pacientes, 2);

  // Na ficha (todos veem), com o papel
  const ficha = (await pedido(url, `/api/pacientes/${paciente.id}`, { cookie: roberto })).dados;
  assert.equal(ficha.profissionais.length, 1);
  assert.equal(ficha.profissionais[0].nome, "Dra. Ana Souza");
  assert.equal(ficha.profissionais[0].papel, "médica responsável");

  // Outro setor não liga nem tira
  r = await pedido(url, `${base}/${anaId}`, { metodo: "DELETE", cookie: roberto });
  assert.equal(r.status, 403);

  // Muda o papel; tira da ficha (o cadastro continua para o outro paciente)
  r = await pedido(url, `${base}/${anaId}`, { metodo: "PATCH", cookie: fernanda, corpo: { papel: "visita 1x por mês" } });
  assert.equal(r.status, 200);
  assert.equal((await prisma.pacienteProfissional.findFirst({ where: { pacienteId: paciente.id } })).papel, "visita 1x por mês");
  r = await pedido(url, `${base}/${anaId}`, { metodo: "DELETE", cookie: fernanda });
  assert.equal(r.status, 200);
  assert.equal(await prisma.pacienteProfissional.count({ where: { profissionalId: anaId } }), 1);
  assert.equal(await prisma.profissional.count(), 1);

  // Corrigir o cadastro do profissional (qualquer pessoa da equipe)
  r = await pedido(url, `/api/profissionais/${anaId}`, { metodo: "PATCH", cookie: roberto, corpo: { telefone: "85 99999-0000" } });
  assert.equal(r.status, 200);
  assert.equal(r.dados.telefone, "85 99999-0000");
  r = await pedido(url, `/api/profissionais/${anaId}`, { metodo: "PATCH", cookie: roberto, corpo: { nome: "" } });
  assert.equal(r.status, 400);

  // Funções: as comuns primeiro
  const funcoes = (await pedido(url, "/api/profissionais/funcoes", { cookie: roberto })).dados;
  assert.equal(funcoes[0], "Médico(a)");

  // Registro de acesso: sem nomes, só ids
  const registros = await prisma.registroAcesso.findMany({ where: { acao: "ligou_profissional_paciente" } });
  assert.equal(registros.length, 2);
  assert.ok(registros.every((x) => !/Ana/.test(x.detalhe ?? "")));
});

test("PÁGINA PROFISSIONAIS: lista com filtro de função, ficha com pacientes, apagar só admin", async () => {
  const { paciente: rosa } = await criarPaciente("Rosa"); // conversa no setor da Fernanda
  const { paciente: joao } = await criarPaciente("João", { setorId: outroSetor.id }); // no do Roberto
  const ana = await prisma.profissional.create({ data: { nome: "Dra. Ana", funcao: "Médico(a)" } });
  await prisma.profissional.create({ data: { nome: "Beto", funcao: "Fisioterapeuta" } });
  await prisma.pacienteProfissional.createMany({
    data: [{ pacienteId: rosa.id, profissionalId: ana.id, papel: "responsável" }, { pacienteId: joao.id, profissionalId: ana.id }],
  });
  const fernanda = await entrar(url, "fernanda");

  const fisio = (await pedido(url, "/api/profissionais?funcao=fisioterapeuta", { cookie: fernanda })).dados;
  assert.deepEqual(fisio.itens.map((p) => p.nome), ["Beto"]);
  assert.equal(fisio.total, 1);

  const ficha = (await pedido(url, `/api/profissionais/${ana.id}`, { cookie: fernanda })).dados;
  assert.equal(ficha.profissional.nome, "Dra. Ana");
  assert.deepEqual(ficha.pacientes.map((p) => [p.nome, p.papel, p.podeEditar]), [["João", null, false], ["Rosa", "responsável", true]]);
  assert.equal(ficha.podeApagar, false);

  // Observações do profissional
  let r = await pedido(url, `/api/profissionais/${ana.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { observacoes: "Atende só à tarde." } });
  assert.equal(r.dados.observacoes, "Atende só à tarde.");

  // Apagar: só admin; some dos pacientes
  r = await pedido(url, `/api/profissionais/${ana.id}`, { metodo: "DELETE", cookie: fernanda });
  assert.equal(r.status, 403);
  const admin = await entrar(url, "juliana"); // juliana é admin
  r = await pedido(url, `/api/profissionais/${ana.id}`, { metodo: "DELETE", cookie: admin });
  assert.equal(r.status, 200);
  assert.equal(await prisma.pacienteProfissional.count(), 0);
  assert.equal((await pedido(url, `/api/profissionais/${ana.id}`, { cookie: fernanda })).status, 404);
});
