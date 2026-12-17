// ============================================================
// anexos.test.js — fotos, áudios e documentos nas conversas.
// Confere: o contato manda (simulador) e a atendente vê; a atendente manda;
// o áudio gravado (WebM) vira Ogg; tipos e tamanhos recusados; e que um setor
// NÃO abre o arquivo de outro (LGPD).
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { rm } from "node:fs/promises";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";
import { PASTA_ANEXOS } from "../src/anexos.js";
import { apagarDadosDoContato } from "../src/lgpd.js";

let url, fechar, setor, outro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
  await rm(PASTA_ANEXOS, { recursive: true, force: true });
});
beforeEach(async () => {
  setor = await prepararBanco();
  outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000002" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outro.id },
  });
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]); // começo de um JPEG (de mentira)

// Manda um arquivo "cru", como o painel e o simulador fazem
async function enviarArquivo(caminho, cookie, buffer, mime, { nome = "", legenda = "" } = {}) {
  const resposta = await fetch(url + caminho, {
    method: "POST",
    headers: {
      Cookie: cookie,
      "Content-Type": mime,
      "X-Nome-Arquivo": encodeURIComponent(nome),
      "X-Legenda": encodeURIComponent(legenda),
    },
    body: buffer,
  });
  return { status: resposta.status, dados: await resposta.json() };
}

// O contato manda uma foto pelo simulador → conversa nova na fila (pede atendente na legenda)
async function contatoMandaFoto(cookie) {
  const r = await enviarArquivo(`/api/simulador/anexo?telefone=5511944440001&setorId=${setor.id}`, cookie, JPEG, "image/jpeg", {
    nome: "receita médica.jpg",
    legenda: "quero falar com atendente sobre esta receita",
  });
  assert.equal(r.status, 200);
  return prisma.atendimento.findFirst({ where: { contato: { telefone: "5511944440001" } } });
}

test("ANEXOS: foto do contato aparece na conversa e abre só para o setor dela", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await contatoMandaFoto(fernanda);
  assert.equal(a.status, "AGUARDANDO");

  const mensagens = (await pedido(url, `/api/atendimentos/${a.id}/mensagens`, { cookie: fernanda })).dados;
  const foto = mensagens.find((m) => m.tipo === "IMAGEM");
  assert.equal(foto.texto, "quero falar com atendente sobre esta receita"); // a legenda
  assert.equal(foto.anexo.nome, "receita médica.jpg");
  assert.equal(foto.anexo.mime, "image/jpeg");

  // Abrir: mesmo setor = os bytes certos, "inline" (mostra na tela)
  const abrir = await fetch(url + foto.anexo.url, { headers: { Cookie: fernanda } });
  assert.equal(abrir.status, 200);
  assert.equal(abrir.headers.get("content-type"), "image/jpeg");
  assert.match(abrir.headers.get("content-disposition"), /^inline; filename\*=UTF-8''receita%20m%C3%A9dica\.jpg/);
  assert.ok(Buffer.from(await abrir.arrayBuffer()).equals(JPEG));

  // Outro setor e sem login: não abre
  const roberto = await entrar(url, "roberto");
  assert.equal((await fetch(url + foto.anexo.url, { headers: { Cookie: roberto } })).status, 404);
  assert.equal((await fetch(url + foto.anexo.url)).status, 401);
});

