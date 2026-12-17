// ============================================================
// dados-ia.test.js — quando a IA pode mexer no cadastro (src/dados-ia.js + conversa.js).
//
// O que precisa ser verdade (pedido do Danilo, 17/12: "a IA não pode ficar bagunçando"):
//   - a IA só preenche o que está vazio; nunca apaga um dado que ela não ouviu de novo
//   - valor diferente vira SUGESTÃO (Usar / Ignorar na ficha), não troca sozinho
//   - na MESMA conversa a IA ainda corrige o que ela mesma escreveu (entendeu errado)
//   - o que a atendente conferiu (✓) ou editou, a IA nunca muda
//   - sem CPF, a mesma "Dona Rosa" do mesmo contato não vira dois pacientes
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";
import { mesclarDadosDaIA, mesmoValor, camposAConferir, CAMPOS_PACIENTE } from "../src/dados-ia.js";
import { salvarPaciente, atualizarContatoPelaIA } from "../src/conversa.js";

// ---------- As regras, sem banco ----------
test("REGRAS: vazio preenche, igual não mexe, diferente vira sugestão", () => {
  const atual = { nome: "Rosa", endereco: "Rua A, 10", plano: null, conferidos: [], origemIA: { nome: 1, endereco: 1 } };
  const data = mesclarDadosDaIA({
    atual, campos: CAMPOS_PACIENTE, atendimentoId: 2, agora: new Date("2026-12-17T12:00:00Z"),
    ouvido: { nome: "rosa", endereco: "Rua B, 20", plano: "Unimed", cpf: "" },
  });
  assert.equal(data.nome, undefined); // "rosa" = "Rosa": igual, não mexe
  assert.equal(data.plano, "Unimed"); // estava vazio: preenche
  assert.equal(data.endereco, undefined); // diferente, de OUTRA conversa: não troca...
  assert.deepEqual(data.sugestoesIA.endereco, { valor: "Rua B, 20", atendimentoId: 2, em: "2026-12-17T12:00:00.000Z" }); // ...vira sugestão
  assert.equal(data.origemIA.plano, 2);
  assert.equal("cpf" in data, false); // não ouviu: nunca apaga
});

test("REGRAS: na mesma conversa corrige; conferido nunca muda", () => {
  const atual = { endereco: "Rua A", plano: "Camed", conferidos: ["plano"], origemIA: { endereco: 5, plano: 5 } };
  const data = mesclarDadosDaIA({ atual, campos: CAMPOS_PACIENTE, atendimentoId: 5, ouvido: { endereco: "Rua A, 10", plano: "Unimed" } });
  assert.equal(data.endereco, "Rua A, 10"); // a IA corrigiu o que ela mesma escreveu nesta conversa
  assert.equal(data.plano, undefined); // conferido: não troca
  assert.equal(data.sugestoesIA.plano.valor, "Unimed"); // só sugere
  assert.ok(mesmoValor("Rua  das Flores ", "rua das flores"));
  assert.deepEqual(camposAConferir({ nome: "X", cpf: "1", plano: null, conferidos: ["cpf"] }, CAMPOS_PACIENTE), ["nome"]);
});

// ---------- No banco, pelo caminho da conversa ----------
let url, fechar, setor;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => (setor = await prepararBanco()));

async function novaConversa(contatoId) {
  return prisma.atendimento.create({
    data: { setorEntradaId: setor.id, setorId: setor.id, contatoId, canal: "SIMULADOR", status: "FECHADO" },
  });
}

test("CONVERSAS: sem CPF não duplica, não apaga e deixa sugestão", async () => {
  const contato = await prisma.contato.create({ data: { telefone: "5585900000001" } });
  const c1 = await novaConversa(contato.id);
  await salvarPaciente(c1, { nomePaciente: "Rosa Freitas", endereco: "Rua A, 10", plano: "Unimed", parentesco: "filha" }, "FAMILIAR");
  const c2 = await novaConversa(contato.id);
  // 2ª conversa: nome escrito diferente, sem endereço, outro plano
  await salvarPaciente(c2, { nomePaciente: "rosa  freitas", plano: "Camed", carteirinha: "C-9", parentesco: "neta" }, "FAMILIAR");

  const pacientes = await prisma.paciente.findMany();
  assert.equal(pacientes.length, 1); // reaproveitou: nada de "Rosa" repetida
  const rosa = pacientes[0];
  assert.equal(rosa.endereco, "Rua A, 10"); // não ouviu de novo: continua
  assert.equal(rosa.plano, "Unimed"); // diferente: não trocou...
  assert.equal(rosa.sugestoesIA.plano.valor, "Camed"); // ...virou sugestão
  assert.equal(rosa.numeroCarteirinha, "C-9"); // estava vazio: preencheu
  const vinculo = await prisma.vinculo.findFirst();
  assert.equal(vinculo.parentesco, "filha"); // parentesco não é trocado
  assert.equal((await prisma.atendimento.findUnique({ where: { id: c2.id } })).pacienteId, rosa.id);
});

