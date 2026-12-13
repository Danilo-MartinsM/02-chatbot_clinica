// ============================================================
// excel-metricas.js — monta o Excel (.xlsx) das Métricas, "bonito" e com gráficos.
//
//   Abas: Resumo · Por dia (gráfico) · Triagem (gráfico) · Avaliações (gráfico) · Conversas
//
// O exceljs escreve os dados e a formatação; os gráficos entram depois, pelo
// graficos-xlsx.js (o exceljs não sabe fazer gráficos). Cada gráfico aponta para as
// CÉLULAS da aba: mudou um número, o gráfico muda junto.
//
// Recebe só números e nomes da equipe (a rota já tirou os dados pessoais).
// ============================================================
import ExcelJS from "exceljs";
import { colocarGraficos } from "./graficos-xlsx.js";

// As cores do painel (as mesmas variáveis do :root do style.css), sem o "#"
const COR = {
  verdeEscuro: "1F4D3A",
  verde: "2E7D5B",
  verdeClaro: "E3EFE8",
  fundo: "F5F3EE",
  borda: "DCD8CF",
  texto: "1D2420",
  textoSuave: "66706A",
  laranja: "9A4A00", // a cor de "espera em alerta" do painel
  branco: "FFFFFF",
};
const FONTE = "Segoe UI";

// ---------- Formatos de número (o Excel em português mostra vírgula sozinho) ----------
// Tempo: o Excel guarda tempo como "fração de dia" (1 = 24 h). Este formato mostra
// "12 min" quando é menos de 1 hora e "1h 05min" quando passa (a condição [<...] = "menor que 1 h").
const FORMATO_TEMPO = '[<0.0416666666666667][m]" min";[h]"h "mm"min"';
const FORMATO_NOTA = "0.0";
const FORMATO_INTEIRO = "#,##0";
const FORMATO_PORCENTO = "0%";
const FORMATO_DATA_HORA = "dd/mm/yyyy hh:mm";

// minutos → fração de dia (arredonda para o minuto). Vazio continua vazio.
const tempo = (minutos) => (minutos == null ? null : Math.round(minutos) / 1440);

// "2026-12-12" → "sáb 12/12" (texto curto para a tabela e o gráfico)
const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
// "2026-12-12" → "sáb 12/12" (o rótulo de cada dia na aba Por dia)
function rotuloDoDia(iso) {
  const [ano, mes, dia] = iso.split("-").map(Number);
  const semana = DIAS_SEMANA[new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay()];
  return `${semana} ${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}`;
}
// "2026-12-12" → "12/12/2026"
const diaMesAno = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// O exceljs grava datas como UTC. Para a planilha mostrar a hora DO BRASIL, criamos uma
// data "UTC" com os mesmos números do relógio da clínica.
const FUSO = process.env.FUSO_HORARIO || "America/Sao_Paulo";
const partesDaHora = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
// Converte uma data para o relógio da clínica (veja o comentário logo acima)
function horaDaClinica(data) {
  const p = Object.fromEntries(partesDaHora.formatToParts(data).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute));
}

// ---------- Ajudantes de estilo ----------
const fundo = (cor) => ({ type: "pattern", pattern: "solid", fgColor: { argb: `FF${cor}` } });
// A fonte padrão das células; extra muda só o que precisar (negrito, cor...)
const fonte = (extra = {}) => ({ name: FONTE, size: 11, color: { argb: `FF${COR.texto}` }, ...extra });
const bordaFina = { bottom: { style: "thin", color: { argb: `FF${COR.borda}` } } };

// Título e subtítulo no alto de cada aba
function titulo(aba, texto, subtitulo) {
  aba.getCell("A1").value = texto;
  aba.getCell("A1").font = fonte({ size: 16, bold: true, color: { argb: `FF${COR.verdeEscuro}` } });
  aba.getRow(1).height = 26;
  if (subtitulo) {
    aba.getCell("A2").value = subtitulo;
    aba.getCell("A2").font = fonte({ size: 10, color: { argb: `FF${COR.textoSuave}` } });
  }
}

