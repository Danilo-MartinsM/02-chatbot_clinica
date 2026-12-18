// ============================================================
// rotas/metricas.js — os NÚMEROS do atendimento (sem dados de pacientes).
//
//   GET /api/metricas?dias=7            → métricas do MEU setor
//   GET /api/metricas?dias=7&setorId=3  → (só admin) métricas de outro setor
//   GET /api/metricas/excel.xlsx?dias=7      → Excel com 5 abas e gráficos (resumo, por dia,
//                                              triagem, avaliações e a lista de conversas)
//   GET /api/metricas/conversas.csv?dias=7   → só a lista de conversas, em CSV
//   Nos dois: SEM telefone, nome do contato ou mensagens (LGPD), e entram no registro.
//
//   dias: 1 (hoje), 7 ou 30. "Hoje" começa à meia-noite no fuso da clínica.
//
// As contas são feitas DENTRO do banco (count, avg, max): ele devolve só os
// totais, e não todas as conversas. Por isso usamos SQL direto ($queryRaw):
// é a ferramenta certa para "agrupar e contar". O Prisma troca cada ${...}
// por um parâmetro seguro (nada do que o navegador manda vira código SQL).
//
// Atenção às HORAS: o banco guarda tudo em UTC (horário de Londres, sem verão).
// Para saber "que dia foi" no Brasil, convertemos para o fuso da clínica.
//
// Avaliações: média, quantas, quantas de cada nota (1 a 5) e média por atendente.
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { montarCsv, paraNomeDeArquivo } from "../csv.js";
import { montarExcelDeMetricas } from "../excel-metricas.js";
import { dadosDaClinica } from "../clinica.js";

export const rotasMetricas = Router();

const FUSO = process.env.FUSO_HORARIO || "America/Sao_Paulo";
const PERIODOS = [1, 7, 30];

// SQL que calcula o INÍCIO do período, em UTC (para comparar com as colunas):
//   meia-noite de hoje no fuso, menos (dias - 1) dias
function inicioDoPeriodo(dias) {
  return prisma.$queryRaw`
    SELECT ((date_trunc('day', now() AT TIME ZONE ${FUSO})
             - make_interval(days => ${dias - 1}::int))
            AT TIME ZONE ${FUSO}) AT TIME ZONE 'UTC' AS inicio`;
}

// Confere o período e o setor do pedido. Devolve { dias, setor } ou null (e já respondeu o erro).
// Regra de quem vê o quê: o MEU setor; admin pode escolher outro.
async function periodoESetor(req, res) {
  const dias = Number(req.query.dias ?? 7);
  if (!PERIODOS.includes(dias)) {
    res.status(400).json({ erro: "Período: 1, 7 ou 30 dias." });
    return null;
  }
  let setorId = req.atendente.setorId;
  if (req.query.setorId !== undefined) {
    setorId = Number(req.query.setorId);
    // Admin vê qualquer setor; os outros, só os setores em que atendem
    if (!req.atendente.admin && !req.atendente.setores.includes(setorId)) {
      res.status(403).json({ erro: "Só administradores veem outros setores." });
      return null;
    }
  }
  const setor = Number.isInteger(setorId) ? await prisma.setor.findUnique({ where: { id: setorId } }) : null;
  if (!setor) {
    res.status(400).json({ erro: "Setor não encontrado." });
    return null;
  }
  return { dias, setor };
}

// GET /api/metricas?dias=7&setorId=2 — os números da página Métricas
rotasMetricas.get("/", async (req, res) => {
  const pedido = await periodoESetor(req, res);
  if (!pedido) return;
  res.json(await calcularMetricas(pedido.setor, pedido.dias));
});