test("CONTATO: nome e perfil da IA seguem as mesmas regras", async () => {
  const contato = await prisma.contato.create({ data: { telefone: "5585900000002" } });
  const c1 = await novaConversa(contato.id);
  await atualizarContatoPelaIA(contato.id, c1.id, { nome: "Camila", tipo: "FAMILIAR" });
  await atualizarContatoPelaIA(contato.id, c1.id, { nome: "Camila Freitas", tipo: "FAMILIAR" }); // mesma conversa: corrige
  const c2 = await novaConversa(contato.id);
  await atualizarContatoPelaIA(contato.id, c2.id, { nome: "Carla", tipo: "MEDICO" }); // outra conversa: sugere
  const salvo = await prisma.contato.findUnique({ where: { id: contato.id } });
  assert.equal(salvo.nome, "Camila Freitas");
  assert.equal(salvo.tipo, "FAMILIAR");
  assert.equal(salvo.sugestoesIA.nome.valor, "Carla");
  assert.equal(salvo.sugestoesIA.tipo.valor, "MEDICO");
});

test("FICHA: a conferir, ✓ conferir, Usar e Ignorar sugestão, editar marca conferido", async () => {
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: (await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000007" } })).id },
  });
  const contato = await prisma.contato.create({ data: { telefone: "5585900000003" } });
  const c1 = await novaConversa(contato.id);
  await salvarPaciente(c1, { nomePaciente: "Rosa", endereco: "Rua A", plano: "Unimed", dataNascimento: "05/03/1950" }, "FAMILIAR");
  await atualizarContatoPelaIA(contato.id, c1.id, { nome: "Camila", tipo: "FAMILIAR" });
  const c2 = await novaConversa(contato.id);
  await salvarPaciente(c2, { nomePaciente: "Rosa", endereco: "Rua B", plano: "Camed", dataNascimento: "06/03/1950" }, "FAMILIAR");
  await atualizarContatoPelaIA(contato.id, c2.id, { tipo: "PACIENTE" });
  const rosa = await prisma.paciente.findFirst();

  const fernanda = await entrar(url, "fernanda");
  const base = `/api/contatos/${contato.id}`;
  const ficha = async () => (await pedido(url, base, { cookie: fernanda })).dados;

  let f = await ficha();
  assert.deepEqual(f.contato.aConferir.sort(), ["nome", "perfil"]);
  assert.equal(f.contato.sugestoes.perfil.valor, "PACIENTE");
  const p = f.pacientes[0];
  assert.deepEqual(p.aConferir.sort(), ["dataNascimento", "endereco", "nome", "plano"]);
  assert.equal(p.sugestoes.dataNascimento.valor, "06/03/1950"); // data no formato da tela
  assert.equal(p.sugestoes.endereco.valor, "Rua B");

  // ✓ só no nome do paciente; depois "conferir tudo" do contato
  assert.equal((await pedido(url, `${base}/pacientes/${rosa.id}/conferir`, { metodo: "POST", cookie: fernanda, corpo: { campos: ["nome"] } })).status, 200);
  assert.equal((await pedido(url, `${base}/conferir`, { metodo: "POST", cookie: fernanda, corpo: {} })).status, 200);
  // Usar a sugestão de endereço; ignorar a de plano e a de perfil
  assert.equal((await pedido(url, `${base}/pacientes/${rosa.id}/sugestoes/endereco`, { metodo: "POST", cookie: fernanda, corpo: { usar: true } })).status, 200);
  assert.equal((await pedido(url, `${base}/pacientes/${rosa.id}/sugestoes/plano`, { metodo: "POST", cookie: fernanda, corpo: { usar: false } })).status, 200);
  assert.equal((await pedido(url, `${base}/sugestoes/perfil`, { metodo: "POST", cookie: fernanda, corpo: { usar: false } })).status, 200);
  assert.equal((await pedido(url, `${base}/sugestoes/perfil`, { metodo: "POST", cookie: fernanda, corpo: { usar: true } })).status, 404); // já foi decidida
  // Editar à mão a data: vira conferida e a sugestão dela some
  assert.equal((await pedido(url, `${base}/pacientes/${rosa.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { dataNascimento: "07/03/1950" } })).status, 200);

  f = await ficha();
  assert.deepEqual(f.contato.aConferir, []);
  assert.deepEqual(f.contato.sugestoes, {});
  assert.equal(f.contato.perfil, "FAMILIAR"); // ignorou: continua como estava
  const depois = f.pacientes[0];
  assert.equal(depois.endereco, "Rua B"); // usou a sugestão
  assert.equal(depois.plano, "Unimed"); // ignorou
  assert.equal(depois.dataNascimento, "07/03/1950");
  assert.deepEqual(depois.aConferir, ["plano"]); // só o plano ainda não foi conferido
  assert.deepEqual(depois.sugestoes, {});

  // Conferido: a IA não troca mais (só sugere)
  const c3 = await novaConversa(contato.id);
  await salvarPaciente(c3, { nomePaciente: "Rosa", endereco: "Rua C" }, "FAMILIAR");
  const final = await prisma.paciente.findUnique({ where: { id: rosa.id } });
  assert.equal(final.endereco, "Rua B");
  assert.equal(final.sugestoesIA.endereco.valor, "Rua C");

  // Outro setor não confere nem decide sugestão
  const roberto = await entrar(url, "roberto");
  assert.equal((await pedido(url, `${base}/pacientes/${rosa.id}/sugestoes/endereco`, { metodo: "POST", cookie: roberto, corpo: { usar: true } })).status, 403);
  assert.ok(await prisma.registroAcesso.findFirst({ where: { acao: "usou_sugestao_ia" } }));
});