// Uma tabela do Excel (com filtro em cada coluna) já formatada no estilo do painel.
// colunas: [{ nome, largura, formato, alinhar }]; linhas: lista de listas (na ordem das colunas).
// Devolve a linha do cabeçalho e a última linha (para o gráfico saber onde estão os dados).
function tabela(aba, { nome, linhaInicial, colunas, linhas }) {
  aba.addTable({
    name: nome, // sem espaços (é o nome que aparece no Excel em "Design da Tabela")
    ref: `A${linhaInicial}`,
    headerRow: true,
    // Estilo bem neutro: as cores vêm das células (verde do painel), não do tema do Excel
    style: { theme: "TableStyleLight1", showRowStripes: false },
    columns: colunas.map((c) => ({ name: c.nome, filterButton: true })),
    rows: linhas,
  });
  colunas.forEach((c, i) => {
    const coluna = aba.getColumn(i + 1);
    coluna.width = Math.max(coluna.width ?? 0, c.largura ?? 14);
  });
  // Cabeçalho: verde escuro com letra branca
  const cabecalho = aba.getRow(linhaInicial);
  cabecalho.height = 22;
  colunas.forEach((c, i) => {
    const celula = cabecalho.getCell(i + 1);
    celula.font = fonte({ bold: true, color: { argb: `FF${COR.branco}` } });
    celula.fill = fundo(COR.verdeEscuro);
    celula.alignment = { vertical: "middle", horizontal: c.alinhar ?? "left" };
  });
  // Corpo: listras verdes bem claras, linha fina embaixo e o formato de cada coluna
  linhas.forEach((_, r) => {
    const linha = aba.getRow(linhaInicial + 1 + r);
    colunas.forEach((c, i) => {
      const celula = linha.getCell(i + 1);
      celula.font = fonte();
      celula.border = bordaFina;
      celula.alignment = { vertical: "middle", horizontal: c.alinhar ?? "left" };
      if (r % 2 === 1) celula.fill = fundo(COR.verdeClaro);
      if (c.formato) celula.numFmt = c.formato;
    });
  });
  return { cabecalho: linhaInicial, ultima: linhaInicial + linhas.length };
}

// Coluna A=1, B=2... → "$B$5:$B$11" com o nome da aba (o "endereço" que o gráfico usa)
const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Endereços de células no formato que os gráficos usam: 'Por dia'!$B$5:$B$35 (faixa) e 'Por dia'!$B$4 (uma célula)
const faixa = (aba, coluna, de, ate) => `'${aba}'!$${LETRAS[coluna - 1]}$${de}:$${LETRAS[coluna - 1]}$${ate}`;
const celulaRef = (aba, coluna, linha) => `'${aba}'!$${LETRAS[coluna - 1]}$${linha}`;

// Frase em itálico no lugar da tabela quando o período não tem dados
function avisoSemDados(aba, linha, texto) {
  const celula = aba.getCell(`A${linha}`);
  celula.value = texto;
  celula.font = fonte({ italic: true, color: { argb: `FF${COR.textoSuave}` } });
}

