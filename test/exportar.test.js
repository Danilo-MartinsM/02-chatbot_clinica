// ============================================================
// exportar.test.js — as planilhas (Excel e CSV) da tela de Métricas.
//
// O que precisa ser verdade:
//   - o Excel brasileiro abre direito: começa com o BOM, separador ";", decimais com vírgula
//   - texto que começa com "=" não vira fórmula; ";" e aspas não quebram as colunas
//   - Excel: 5 abas, os números do período, UMA linha por dia e 3 gráficos ligados às células
//   - lista de conversas: só do setor, SEM telefone, nome do contato ou mensagens (LGPD)
//   - só quem vê o setor baixa (outro setor = só admin); cada download entra no registro
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, entrar, prisma, SENHA } from "./ajuda.js";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { celula, montarCsv, paraNomeDeArquivo } from "../src/csv.js";

let url, fechar, setor, outro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(async () => {
  setor = await prepararBanco(); // juliana (admin) e fernanda
  outro = await prisma.setor.create({ data: { nome: "Financeiro", telefoneWhatsapp: "15550000003" } });
  await prisma.atendente.create({
    data: { nome: "Roberto", usuario: "roberto", senhaHash: await bcrypt.hash(SENHA, 4), setorId: outro.id },
  });
});

// Baixa o arquivo "cru" (bytes): o text() do fetch esconderia o BOM
async function baixar(caminho, cookie) {
  const resposta = await fetch(url + caminho, { headers: { Cookie: cookie } });
  const bytes = Buffer.from(await resposta.arrayBuffer());
  return {
    status: resposta.status,
    tipo: resposta.headers.get("content-type"),
    disposicao: resposta.headers.get("content-disposition"),
    bytes,
    linhas: bytes.toString("utf8").replace(/^﻿/, "").split("\r\n").filter((l) => l !== ""),
  };
}

const minutosAtras = (min) => new Date(Date.now() - min * 60 * 1000);

test("CSV: células com ; aspas, fórmula e decimais; BOM no começo; nome do arquivo", () => {
  assert.equal(celula(4.5), "4,5");
  assert.equal(celula(null), "");
  assert.equal(celula("Retorno; urgente"), '"Retorno; urgente"');
  assert.equal(celula('Diz "oi"'), '"Diz ""oi"""');
  assert.equal(celula("=HIPERLINK(1)"), "'=HIPERLINK(1)");
  assert.equal(celula("-1+1"), "'-1+1");
  assert.equal(montarCsv([["a", 1], ["b", 2.5]]), "﻿a;1\r\nb;2,5\r\n");
  assert.equal(paraNomeDeArquivo("Central de Atendimento"), "central-de-atendimento");
});

test("EXCEL: 5 abas, números do período, uma linha por dia, 3 gráficos ligados às células e registro", async () => {
  const contato = await prisma.contato.create({ data: { telefone: "5500960000001" } });
  const fernanda = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  await prisma.atendimento.create({
    data: {
      setorId: setor.id, setorEntradaId: setor.id, contatoId: contato.id, canal: "SIMULADOR",
      status: "FECHADO", triagem: "CONCLUIDA", atendenteId: fernanda.id, urgente: true,
      criadoEm: minutosAtras(30), aguardandoDesde: minutosAtras(20), assumidoEm: minutosAtras(17),
      fechadoEm: minutosAtras(2), avaliacao: 4, avaliacaoPedidaEm: minutosAtras(2), avaliadoEm: minutosAtras(1),
    },
  });

  const cookie = await entrar(url, "fernanda");
  const r = await baixar("/api/metricas/excel.xlsx?dias=7", cookie);
  assert.equal(r.status, 200);
  assert.equal(r.tipo, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.match(r.disposicao, /attachment; filename="metricas-setor-de-teste-7dias-\d{4}-\d{2}-\d{2}\.xlsx"/);

  // As abas e os números (lidos com o próprio exceljs, como o Excel leria)
  const livro = new ExcelJS.Workbook();
  await livro.xlsx.load(r.bytes);
  assert.deepEqual(livro.worksheets.map((a) => a.name), ["Resumo", "Por dia", "Triagem", "Avaliações", "Conversas"]);
  const resumo = livro.getWorksheet("Resumo");
  assert.equal(resumo.getCell("A6").value, "Conversas");
  assert.equal(resumo.getCell("B6").value, 1);
  // Espera média de 3 min, guardada como TEMPO do Excel. Ao ler de volta, o exceljs entende o
  // formato de tempo como data: 30/12/1899 00:03 (o "zero" do Excel + 3 minutos)
  const espera = resumo.getCell("B9").value;
  assert.equal((espera - Date.UTC(1899, 11, 30)) / 60000, 3);
  assert.equal(resumo.getCell("B12").value, 4); // nota média
  const porDia = livro.getWorksheet("Por dia");
  const dias = [];
  porDia.eachRow((linha, n) => n > 4 && dias.push(linha.values.slice(1)));
  assert.equal(dias.length, 7); // uma linha por dia
  assert.match(dias[0][0], /^(dom|seg|ter|qua|qui|sex|sáb) \d{2}\/\d{2}$/);
  assert.equal(livro.getWorksheet("Conversas").getCell("D5").value, "A definir"); // perfil ainda não descoberto

  // Os gráficos: 3 arquivos de gráfico, cada um apontando para as células da sua aba
  const zip = await JSZip.loadAsync(r.bytes);
  const graficos = Object.keys(zip.files).filter((n) => /^xl\/charts\/chart\d\.xml$/.test(n)).sort();
  assert.deepEqual(graficos, ["xl/charts/chart1.xml", "xl/charts/chart2.xml", "xl/charts/chart3.xml"]);
  const grafico1 = await zip.file("xl/charts/chart1.xml").async("string");
  assert.ok(grafico1.includes("<c:f>'Por dia'!$B$5:$B$11</c:f>")); // conversas
  assert.ok(grafico1.includes("<c:f>'Por dia'!$E$5:$E$11</c:f>")); // espera média (a linha)
  assert.ok(grafico1.includes("<c:lineChart>"));
  assert.ok((await zip.file("xl/charts/chart3.xml").async("string")).includes("'Avaliações'!$B$5:$B$9"));
  const aba2 = await zip.file("xl/worksheets/sheet2.xml").async("string");
  assert.ok(aba2.indexOf("<drawing ") < aba2.indexOf("<tableParts")); // a ordem que o Excel exige
  const tipos = await zip.file("[Content_Types].xml").async("string");
  assert.equal((tipos.match(/drawingml\.chart\+xml/g) ?? []).length, 3);

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "exportou_metricas" } });
  assert.equal(registro.atendenteId, fernanda.id);
  assert.match(registro.detalhe, /Excel: Setor de Teste, últimos 7 dias \(1 conversas\)/);

  // Outro setor: atendente comum não pode
  assert.equal((await baixar(`/api/metricas/excel.xlsx?dias=7&setorId=${outro.id}`, cookie)).status, 403);
});