test("ANEXOS: a atendente envia PDF; documento sempre BAIXA (nunca abre dentro do painel)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await contatoMandaFoto(fernanda);

  // Sem assumir: não pode
  const semAssumir = await enviarArquivo(`/api/atendimentos/${a.id}/anexos`, fernanda, Buffer.from("%PDF-1.4"), "application/pdf");
  assert.equal(semAssumir.status, 403);

  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const pdf = await enviarArquivo(`/api/atendimentos/${a.id}/anexos`, fernanda, Buffer.from("%PDF-1.4"), "application/pdf", {
    nome: "orientações.pdf",
    legenda: "segue o documento",
  });
  assert.equal(pdf.status, 201);
  const salva = await prisma.mensagem.findUnique({ where: { id: pdf.dados.id } });
  assert.equal(salva.tipo, "DOCUMENTO");
  assert.equal(salva.remetente, "ATENDENTE");
  assert.equal(salva.texto, "segue o documento");

  // PDF abre na tela; com ?baixar=1, baixa. Planilha: sempre baixa.
  const naTela = await fetch(`${url}/api/anexos/${salva.id}`, { headers: { Cookie: fernanda } });
  assert.match(naTela.headers.get("content-disposition"), /^inline/);
  const baixar = await fetch(`${url}/api/anexos/${salva.id}?baixar=1`, { headers: { Cookie: fernanda } });
  assert.match(baixar.headers.get("content-disposition"), /^attachment/);
  const xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const planilha = await enviarArquivo(`/api/atendimentos/${a.id}/anexos`, fernanda, Buffer.from("PK"), xlsx, { nome: "a.xlsx" });
  const abrePlanilha = await fetch(`${url}/api/anexos/${planilha.dados.id}`, { headers: { Cookie: fernanda } });
  assert.match(abrePlanilha.headers.get("content-disposition"), /^attachment/);
});

test("ANEXOS: tipo não aceito (400), arquivo grande demais (413) e vazio (400)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await contatoMandaFoto(fernanda);
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const caminho = `/api/atendimentos/${a.id}/anexos`;

  const exe = await enviarArquivo(caminho, fernanda, Buffer.from("MZ"), "application/x-msdownload", { nome: "virus.exe" });
  assert.equal(exe.status, 400);
  assert.match(exe.dados.erro, /não aceito/);
  const grande = await enviarArquivo(caminho, fernanda, Buffer.alloc(17 * 1024 * 1024), "image/jpeg");
  assert.equal(grande.status, 413);
  assert.match(grande.dados.erro, /16 MB/);
  assert.equal((await enviarArquivo(caminho, fernanda, Buffer.alloc(0), "image/jpeg")).status, 400);
  // Tipo mentiroso (teste no ar de 14/12): texto comum dizendo ser PDF ou foto
  const pdfFalso = await enviarArquivo(caminho, fernanda, Buffer.from("nao sou pdf"), "application/pdf", { nome: "receita.pdf" });
  assert.equal(pdfFalso.status, 400);
  assert.match(pdfFalso.dados.erro, /não é um PDF de verdade/);
  assert.equal((await enviarArquivo(caminho, fernanda, Buffer.from("<html>"), "image/png")).status, 400);
});

test("ANEXOS: conferência da assinatura do arquivo", async () => {
  const { conteudoBateComTipo } = await import("../src/anexos.js");
  assert.equal(conteudoBateComTipo(Buffer.from("%PDF-1.7 ..."), "application/pdf"), true);
  assert.equal(conteudoBateComTipo(Buffer.from("\n\n%PDF-1.4"), "application/pdf"), true); // bytes antes do %PDF
  assert.equal(conteudoBateComTipo(Buffer.from("oi"), "application/pdf"), false);
  assert.equal(conteudoBateComTipo(Buffer.from([0xff, 0xd8, 0xff, 0xdb]), "image/jpeg"), true);
  assert.equal(conteudoBateComTipo(Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/jpeg"), false);
  assert.equal(conteudoBateComTipo(Buffer.from("qualquer"), "audio/ogg"), true); // áudio não é conferido
});

test("ANEXOS: áudio gravado no navegador (WebM) é guardado como Ogg", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await contatoMandaFoto(fernanda);
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });

  // Um WebM mínimo com uma faixa Opus e um pedaço de som (mesmo formato do test/audio-ogg.test.js)
  const el = (id, corpo) => {
    const tam = Buffer.alloc(8);
    tam.writeBigUInt64BE(BigInt(corpo.length));
    tam[0] = 0x01;
    return Buffer.concat([Buffer.from(id, "hex"), tam, corpo]);
  };
  const opusHead = Buffer.concat([Buffer.from("OpusHead"), Buffer.from([1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0])]);
  const webm = el("18538067", Buffer.concat([
    el("1654ae6b", el("ae", Buffer.concat([el("d7", Buffer.from([1])), el("86", Buffer.from("A_OPUS")), el("63a2", opusHead)]))),
    el("1f43b675", el("a3", Buffer.from([0x81, 0, 0, 0x80, 0xfc, 1, 2, 3]))),
  ]));

  const r = await enviarArquivo(`/api/atendimentos/${a.id}/anexos`, fernanda, webm, "audio/webm;codecs=opus", { nome: "audio.webm" });
  assert.equal(r.status, 201);
  const salva = await prisma.mensagem.findUnique({ where: { id: r.dados.id } });
  assert.equal(salva.tipo, "AUDIO");
  assert.equal(salva.anexoMime, "audio/ogg");
  assert.equal(salva.anexoNome, "audio.ogg");
  const abrir = await fetch(`${url}/api/anexos/${salva.id}`, { headers: { Cookie: fernanda } });
  assert.equal(Buffer.from(await abrir.arrayBuffer()).toString("latin1", 0, 4), "OggS");

  // WebM estragado: erro claro (400), não 500
  const ruim = await enviarArquivo(`/api/atendimentos/${a.id}/anexos`, fernanda, Buffer.from("lixo"), "audio/webm");
  assert.equal(ruim.status, 400);
});

