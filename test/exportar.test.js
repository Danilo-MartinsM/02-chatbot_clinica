// ============================================================
// exportar.test.js — as planilhas (CSV) da tela de Métricas.
//
// O que precisa ser verdade:
//   - o Excel brasileiro abre direito: começa com o BOM, separador ";", decimais com vírgula
//   - texto que começa com "=" não vira fórmula; ";" e aspas não quebram as colunas
//   - planilha: os números do período e UMA linha por dia
//   - lista de conversas: só do setor, SEM telefone, nome do contato ou mensagens (LGPD)
//   - só quem vê o setor baixa (outro setor = só admin); cada download entra no registro
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, entrar, prisma, SENHA } from "./ajuda.js";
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

test("PLANILHA: números do período + uma linha por dia, BOM, ';' e registro de acesso", async () => {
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
  const r = await baixar("/api/metricas/planilha.csv?dias=7", cookie);
  assert.equal(r.status, 200);
  assert.match(r.tipo, /^text\/csv; charset=utf-8/);
  assert.match(r.disposicao, /attachment; filename="metricas-setor-de-teste-7dias-\d{4}-\d{2}-\d{2}\.csv"/);
  assert.deepEqual([...r.bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // o BOM em UTF-8
  assert.ok(r.linhas.includes("Setor;Setor de Teste"));
  assert.ok(r.linhas.includes("Conversas;1"));
  assert.ok(r.linhas.includes("Espera média (min);3"));
  assert.ok(r.linhas.includes("Duração média (min);15"));
  assert.ok(r.linhas.includes("Nota média (1 a 5);4"));
  assert.ok(r.linhas.includes("Fernanda;4;1")); // por atendente

  // Uma linha por dia: 7 linhas com data depois do cabeçalho "Dia;..."
  const cabecalho = r.linhas.findIndex((l) => l.startsWith("Dia;"));
  const dias = r.linhas.slice(cabecalho + 1).filter((l) => /^\d{2}\/\d{2}\/\d{4};/.test(l));
  assert.equal(dias.length, 7);
  // Hoje (a última linha): 1 conversa, 1 urgente, 1 encerrada, 3 min de espera, 15 de duração, 1 nota 4
  // (a conversa foi criada há 30 min: se o teste rodar logo depois da meia-noite, cairia em ontem)
  if (new Date(Date.now() - 31 * 60 * 1000).getDate() === new Date().getDate()) {
    assert.match(dias.at(-1), /;1;1;1;3;15;1;4$/);
  }

  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "exportou_metricas" } });
  assert.equal(registro.atendenteId, fernanda.id);
  assert.match(registro.detalhe, /Planilha: Setor de Teste, últimos 7 dias/);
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

  // Outro setor: atendente comum não pode; admin pode
  assert.equal((await baixar(`/api/metricas/conversas.csv?dias=7&setorId=${outro.id}`, cookie)).status, 403);
  const roberto = await entrar(url, "roberto");
  const doRoberto = await baixar("/api/metricas/conversas.csv?dias=7", roberto);
  assert.equal(doRoberto.linhas.length, 2); // a conversa do Financeiro, não a do Setor de Teste
  assert.ok(doRoberto.linhas[1].includes("Financeiro"));
  const juliana = await entrar(url, "juliana");
  assert.equal((await baixar(`/api/metricas/conversas.csv?dias=7&setorId=${outro.id}`, juliana)).status, 200);
  assert.equal((await baixar("/api/metricas/conversas.csv?dias=5", juliana)).status, 400);

  assert.equal(await prisma.registroAcesso.count({ where: { acao: "exportou_metricas" } }), 3);
});
