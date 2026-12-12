// ============================================================
// rotas/metricas.js — os NÚMEROS do atendimento (sem dados de pacientes).
//
//   GET /api/metricas?dias=7            → métricas do MEU setor
//   GET /api/metricas?dias=7&setorId=3  → (só admin) métricas de outro setor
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

rotasMetricas.get("/", async (req, res) => {
  const dias = Number(req.query.dias ?? 7);
  if (!PERIODOS.includes(dias)) return res.status(400).json({ erro: "Período: 1, 7 ou 30 dias." });

  // Qual setor: o meu; admin pode escolher outro
  let setorId = req.atendente.setorId;
  if (req.query.setorId !== undefined) {
    if (!req.atendente.admin) return res.status(403).json({ erro: "Só administradores veem outros setores." });
    setorId = Number(req.query.setorId);
  }
  const setor = Number.isInteger(setorId) ? await prisma.setor.findUnique({ where: { id: setorId } }) : null;
  if (!setor) return res.status(400).json({ erro: "Setor não encontrado." });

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

  const minutos = (segundos) => (segundos == null ? null : Math.round((segundos / 60) * 10) / 10);

  res.json({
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
      COM_A_IA: t.sem_resultado, // ainda em triagem (ou de antes de guardarmos o resultado)
    },
  });
});