// Todas as contas da tela de Métricas (também usadas pela planilha)
async function calcularMetricas(setor, dias) {
  const setorId = setor.id;
  const [{ inicio }] = await inicioDoPeriodo(dias);

  // ---------- 1. Agora: quantas em cada aba + quem espera há mais tempo ----------
  const grupos = await prisma.atendimento.groupBy({
    by: ["status"],
    where: { setorId, status: { in: ["IA_ATENDENDO", "AGUARDANDO", "EM_ATENDIMENTO"] } },
    _count: true,
  });
  const agora = { IA_ATENDENDO: 0, AGUARDANDO: 0, EM_ATENDIMENTO: 0 };
  for (const g of grupos) agora[g.status] = g._count;
  const maisAntiga = await prisma.atendimento.findFirst({
    where: { setorId, status: "AGUARDANDO", aguardandoDesde: { not: null } },
    orderBy: { aguardandoDesde: "asc" },
    select: { aguardandoDesde: true },
  });

  // ---------- 2. Conversas por dia (dias sem conversa aparecem com 0) ----------
  // generate_series = "uma linha para cada dia do período"; o LEFT JOIN conta as
  // conversas de cada dia (e deixa 0 quando não tem nenhuma).
  const porDia = await prisma.$queryRaw`
    SELECT to_char(d, 'YYYY-MM-DD') AS dia, count(a.id)::int AS total
    FROM generate_series(
           date_trunc('day', now() AT TIME ZONE ${FUSO}) - make_interval(days => ${dias - 1}::int),
           date_trunc('day', now() AT TIME ZONE ${FUSO}),
           interval '1 day') AS d
    LEFT JOIN "Atendimento" a
      ON a."setorId" = ${setorId}
     AND a."criadoEm" >= ${inicio}
     AND date_trunc('day', (a."criadoEm" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO}) = d
    GROUP BY d
    ORDER BY d`;

  // ---------- 3. Tempos e triagem, numa consulta só ----------
  // FILTER (WHERE ...) = "conte/tire a média só das linhas que cumprem isto".
  //   espera  = de entrar na fila até uma atendente assumir (assumidas no período)
  //   duração = de assumir até encerrar (encerradas no período)
  //   triagem = como terminou a triagem das conversas que COMEÇARAM no período
  const [t] = await prisma.$queryRaw`
    SELECT
      count(*) FILTER (WHERE "criadoEm" >= ${inicio})::int AS total,
      count(*) FILTER (WHERE "fechadoEm" >= ${inicio})::int AS encerradas,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND urgente)::int AS urgentes,

      count(*) FILTER (WHERE "assumidoEm" >= ${inicio} AND "assumidoEm" >= "aguardandoDesde")::int AS espera_qtd,
      avg(EXTRACT(EPOCH FROM "assumidoEm" - "aguardandoDesde"))
        FILTER (WHERE "assumidoEm" >= ${inicio} AND "assumidoEm" >= "aguardandoDesde")::float8 AS espera_media_s,
      max(EXTRACT(EPOCH FROM "assumidoEm" - "aguardandoDesde"))
        FILTER (WHERE "assumidoEm" >= ${inicio} AND "assumidoEm" >= "aguardandoDesde")::float8 AS espera_max_s,

      count(*) FILTER (WHERE "fechadoEm" >= ${inicio} AND "assumidoEm" IS NOT NULL)::int AS duracao_qtd,
      avg(EXTRACT(EPOCH FROM "fechadoEm" - "assumidoEm"))
        FILTER (WHERE "fechadoEm" >= ${inicio} AND "assumidoEm" IS NOT NULL)::float8 AS duracao_media_s,

      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'CONCLUIDA')::int AS concluida,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'PEDIU_HUMANO')::int AS pediu_humano,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'URGENTE')::int AS urgente,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'ERRO_IA')::int AS erro_ia,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'INTERROMPIDA')::int AS interrompida,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'SEM_AVANCO')::int AS sem_avanco,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'RETORNO')::int AS retorno,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem = 'INICIADA_PELA_EQUIPE')::int AS iniciada_pela_equipe,
      count(*) FILTER (WHERE "criadoEm" >= ${inicio} AND triagem IS NULL)::int AS sem_resultado
    FROM "Atendimento"
    WHERE "setorId" = ${setorId}
      AND ("criadoEm" >= ${inicio} OR "assumidoEm" >= ${inicio} OR "fechadoEm" >= ${inicio})`;

  // ---------- 4. Avaliações (notas de 1 a 5) respondidas no período ----------
  // Conta pela data da RESPOSTA (avaliadoEm). "Por atendente" = quem encerrou a conversa.
  const notas = await prisma.$queryRaw`
    SELECT avaliacao AS nota, count(*)::int AS quantas
    FROM "Atendimento"
    WHERE "setorId" = ${setorId} AND "avaliadoEm" >= ${inicio}
    GROUP BY avaliacao`;
  const porAtendente = await prisma.$queryRaw`
    SELECT at.nome, count(*)::int AS quantas, avg(a.avaliacao)::float8 AS media
    FROM "Atendimento" a
    JOIN "Atendente" at ON at.id = a."atendenteId"
    WHERE a."setorId" = ${setorId} AND a."avaliadoEm" >= ${inicio}
    GROUP BY at.id, at.nome
    ORDER BY media DESC, quantas DESC, at.nome`;
  const distribuicao = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const n of notas) distribuicao[n.nota] = n.quantas;
  const quantasNotas = notas.reduce((soma, n) => soma + n.quantas, 0);
  const somaNotas = notas.reduce((soma, n) => soma + n.nota * n.quantas, 0);
  const umaCasa = (valor) => (valor == null ? null : Math.round(valor * 10) / 10); // 4.25 → 4.3

  // Segundos → minutos com uma casa decimal (null continua null: "sem dados")
  const minutos = (segundos) => (segundos == null ? null : Math.round((segundos / 60) * 10) / 10);

  return {
    setor: { id: setor.id, nome: setor.nome },
    periodo: { dias, inicio },
    agora: {
      ...agora,
      esperandoHaMaisTempoMin: maisAntiga
        ? minutos((Date.now() - maisAntiga.aguardandoDesde.getTime()) / 1000)
        : null,
    },
    volume: { total: t.total, encerradas: t.encerradas, urgentes: t.urgentes, porDia },
    espera: { quantas: t.espera_qtd, mediaMin: minutos(t.espera_media_s), maiorMin: minutos(t.espera_max_s) },
    duracao: { quantas: t.duracao_qtd, mediaMin: minutos(t.duracao_media_s) },
    avaliacao: {
      ligada: setor.pedirAvaliacao,
      quantas: quantasNotas,
      media: quantasNotas ? umaCasa(somaNotas / quantasNotas) : null,
      distribuicao, // { 1: 0, 2: 1, ... 5: 7 }
      porAtendente: porAtendente.map((p) => ({ nome: p.nome, quantas: p.quantas, media: umaCasa(p.media) })),
    },
    triagem: {
      CONCLUIDA: t.concluida,
      PEDIU_HUMANO: t.pediu_humano,
      URGENTE: t.urgente,
      ERRO_IA: t.erro_ia,
      INTERROMPIDA: t.interrompida,
      SEM_AVANCO: t.sem_avanco,
      RETORNO: t.retorno, // voltou logo depois do encerramento: foi para a fila sem a IA
      INICIADA_PELA_EQUIPE: t.iniciada_pela_equipe, // "Nova conversa": a atendente começou, sem a IA
      COM_A_IA: t.sem_resultado, // ainda em triagem (ou de antes de guardarmos o resultado)
    },
  };
}