test("LISTA DE CONVERSAS: só do setor, sem dados pessoais, com etiquetas e nota; regra de setor", async () => {
  const fernanda = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  const contato = await prisma.contato.create({
    data: { telefone: "5500960000002", nome: "Maria Sigilosa", nomePerfil: "Mari Perfil", tipo: "FAMILIAR" },
  });
  const a = await prisma.atendimento.create({
    data: {
      setorId: setor.id, setorEntradaId: setor.id, contatoId: contato.id, canal: "SIMULADOR",
      status: "FECHADO", triagem: "PEDIU_HUMANO", atendenteId: fernanda.id,
      criadoEm: minutosAtras(30), aguardandoDesde: minutosAtras(20), assumidoEm: minutosAtras(14),
      fechadoEm: minutosAtras(4), avaliacao: 5,
    },
  });
  await prisma.mensagem.create({ data: { atendimentoId: a.id, remetente: "CONTATO", texto: "segredo médico" } });
  const etiqueta = await prisma.etiqueta.create({ data: { nome: "=Retorno; urgente", cor: "verde", setorId: setor.id } });
  await prisma.atendimentoEtiqueta.create({ data: { atendimentoId: a.id, etiquetaId: etiqueta.id } });
  // De outro setor: não entra
  await prisma.atendimento.create({
    data: { setorId: outro.id, setorEntradaId: outro.id, contatoId: contato.id, canal: "SIMULADOR" },
  });

  const cookie = await entrar(url, "fernanda");
  const r = await baixar("/api/metricas/conversas.csv?dias=7", cookie);
  assert.equal(r.status, 200);
  assert.match(r.disposicao, /filename="conversas-setor-de-teste-7dias-/);
  assert.equal(r.linhas.length, 2); // cabeçalho + 1 conversa
  assert.equal(
    r.linhas[0],
    "Conversa;Início;Setor;Perfil;Urgente;Atendente;Espera (min);Duração (min);Triagem;Situação;Etiquetas;Avaliação"
  );
  const colunas = r.linhas[1].split(";");
  assert.equal(colunas[0], String(a.id));
  assert.match(colunas[1], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  assert.deepEqual(colunas.slice(2, 10), [
    "Setor de Teste", "Familiar", "Não", "Fernanda", "6", "10", "Pediu atendente", "Encerrada",
  ]);
  // A etiqueta tem ";" e começa com "=": vai entre aspas e com ' na frente
  assert.match(r.linhas[1], /;"'=Retorno; urgente";5$/);

  // LGPD: nada de telefone, nome do contato ou mensagens
  const texto = r.bytes.toString("utf8");
  for (const proibido of ["5500960000002", "Maria Sigilosa", "Mari Perfil", "segredo médico"]) {
    assert.ok(!texto.includes(proibido), `não pode aparecer: ${proibido}`);
  }

  // E no Excel: procura em TODOS os arquivos de dentro do .xlsx (abas, textos, gráficos)
  const excel = await baixar("/api/metricas/excel.xlsx?dias=7", cookie);
  const zip = await JSZip.loadAsync(excel.bytes);
  const tudo = (await Promise.all(Object.values(zip.files).map((f) => f.async("string")))).join("\n");
  assert.ok(tudo.includes("Retorno; urgente")); // a etiqueta está lá (prova de que a busca funciona)
  for (const proibido of ["5500960000002", "Maria Sigilosa", "Mari Perfil", "segredo médico"]) {
    assert.ok(!tudo.includes(proibido), `não pode aparecer no Excel: ${proibido}`);
  }

  // Outro setor: atendente comum não pode; admin pode
  assert.equal((await baixar(`/api/metricas/conversas.csv?dias=7&setorId=${outro.id}`, cookie)).status, 403);
  const roberto = await entrar(url, "roberto");
  const doRoberto = await baixar("/api/metricas/conversas.csv?dias=7", roberto);
  assert.equal(doRoberto.linhas.length, 2); // a conversa do Financeiro, não a do Setor de Teste
  assert.ok(doRoberto.linhas[1].includes("Financeiro"));
  const juliana = await entrar(url, "juliana");
  assert.equal((await baixar(`/api/metricas/conversas.csv?dias=7&setorId=${outro.id}`, juliana)).status, 200);
  assert.equal((await baixar("/api/metricas/conversas.csv?dias=5", juliana)).status, 400);

  assert.equal(await prisma.registroAcesso.count({ where: { acao: "exportou_metricas" } }), 4);
});
