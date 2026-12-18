// ============================================================
// grupos.test.js — a ABA GRUPOS (src/grupos.js e src/rotas/grupos.js).
//
// O que precisa ser verdade:
//   - nos grupos a IA não faz nada: nenhuma conversa, contato ou paciente nasce de um grupo
//   - a mesma mensagem duas vezes é gravada uma vez; o que a clínica manda não conta como "não lida"
//   - cada setor vê só os grupos do seu número; o admin vê todos
//   - abrir o grupo zera as não lidas
//   - escrever no grupo: só no modo WhatsApp Web; sai com o nome da atendente em negrito
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";
import { sincronizarGrupos, receberMensagemDoGrupo, atualizarStatusGrupo, enviarMensagemNoGrupo } from "../src/grupos.js";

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

const JID = "120363000000000001@g.us";

test("GRUPOS: lista do número e mensagens são guardadas sem passar pela IA", async () => {
  await sincronizarGrupos({ setorId: setor.id, grupos: [{ jid: JID, nome: "Equipe Enfermagem", participantes: 5 }, { jid: "lixo@c.us", nome: "X" }] });
  await sincronizarGrupos({ setorId: setor.id, grupos: [{ jid: JID, nome: "Enfermagem Noite" }] }); // renomeado
  const dados = { setorId: setor.id, grupoJid: JID, idExterno: "web:false_g_1", autorNome: "Carla", autorTelefone: "5585911112222", texto: "Paciente sem curativo" };
  await receberMensagemDoGrupo(dados);
  await receberMensagemDoGrupo(dados); // repetida
  await receberMensagemDoGrupo({ ...dados, idExterno: "web:true_g_2", daClinica: true, autorNome: undefined, texto: "Vou ver" });

  const grupos = await prisma.grupo.findMany();
  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].nome, "Enfermagem Noite");
  assert.equal(grupos[0].participantes, 5);
  assert.equal(grupos[0].naoLidas, 1); // a da clínica não conta
  assert.ok(grupos[0].ultimaMensagemEm);
  assert.equal(await prisma.mensagemGrupo.count(), 2);
  // A IA não fez nada: nenhuma conversa, contato ou paciente
  assert.equal(await prisma.atendimento.count(), 0);
  assert.equal(await prisma.contato.count(), 0);
  assert.equal(await prisma.paciente.count(), 0);
});