// ============================================================
// Planilhas — botões "Baixar Excel" e "CSV" na tela de Métricas
// ============================================================
// Só números e nomes da EQUIPE: nada de telefone, nome do contato ou mensagens (LGPD).

export const NOMES_PERIODO = { 1: "Hoje", 7: "Últimos 7 dias", 30: "Últimos 30 dias" };
export const NOMES_TRIAGEM = {
  CONCLUIDA: "Concluída pela IA",
  PEDIU_HUMANO: "Pediu atendente",
  URGENTE: "Urgência",
  INTERROMPIDA: "Atendente assumiu antes",
  SEM_AVANCO: "IA não avançou",
  RETORNO: "Retorno (sem IA)",
  INICIADA_PELA_EQUIPE: "Iniciada pela equipe",
  ERRO_IA: "Erro da IA",
  COM_A_IA: "Ainda com a IA",
};
const NOMES_SITUACAO = {
  IA_ATENDENDO: "Com a IA",
  AGUARDANDO: "Na fila",
  EM_ATENDIMENTO: "Em atendimento",
  FECHADO: "Encerrada",
};
const NOMES_PERFIL = { FAMILIAR: "Familiar", MEDICO: "Profissional de saúde", PACIENTE: "Paciente" };

// segundos → minutos com 1 casa (null fica null: célula vazia)
const emMinutos = (segundos) => (segundos == null ? null : Math.round((segundos / 60) * 10) / 10);
// Arredonda para uma casa decimal (null continua null)
const umaCasa = (valor) => (valor == null ? null : Math.round(valor * 10) / 10);