// ============================================================
// dados = { clinica, setor, periodo, geradaEm, metricas, porDia, triagem, conversas }
// Devolve o arquivo (Buffer) pronto para baixar.
// ============================================================
export async function montarExcelDeMetricas(dados) {
  const { metricas: m } = dados;
  const livro = new ExcelJS.Workbook();
  livro.creator = dados.clinica;
  livro.created = new Date();
  const primeiroDia = dados.porDia[0].dia;
  const ultimoDia = dados.porDia.at(-1).dia;
  const periodoTexto = `${dados.periodo} (${diaMesAno(primeiroDia)} a ${diaMesAno(ultimoDia)})`;

  // Toda aba: sem as linhas de grade do Excel (fica com cara de relatório) e aba verde
  const novaAba = (nome, congelarAte) =>
    livro.addWorksheet(nome, {
      properties: { tabColor: { argb: `FF${COR.verde}` } },
      views: [{ state: "frozen", ySplit: congelarAte, showGridLines: false }],
    });

  // ---------- 1. Resumo ----------
  const resumo = novaAba("Resumo", 3);
  resumo.mergeCells("A1:C1");
  resumo.getCell("A1").value = dados.clinica;
  resumo.getCell("A1").font = fonte({ size: 18, bold: true, color: { argb: `FF${COR.branco}` } });
  resumo.getCell("A1").fill = fundo(COR.verdeEscuro);
  resumo.getCell("A1").alignment = { vertical: "middle", indent: 1 };
  resumo.getRow(1).height = 34;
  resumo.getCell("A2").value = `Métricas de atendimento · ${dados.setor}`;
  resumo.getCell("A2").font = fonte({ size: 13, bold: true, color: { argb: `FF${COR.verdeEscuro}` } });
  resumo.getCell("A3").value = `${periodoTexto} · gerada em ${dados.geradaEm}`;
  resumo.getCell("A3").font = fonte({ size: 10, color: { argb: `FF${COR.textoSuave}` } });

  // "1 conversa" / "3 conversas" (palavra no plural quando não é 1)
  const vezes = (n, palavra) => `${n} ${palavra}${n === 1 ? "" : "s"}`;
  const av = m.avaliacao;
  tabela(resumo, {
    nome: "TabResumo",
    linhaInicial: 5,
    colunas: [
      { nome: "No período", largura: 26 },
      { nome: "Valor", largura: 14, alinhar: "right" },
      { nome: "O que é", largura: 52 },
    ],
    linhas: [
      ["Conversas", m.volume.total, "conversas que começaram no período"],
      ["Urgentes", m.volume.urgentes, "a IA ou as palavras de risco marcaram urgência"],
      ["Encerradas", m.volume.encerradas, "encerradas por uma atendente no período"],
      ["Espera média", tempo(m.espera.mediaMin), `de entrar na fila até assumir (${vezes(m.espera.quantas, "conversa")})`],
      ["Maior espera", tempo(m.espera.maiorMin), "a conversa que mais esperou na fila"],
      ["Duração média", tempo(m.duracao.mediaMin), `de assumir até encerrar (${vezes(m.duracao.quantas, "conversa")})`],
      ["Nota média", av.media, "de 1 (ruim) a 5 (ótimo)"],
      ["Avaliações", av.quantas, av.ligada ? "respondidas no período" : "a avaliação está desligada neste setor"],
    ],
  });
  // Cada linha tem um formato diferente (contagem, tempo, nota)
  const formatosResumo = [FORMATO_INTEIRO, FORMATO_INTEIRO, FORMATO_INTEIRO, FORMATO_TEMPO, FORMATO_TEMPO,
    FORMATO_TEMPO, FORMATO_NOTA, FORMATO_INTEIRO];
  formatosResumo.forEach((formato, i) => {
    const celula = resumo.getCell(`B${6 + i}`);
    celula.numFmt = formato;
    celula.font = fonte({ bold: true, size: 12, color: { argb: `FF${COR.verdeEscuro}` } });
    if (celula.value == null) celula.value = "—"; // sem dados (ex.: ninguém avaliou)
    resumo.getCell(`C${6 + i}`).font = fonte({ size: 10, color: { argb: `FF${COR.textoSuave}` } });
  });

  tabela(resumo, {
    nome: "TabAgora",
    linhaInicial: 16,
    colunas: [{ nome: "Agora" }, { nome: "Quantas", alinhar: "right" }, { nome: "Na hora em que a planilha foi gerada" }],
    linhas: [
      ["Com a IA", m.agora.IA_ATENDENDO, "a IA está fazendo a triagem"],
      ["Na fila", m.agora.AGUARDANDO, "esperando uma atendente assumir"],
      ["Em atendimento", m.agora.EM_ATENDIMENTO, "com uma atendente"],
    ],
  });
  for (let l = 17; l <= 19; l++) {
    resumo.getCell(`B${l}`).numFmt = FORMATO_INTEIRO;
    resumo.getCell(`B${l}`).alignment = { horizontal: "right" };
    resumo.getCell(`C${l}`).font = fonte({ size: 10, color: { argb: `FF${COR.textoSuave}` } });
  }
  avisoSemDados(resumo, 21, "Sem dados pessoais: nenhum telefone, nome de contato ou mensagem sai nesta planilha (LGPD).");

  const graficos = {}; // { posição da aba: [gráficos] }

  // ---------- 2. Por dia ----------
  const nomePorDia = "Por dia";
  const porDia = novaAba(nomePorDia, 4);
  titulo(porDia, "Conversas por dia", `${dados.setor} · ${periodoTexto}`);
  const t2 = tabela(porDia, {
    nome: "TabPorDia",
    linhaInicial: 4,
    colunas: [
      { nome: "Dia", largura: 12 },
      { nome: "Conversas", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
      { nome: "Urgentes", largura: 11, formato: FORMATO_INTEIRO, alinhar: "right" },
      { nome: "Encerradas", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
      { nome: "Espera média", largura: 14, formato: FORMATO_TEMPO, alinhar: "right" },
      { nome: "Duração média", largura: 15, formato: FORMATO_TEMPO, alinhar: "right" },
      { nome: "Avaliações", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
      { nome: "Nota média", largura: 12, formato: FORMATO_NOTA, alinhar: "right" },
    ],
    linhas: dados.porDia.map((d) => [
      rotuloDoDia(d.dia), d.conversas, d.urgentes, d.encerradas,
      tempo(d.esperaMin), tempo(d.duracaoMin), d.avaliacoes, d.nota,
    ]),
  });
  graficos[2] = [
    {
      titulo: "Conversas por dia e espera média",
      tipo: "colunas",
      categorias: { ref: faixa(nomePorDia, 1, t2.cabecalho + 1, t2.ultima), valores: dados.porDia.map((d) => rotuloDoDia(d.dia)) },
      series: [{
        nome: "Conversas", refNome: celulaRef(nomePorDia, 2, t2.cabecalho), cor: COR.verde,
        ref: faixa(nomePorDia, 2, t2.cabecalho + 1, t2.ultima), valores: dados.porDia.map((d) => d.conversas),
        formato: FORMATO_INTEIRO, rotulos: dados.porDia.length <= 10,
      }],
      // A espera média como LINHA, com a escala dela no lado direito
      linha: {
        nome: "Espera média", refNome: celulaRef(nomePorDia, 5, t2.cabecalho), cor: COR.laranja,
        ref: faixa(nomePorDia, 5, t2.cabecalho + 1, t2.ultima), valores: dados.porDia.map((d) => tempo(d.esperaMin)),
        formato: FORMATO_TEMPO, tituloEixo: "Espera média",
      },
      de: { coluna: 9, linha: 3 },
      ate: { coluna: 19, linha: 24 },
    },
  ];

  // ---------- 3. Triagem ----------
  const nomeTriagem = "Triagem";
  const triagem = novaAba(nomeTriagem, 4);
  titulo(triagem, "Como terminou a triagem da IA", "Das conversas que começaram no período");
  const totalTriagem = dados.triagem.reduce((soma, t) => soma + t.quantas, 0);
  const t3 = tabela(triagem, {
    nome: "TabTriagem",
    linhaInicial: 4,
    colunas: [
      { nome: "Como terminou", largura: 28 },
      { nome: "Conversas", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
      { nome: "Percentual", largura: 12, formato: FORMATO_PORCENTO, alinhar: "right" },
    ],
    linhas: dados.triagem.map((t) => [t.nome, t.quantas, totalTriagem ? t.quantas / totalTriagem : 0]),
  });
  graficos[3] = [
    {
      titulo: "Como terminou a triagem",
      tipo: "barras",
      categorias: { ref: faixa(nomeTriagem, 1, t3.cabecalho + 1, t3.ultima), valores: dados.triagem.map((t) => t.nome) },
      series: [{
        nome: "Conversas", refNome: celulaRef(nomeTriagem, 2, t3.cabecalho), cor: COR.verdeEscuro,
        ref: faixa(nomeTriagem, 2, t3.cabecalho + 1, t3.ultima), valores: dados.triagem.map((t) => t.quantas),
        formato: FORMATO_INTEIRO, rotulos: true,
      }],
      de: { coluna: 4, linha: 3 },
      ate: { coluna: 12, linha: 20 },
    },
  ];

  // ---------- 4. Avaliações ----------
  const nomeAvaliacoes = "Avaliações";
  const avaliacoes = novaAba(nomeAvaliacoes, 4);
  titulo(
    avaliacoes,
    "Avaliações (notas de 1 a 5)",
    `${av.ligada ? "Ligada" : "Desligada"} neste setor · média ${av.media == null ? "—" : String(av.media).replace(".", ",")} ` +
      `em ${av.quantas} ${av.quantas === 1 ? "avaliação" : "avaliações"} · a nota conta para quem encerrou`
  );
  const NOMES_NOTA = { 5: "5 (ótimo)", 4: "4", 3: "3", 2: "2", 1: "1 (ruim)" };
  const notas = [5, 4, 3, 2, 1];
  const t4 = tabela(avaliacoes, {
    nome: "TabNotas",
    linhaInicial: 4,
    colunas: [
      { nome: "Nota", largura: 24 },
      { nome: "Avaliações", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
    ],
    linhas: notas.map((n) => [NOMES_NOTA[n], av.distribuicao[n] ?? 0]),
  });
  graficos[4] = [
    {
      titulo: "Quantas avaliações de cada nota",
      tipo: "colunas",
      categorias: { ref: faixa(nomeAvaliacoes, 1, t4.cabecalho + 1, t4.ultima), valores: notas.map((n) => NOMES_NOTA[n]) },
      series: [{
        nome: "Avaliações", refNome: celulaRef(nomeAvaliacoes, 2, t4.cabecalho), cor: COR.verde,
        ref: faixa(nomeAvaliacoes, 2, t4.cabecalho + 1, t4.ultima), valores: notas.map((n) => av.distribuicao[n] ?? 0),
        formato: FORMATO_INTEIRO, rotulos: true,
      }],
      de: { coluna: 4, linha: 3 },
      ate: { coluna: 12, linha: 20 },
    },
  ];
  // Por atendente (a média geral está no subtítulo da aba)
  if (av.porAtendente.length) {
    tabela(avaliacoes, {
      nome: "TabNotasPorAtendente",
      linhaInicial: 12,
      colunas: [
        { nome: "Atendente", largura: 24 },
        { nome: "Avaliações", largura: 12, formato: FORMATO_INTEIRO, alinhar: "right" },
        { nome: "Média", largura: 10, formato: FORMATO_NOTA, alinhar: "right" },
      ],
      linhas: av.porAtendente.map((p) => [p.nome, p.quantas, p.media]),
    });
  } else {
    avisoSemDados(avaliacoes, 12, "Nenhuma avaliação no período.");
  }

  // ---------- 5. Conversas ----------
  const conversas = novaAba("Conversas", 4);
  titulo(conversas, "Conversas do período", "Uma linha por conversa · sem telefone, nome do contato ou mensagens (LGPD)");
  if (dados.conversas.length) {
    tabela(conversas, {
      nome: "TabConversas",
      linhaInicial: 4,
      colunas: [
        { nome: "Conversa", largura: 11, formato: "0", alinhar: "right" },
        { nome: "Início", largura: 17, formato: FORMATO_DATA_HORA },
        { nome: "Setor", largura: 22 },
        { nome: "Perfil", largura: 20 },
        { nome: "Urgente", largura: 10 },
        { nome: "Atendente", largura: 20 },
        { nome: "Espera", largura: 11, formato: FORMATO_TEMPO, alinhar: "right" },
        { nome: "Duração", largura: 11, formato: FORMATO_TEMPO, alinhar: "right" },
        { nome: "Triagem", largura: 24 },
        { nome: "Situação", largura: 15 },
        { nome: "Etiquetas", largura: 26 },
        { nome: "Avaliação", largura: 11, formato: "0", alinhar: "right" },
      ],
      linhas: dados.conversas.map((c) => [
        c.id, horaDaClinica(c.inicio), c.setor, c.perfil, c.urgente ? "Sim" : "Não", c.atendente,
        tempo(c.esperaMin), tempo(c.duracaoMin), c.triagem, c.situacao, c.etiquetas, c.avaliacao,
      ]),
    });
  } else {
    avisoSemDados(conversas, 4, "Nenhuma conversa começou neste período.");
  }

  // A planilha pronta (com os dados) → acrescenta os gráficos
  const semGraficos = await livro.xlsx.writeBuffer();
  return colocarGraficos(Buffer.from(semGraficos), graficos);
}