test("GRUPOS: mensagem de um grupo ainda desconhecido cria o grupo; foto vai para a pasta de anexos", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000", "hex");
  await receberMensagemDoGrupo({ setorId: setor.id, grupoJid: JID, idExterno: "web:x", texto: "receita", anexo: { buffer: png, mime: "image/png", nome: "r.png" } });
  await receberMensagemDoGrupo({ setorId: setor.id, grupoJid: JID, idExterno: "web:y", texto: "", anexo: { buffer: Buffer.from("oi"), mime: "application/x-msdownload" } });
  const [foto, recusada] = await prisma.mensagemGrupo.findMany({ orderBy: { id: "asc" } });
  assert.equal(foto.tipo, "IMAGEM");
  assert.equal(foto.anexoMime, "image/png");
  assert.equal(recusada.anexoArquivo, null);
  assert.match(recusada.texto, /arquivo não guardado/);
  assert.equal((await prisma.grupo.findFirst()).nome, "Grupo sem nome");

  // O arquivo abre pela rota, só para quem vê o grupo
  const fernanda = await entrar(url, "fernanda");
  const roberto = await entrar(url, "roberto");
  const ok = await fetch(`${url}/api/grupos/anexos/${foto.id}`, { headers: { Cookie: fernanda } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/png");
  assert.equal((await pedido(url, `/api/grupos/anexos/${foto.id}`, { cookie: roberto })).status, 404);
});

test("GRUPOS: cada setor vê os grupos do seu número; admin vê todos; abrir zera as não lidas", async () => {
  await receberMensagemDoGrupo({ setorId: setor.id, grupoJid: JID, idExterno: "web:1", autorNome: "Carla", texto: "Oi" });
  await receberMensagemDoGrupo({ setorId: outroSetor.id, grupoJid: "2@g.us", idExterno: "web:2", texto: "Boleto" });
  const meu = await prisma.grupo.findFirst({ where: { setorId: setor.id } });
  const doOutro = await prisma.grupo.findFirst({ where: { setorId: outroSetor.id } });

  const fernanda = await entrar(url, "fernanda");
  const lista = await pedido(url, "/api/grupos", { cookie: fernanda });
  assert.equal(lista.status, 200);
  assert.equal(lista.dados.disponivel, false); // os testes rodam no modo Meta
  assert.deepEqual(lista.dados.grupos.map((g) => g.id), [meu.id]);
  assert.equal(lista.dados.grupos[0].ultima.texto, "Oi");
  assert.equal(lista.dados.grupos[0].naoLidas, 1);

  assert.equal((await pedido(url, `/api/grupos/${doOutro.id}/mensagens`, { cookie: fernanda })).status, 404);
  const aberto = await pedido(url, `/api/grupos/${meu.id}/mensagens`, { cookie: fernanda });
  assert.equal(aberto.status, 200);
  assert.deepEqual(aberto.dados.mensagens.map((m) => [m.autorNome, m.texto]), [["Carla", "Oi"]]);
  assert.equal((await prisma.grupo.findUnique({ where: { id: meu.id } })).naoLidas, 0);
  assert.ok(await prisma.registroAcesso.findFirst({ where: { acao: "abriu_grupo" } }));

  const juliana = await entrar(url, "juliana"); // admin
  assert.equal((await pedido(url, "/api/grupos", { cookie: juliana })).dados.grupos.length, 2);
  assert.equal((await pedido(url, "/api/grupos/abc/mensagens", { cookie: juliana })).status, 404);
  assert.equal((await pedido(url, "/api/grupos")).status, 401);
});

test("GRUPOS: mensagens vêm de 50 em 50 (as mais antigas com ?antes=)", async () => {
  for (let i = 1; i <= 55; i++) await receberMensagemDoGrupo({ setorId: setor.id, grupoJid: JID, idExterno: `web:${i}`, texto: `m${i}` });
  const grupo = await prisma.grupo.findFirst();
  const fernanda = await entrar(url, "fernanda");
  const pagina = await pedido(url, `/api/grupos/${grupo.id}/mensagens`, { cookie: fernanda });
  assert.equal(pagina.dados.mensagens.length, 50);
  assert.equal(pagina.dados.mensagens.at(-1).texto, "m55");
  assert.equal(pagina.dados.temMais, true);
  const antigas = await pedido(url, `/api/grupos/${grupo.id}/mensagens?antes=${pagina.dados.mensagens[0].id}`, { cookie: fernanda });
  assert.deepEqual(antigas.dados.mensagens.map((m) => m.texto), ["m1", "m2", "m3", "m4", "m5"]);
  assert.equal(antigas.dados.temMais, false);
});

test("GRUPOS: escrever no grupo só no modo WhatsApp Web, com o nome da atendente; tiques atualizam", async () => {
  await sincronizarGrupos({ setorId: setor.id, grupos: [{ jid: JID, nome: "Equipe" }] });
  const grupo = await prisma.grupo.findFirst();
  const fernanda = await entrar(url, "fernanda");
  // Modo Meta: recusa
  assert.equal((await pedido(url, `/api/grupos/${grupo.id}/mensagens`, { metodo: "POST", corpo: { texto: "Oi" }, cookie: fernanda })).status, 409);

  const antes = process.env.WHATSAPP_PROVEDOR;
  process.env.WHATSAPP_PROVEDOR = "web";
  try {
    assert.equal((await pedido(url, `/api/grupos/${grupo.id}/mensagens`, { metodo: "POST", corpo: { texto: "  " }, cookie: fernanda })).status, 400);
    // WhatsApp não conectado: grava como FALHOU, com o motivo (igual às conversas)
    const falhou = await pedido(url, `/api/grupos/${grupo.id}/mensagens`, { metodo: "POST", corpo: { texto: "Oi" }, cookie: fernanda });
    assert.equal(falhou.status, 201);
    assert.equal(falhou.dados.statusEntrega, "FALHOU");
    assert.equal(falhou.dados.autorNome, "Fernanda");
    assert.equal(falhou.dados.porPainel, true);
  } finally {
    process.env.WHATSAPP_PROVEDOR = antes;
  }

  // Conectado (envio de mentira): sai com o nome em negrito; o painel guarda só o texto
  const enviadas = [];
  const enviarTexto = async (...args) => { enviadas.push(args); return { idExterno: "web:true_g_ENV1", statusEntrega: "ENVIADA" }; };
  const atendente = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  const msg = await enviarMensagemNoGrupo(grupo, atendente, "Já estou vendo", { enviarTexto });
  assert.deepEqual(enviadas, [[setor.id, JID, "*Fernanda:*\nJá estou vendo"]]);
  assert.equal(msg.texto, "Já estou vendo");
  await atualizarStatusGrupo("web:true_g_ENV1", "read");
  await atualizarStatusGrupo("web:true_g_ENV1", "delivered"); // atrasado: não volta
  assert.equal((await prisma.mensagemGrupo.findUnique({ where: { id: msg.id } })).statusEntrega, "LIDA");
  assert.equal(await prisma.atendimento.count(), 0);
});