// "12/12/2026 18:23" no fuso da clínica
const formatoDataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
// Data e hora no formato brasileiro, sem a vírgula (vazio quando não tem data)
const dataHora = (data) => (data ? formatoDataHora.format(data).replace(",", "") : "");
const hojeNoFuso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date()); // "2026-12-12"

// Uma linha por dia do período. Cada número conta pelo SEU momento (como na tela):
// conversas = criadas no dia, encerradas = encerradas no dia, espera = assumidas no dia,
// avaliações = respondidas no dia. "LATERAL" = uma subconsulta para cada dia da lista.
function metricasPorDia(setor, dias) {
  return prisma.$queryRaw`
    SELECT to_char(d, 'YYYY-MM-DD') AS dia, c.conversas, c.urgentes, f.encerradas, f.duracao_s,
           e.assumidas, e.espera_s, n.avaliacoes, n.nota
    FROM generate_series(
           date_trunc('day', now() AT TIME ZONE ${FUSO}) - make_interval(days => ${dias - 1}::int),
           date_trunc('day', now() AT TIME ZONE ${FUSO}),
           interval '1 day') AS d
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS conversas, count(*) FILTER (WHERE urgente)::int AS urgentes
      FROM "Atendimento" a
      WHERE a."setorId" = ${setor.id}
        AND date_trunc('day', (a."criadoEm" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO}) = d) c
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS encerradas,
             avg(EXTRACT(EPOCH FROM a."fechadoEm" - a."assumidoEm"))
               FILTER (WHERE a."assumidoEm" IS NOT NULL)::float8 AS duracao_s
      FROM "Atendimento" a
      WHERE a."setorId" = ${setor.id}
        AND date_trunc('day', (a."fechadoEm" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO}) = d) f
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS assumidas,
             avg(EXTRACT(EPOCH FROM a."assumidoEm" - a."aguardandoDesde"))::float8 AS espera_s
      FROM "Atendimento" a
      WHERE a."setorId" = ${setor.id} AND a."assumidoEm" >= a."aguardandoDesde"
        AND date_trunc('day', (a."assumidoEm" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO}) = d) e
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS avaliacoes, avg(a.avaliacao)::float8 AS nota
      FROM "Atendimento" a
      WHERE a."setorId" = ${setor.id}
        AND date_trunc('day', (a."avaliadoEm" AT TIME ZONE 'UTC') AT TIME ZONE ${FUSO}) = d) n
    ORDER BY d`;
}