test("ANEXOS: a IA recebe só uma descrição da foto, e apagar o contato (LGPD) apaga o arquivo", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await contatoMandaFoto(fernanda);
  const foto = await prisma.mensagem.findFirst({ where: { atendimentoId: a.id, tipo: "IMAGEM" } });
  const { textoParaIA } = await import("../src/anexos.js");
  assert.equal(textoParaIA(foto), '[enviou uma foto com a legenda: "quero falar com atendente sobre esta receita"]');

  const { access } = await import("node:fs/promises");
  const { caminhoDoAnexo } = await import("../src/anexos.js");
  await access(caminhoDoAnexo(foto.anexoArquivo)); // existe
  await apagarDadosDoContato(a.contatoId);
  await assert.rejects(access(caminhoDoAnexo(foto.anexoArquivo))); // sumiu da pasta
});

test("PERFIL: nome do WhatsApp atualiza a cada mensagem; foto salva 1x por dia e todos os setores veem", async () => {
  const { receberMensagemDoContato, aguardarFilas } = await import("../src/conversa.js");
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  let buscas = 0;
  const buscarFoto = async () => {
    buscas++;
    return { buffer: PNG, mime: "image/png" };
  };
  const base = { telefone: "5511922220001", setorId: setor.id, canal: "SIMULADOR", buscarFoto };
  await receberMensagemDoContato({ ...base, texto: "oi", nomePerfil: "Mari 🌸" });
  await receberMensagemDoContato({ ...base, texto: "tudo bem?", nomePerfil: "Mariana S." });
  await aguardarFilas();
  await new Promise((r) => setTimeout(r, 100)); // a foto é salva "em paralelo"

  const contato = await prisma.contato.findUnique({ where: { telefone: "5511922220001" } });
  assert.equal(contato.nomePerfil, "Mariana S."); // mudou o perfil: atualizou
  assert.equal(contato.nome, null); // o nome INFORMADO continua vazio até a pessoa dizer
  assert.ok(contato.fotoArquivo);
  assert.equal(buscas, 1); // a 2ª mensagem não buscou a foto de novo (menos de 1 dia)

  const fernanda = await entrar(url, "fernanda");
  // Com a IA "de mentira" dos testes, a 2ª mensagem já passa a conversa para a fila
  const lista = (await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: fernanda })).dados;
  const item = lista.find((a) => a.nomePerfil === "Mariana S.");
  assert.equal(item.nome, "Mariana S."); // sem nome informado, mostra o do perfil
  assert.match(item.foto, /^\/api\/contatos\/\d+\/foto\?v=\d+$/);

  const foto = await fetch(url + item.foto, { headers: { Cookie: fernanda } });
  assert.equal(foto.status, 200);
  assert.ok(Buffer.from(await foto.arrayBuffer()).equals(PNG));
  const roberto = await entrar(url, "roberto");
  // Outro setor também vê a foto do perfil (desde a página Contatos, todos veem todos os contatos)
  assert.equal((await fetch(url + item.foto, { headers: { Cookie: roberto } })).status, 200);

  // A busca acha pelo nome do perfil
  const achou = (await pedido(url, "/api/atendimentos/busca?texto=mariana", { cookie: fernanda })).dados.itens;
  assert.equal(achou.length, 1);
});