// As conversas que COMEÇARAM no período, já com os campos da planilha.
// "select" escolhe CAMPO POR CAMPO o que sai do banco: telefone, nome e mensagens
// nem chegam a ser lidos (assim não tem como "vazar" na planilha por engano).
async function conversasDoPeriodo(setor, dias) {
  const [{ inicio }] = await inicioDoPeriodo(dias);
  const conversas = await prisma.atendimento.findMany({
    where: { setorId: setor.id, criadoEm: { gte: inicio } },
    orderBy: { criadoEm: "asc" },
    select: {
      id: true, criadoEm: true, status: true, triagem: true, urgente: true,
      aguardandoDesde: true, assumidoEm: true, fechadoEm: true, avaliacao: true,
      contato: { select: { tipo: true } },
      atendente: { select: { nome: true } },
      etiquetas: { select: { etiqueta: { select: { nome: true, setorId: true } } } },
    },
  });
  // Segundos entre duas datas (null se faltar uma delas ou se estiverem fora de ordem)
  const segundos = (de, ate) => (de && ate && ate >= de ? (ate - de) / 1000 : null);
  return conversas.map((a) => ({
    id: a.id,
    inicio: a.criadoEm,
    setor: setor.nome,
    perfil: NOMES_PERFIL[a.contato.tipo] ?? "A definir",
    urgente: a.urgente,
    atendente: a.atendente?.nome ?? "",
    esperaMin: emMinutos(segundos(a.aguardandoDesde, a.assumidoEm)),
    duracaoMin: a.status === "FECHADO" ? emMinutos(segundos(a.assumidoEm, a.fechadoEm)) : null,
    triagem: NOMES_TRIAGEM[a.triagem ?? "COM_A_IA"],
    situacao: NOMES_SITUACAO[a.status],
    // Só as etiquetas do setor (as de outro setor, de antes de transferir, ficam de fora)
    etiquetas: a.etiquetas.filter((e) => e.etiqueta.setorId === setor.id).map((e) => e.etiqueta.nome).join(", "),
    avaliacao: a.avaliacao,
  }));
}

// Nome do arquivo: diz o que é, de qual setor, período e dia
const nomeDoArquivo = (tipo, setor, dias, extensao) =>
  `${tipo}-${paraNomeDeArquivo(setor.nome)}-${dias}dias-${hojeNoFuso()}.${extensao}`;

// ---------- Excel: resumo, por dia, triagem, avaliações e a lista, com gráficos ----------
rotasMetricas.get("/excel.xlsx", async (req, res) => {
  const pedido = await periodoESetor(req, res);
  if (!pedido) return;
  const { dias, setor } = pedido;
  const [metricas, porDia, conversas] = await Promise.all([
    calcularMetricas(setor, dias),
    metricasPorDia(setor, dias),
    conversasDoPeriodo(setor, dias),
  ]);
  const arquivo = await montarExcelDeMetricas({
    clinica: dadosDaClinica().nome,
    setor: setor.nome,
    periodo: NOMES_PERIODO[dias],
    geradaEm: dataHora(new Date()),
    metricas,
    porDia: porDia.map((d) => ({
      dia: d.dia, conversas: d.conversas, urgentes: d.urgentes, encerradas: d.encerradas,
      esperaMin: emMinutos(d.espera_s), duracaoMin: emMinutos(d.duracao_s),
      avaliacoes: d.avaliacoes, nota: umaCasa(d.nota),
    })),
    triagem: Object.entries(NOMES_TRIAGEM).map(([chave, nome]) => ({ nome, quantas: metricas.triagem[chave] })),
    conversas,
  });

  await registrar(req.atendente.id, "exportou_metricas", {
    detalhe: `Excel: ${setor.nome}, ${NOMES_PERIODO[dias].toLowerCase()} (${conversas.length} conversas)`,
  });
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${nomeDoArquivo("metricas", setor, dias, "xlsx")}"`);
  res.send(arquivo);
});

// ---------- CSV: a lista de conversas (para importar em outros sistemas) ----------
rotasMetricas.get("/conversas.csv", async (req, res) => {
  const pedido = await periodoESetor(req, res);
  if (!pedido) return;
  const { dias, setor } = pedido;
  const conversas = await conversasDoPeriodo(setor, dias);
  const linhas = [
    ["Conversa", "Início", "Setor", "Perfil", "Urgente", "Atendente", "Espera (min)", "Duração (min)",
      "Triagem", "Situação", "Etiquetas", "Avaliação"],
    ...conversas.map((c) => [
      c.id, dataHora(c.inicio), c.setor, c.perfil, c.urgente ? "Sim" : "Não", c.atendente,
      c.esperaMin, c.duracaoMin, c.triagem, c.situacao, c.etiquetas, c.avaliacao,
    ]),
  ];
  await registrar(req.atendente.id, "exportou_metricas", {
    detalhe: `Lista de conversas (CSV): ${setor.nome}, ${NOMES_PERIODO[dias].toLowerCase()} (${conversas.length})`,
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${nomeDoArquivo("conversas", setor, dias, "csv")}"`);
  res.send(montarCsv(linhas));
});
