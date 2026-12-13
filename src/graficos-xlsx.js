// ============================================================
// graficos-xlsx.js — põe GRÁFICOS DE VERDADE do Excel num arquivo .xlsx.
//
// Por que existe: o exceljs (que monta as planilhas) não sabe fazer gráficos, e nenhuma
// biblioteca mantida faz. Mas um .xlsx é só um ZIP cheio de arquivos XML. Então:
//   1. o exceljs gera o arquivo com os dados e a formatação
//   2. este módulo abre o ZIP (jszip) e acrescenta, para cada gráfico:
//        xl/charts/chartN.xml        o gráfico (tipo, cores, e QUAIS CÉLULAS ele usa)
//        xl/drawings/drawingN.xml    "onde fica" o gráfico na aba (de tal célula a tal célula)
//        os "rels" (ligações entre os arquivos) e o [Content_Types].xml (tipo de cada arquivo)
//
// Os gráficos apontam para as células (ex.: 'Por dia'!$B$4:$B$10): se a pessoa mudar um
// número na planilha, o gráfico muda junto, como um gráfico feito à mão no Excel.
// O formato dos XML é o padrão "Office Open XML" (DrawingML); a ORDEM das tags importa
// (o Excel recusa o arquivo se trocar), por isso cada pedaço segue a ordem do padrão.
// ============================================================
import JSZip from "jszip";

const NS_RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TIPO_REL = {
  desenho: `${NS_RELS}/drawing`,
  grafico: `${NS_RELS}/chart`,
};
const TIPO_CONTEUDO = {
  desenho: "application/vnd.openxmlformats-officedocument.drawing+xml",
  grafico: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
};

// Troca < > & " por códigos: um nome de atendente com "&" não pode quebrar o XML
const xml = (texto) =>
  String(texto ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);

// ---------- Pedaços do gráfico ----------

// Texto com cor e tamanho (título e rótulos dos eixos)
function textoRico(texto, { tamanho = 1300, negrito = true, cor = "1F4D3A" } = {}) {
  return `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${tamanho}" b="${negrito ? 1 : 0}"/></a:pPr>` +
    `<a:r><a:rPr lang="pt-BR" sz="${tamanho}" b="${negrito ? 1 : 0}"><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill></a:rPr>` +
    `<a:t>${xml(texto)}</a:t></a:r></a:p></c:rich></c:tx>`;
}

// Cor de preenchimento (colunas) ou de linha
const preenchimento = (cor) => `<c:spPr><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill></c:spPr>`;
// A linha do gráfico de linhas, na cor pedida (28575 = espessura em unidades do Excel)
const linha = (cor) =>
  `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill><a:round/></a:ln></c:spPr>`;

// As referências às células + uma cópia dos valores ("cache"): o Excel desenha com a cópia
// ao abrir e recalcula pelas células quando alguém muda um número.
function categorias({ ref, valores }) {
  const pontos = valores.map((v, i) => `<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`).join("");
  return `<c:cat><c:strRef><c:f>${xml(ref)}</c:f><c:strCache><c:ptCount val="${valores.length}"/>${pontos}</c:strCache></c:strRef></c:cat>`;
}
// Os números de uma série: onde estão (ref) + a cópia dos valores
function valores({ ref, valores: lista, formato = "General" }) {
  const pontos = lista
    .map((v, i) => (v == null ? "" : `<c:pt idx="${i}"><c:v>${Number(v)}</c:v></c:pt>`))
    .join("");
  return `<c:val><c:numRef><c:f>${xml(ref)}</c:f><c:numCache><c:formatCode>${xml(formato)}</c:formatCode>` +
    `<c:ptCount val="${lista.length}"/>${pontos}</c:numCache></c:numRef></c:val>`;
}
// O nome da série (aparece na legenda), lido de uma célula
const nomeDaSerie = (serie) =>
  `<c:tx><c:strRef><c:f>${xml(serie.refNome)}</c:f><c:strCache><c:ptCount val="1"/>` +
  `<c:pt idx="0"><c:v>${xml(serie.nome)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;

// Número em cima de cada barra
const ROTULOS_VALOR =
  `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>` +
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="1D2420"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>` +
  `<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/>` +
  `<c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;

const LINHAS_DE_GRADE =
  `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="DCD8CF"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>`;
const TEXTO_EIXO =
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="4D5652"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>`;
const SEM_LINHA = `<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>`;

// Eixo das categorias (dias, notas...). invertido = a 1ª categoria fica em cima (barras deitadas)
function eixoCategorias({ id, cruza, posicao, invertido = false, apagado = false }) {
  return `<c:catAx><c:axId val="${id}"/><c:scaling><c:orientation val="${invertido ? "maxMin" : "minMax"}"/></c:scaling>` +
    `<c:delete val="${apagado ? 1 : 0}"/><c:axPos val="${posicao}"/><c:numFmt formatCode="General" sourceLinked="1"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${SEM_LINHA}${TEXTO_EIXO}` +
    `<c:crossAx val="${cruza}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>` +
    `<c:noMultiLvlLbl val="0"/></c:catAx>`;
}
// Eixo dos números. "cruza no máximo" = fica do outro lado (eixo da direita, ou embaixo nas barras invertidas)
function eixoValores({ id, cruza, posicao, formato = "General", grade = true, cruzaNoMaximo = false, titulo = null }) {
  return `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>` +
    `<c:delete val="0"/><c:axPos val="${posicao}"/>${grade ? LINHAS_DE_GRADE : ""}` +
    (titulo ? `<c:title>${textoRico(titulo, { tamanho: 900, negrito: false, cor: "4D5652" })}<c:overlay val="0"/></c:title>` : "") +
    `<c:numFmt formatCode="${xml(formato)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="nextTo"/>${SEM_LINHA}${TEXTO_EIXO}<c:crossAx val="${cruza}"/>` +
    `<c:crosses val="${cruzaNoMaximo ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;
}

// Uma série de COLUNAS/BARRAS
function serieDeBarras(serie, i, cats) {
  return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${nomeDaSerie(serie)}${preenchimento(serie.cor)}` +
    `<c:invertIfNegative val="0"/>${serie.rotulos ? ROTULOS_VALOR : ""}${categorias(cats)}${valores(serie)}</c:ser>`;
}
// Uma série de LINHA (com bolinhas nos pontos)
function serieDeLinha(serie, i, cats) {
  return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${nomeDaSerie(serie)}${linha(serie.cor)}` +
    `<c:marker><c:symbol val="circle"/><c:size val="6"/>${preenchimento(serie.cor)}</c:marker>` +
    `${categorias(cats)}${valores(serie)}<c:smooth val="0"/></c:ser>`;
}

// ---------- O gráfico inteiro ----------
// grafico = {
//   titulo, tipo: "colunas" | "barras" (deitadas),
//   categorias: { ref, valores },
//   series: [{ nome, refNome, ref, valores, cor, formato, rotulos }],
//   linha: { ...uma série, tituloEixo }   (opcional: linha no eixo da DIREITA, ex.: espera média)
// }
export function xmlDoGrafico(grafico) {
  const deitado = grafico.tipo === "barras";
  const barras =
    `<c:barChart><c:barDir val="${deitado ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
    grafico.series.map((s, i) => serieDeBarras(s, i, grafico.categorias)).join("") +
    `<c:gapWidth val="60"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>`;
  const comLinha = grafico.linha
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>` +
      serieDeLinha(grafico.linha, grafico.series.length, grafico.categorias) +
      `<c:marker val="1"/><c:axId val="1003"/><c:axId val="1004"/></c:lineChart>`
    : "";
  const eixos =
    eixoCategorias({ id: 1001, cruza: 1002, posicao: deitado ? "l" : "b", invertido: deitado }) +
    eixoValores({
      id: 1002, cruza: 1001, posicao: deitado ? "b" : "l",
      formato: grafico.series[0].formato ?? "General", cruzaNoMaximo: deitado,
    }) +
    (grafico.linha
      ? eixoCategorias({ id: 1003, cruza: 1004, posicao: "b", apagado: true }) +
        eixoValores({
          id: 1004, cruza: 1003, posicao: "r", formato: grafico.linha.formato ?? "General",
          grade: false, cruzaNoMaximo: true, titulo: grafico.linha.tituloEixo,
        })
      : "");
  const legenda =
    grafico.series.length + (grafico.linha ? 1 : 0) > 1
      ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${TEXTO_EIXO}</c:legend>`
      : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_RELS}">` +
    `<c:lang val="pt-BR"/><c:roundedCorners val="0"/><c:chart>` +
    `<c:title>${textoRico(grafico.titulo)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` +
    `<c:plotArea><c:layout/>${barras}${comLinha}${eixos}</c:plotArea>${legenda}` +
    `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
    // Fundo branco e borda clarinha (igual aos quadros do painel)
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="DCD8CF"/></a:solidFill></a:ln></c:spPr>` +
    `</c:chartSpace>`;
}

// "Onde fica" cada gráfico na aba: do canto (coluna, linha) até o outro canto (contando do 0)
function xmlDoDesenho(ancoras) {
  // Uma "âncora": em que células o gráfico começa e termina na aba
  const um = ({ de, ate }, i) =>
    `<xdr:twoCellAnchor editAs="oneCell">` +
    `<xdr:from><xdr:col>${de.coluna}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${de.linha}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:to><xdr:col>${ate.coluna}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ate.linha}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Gráfico ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
    `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame>` +
    `<xdr:clientData/></xdr:twoCellAnchor>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_RELS}">` +
    ancoras.map(um).join("") + `</xdr:wsDr>`;
}

// Lista de "relacionamentos": como as partes do .xlsx apontam umas para as outras
const relacoes = (lista) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  lista.map((r) => `<Relationship Id="${r.id}" Type="${r.tipo}" Target="${r.alvo}"/>`).join("") +
  `</Relationships>`;

// ---------- Juntar tudo no arquivo ----------
// buffer = o .xlsx do exceljs. graficosPorAba = { 1: [grafico, ...], 3: [...] }, onde o número é a
// posição da aba (1 = a primeira) e cada gráfico tem também { de: {coluna, linha}, ate: {coluna, linha} }.
export async function colocarGraficos(buffer, graficosPorAba) {
  const zip = await JSZip.loadAsync(buffer);
  let tipos = await zip.file("[Content_Types].xml").async("string");
  let numeroGrafico = 0;
  let numeroDesenho = 0;

  for (const [aba, graficos] of Object.entries(graficosPorAba)) {
    if (!graficos.length) continue;
    numeroDesenho += 1;
    const caminhoAba = `xl/worksheets/sheet${aba}.xml`;
    let planilha = await zip.file(caminhoAba)?.async("string");
    if (!planilha) throw new Error(`A aba ${aba} não existe no arquivo.`);

    // 1. Cada gráfico vira um chartN.xml; o desenho da aba aponta para eles
    const ligacoesDoDesenho = graficos.map((grafico, i) => {
      numeroGrafico += 1;
      zip.file(`xl/charts/chart${numeroGrafico}.xml`, xmlDoGrafico(grafico));
      tipos = tipos.replace(
        "</Types>",
        `<Override PartName="/xl/charts/chart${numeroGrafico}.xml" ContentType="${TIPO_CONTEUDO.grafico}"/></Types>`
      );
      return { id: `rId${i + 1}`, tipo: TIPO_REL.grafico, alvo: `../charts/chart${numeroGrafico}.xml` };
    });
    zip.file(`xl/drawings/drawing${numeroDesenho}.xml`, xmlDoDesenho(graficos));
    zip.file(`xl/drawings/_rels/drawing${numeroDesenho}.xml.rels`, relacoes(ligacoesDoDesenho));
    tipos = tipos.replace(
      "</Types>",
      `<Override PartName="/xl/drawings/drawing${numeroDesenho}.xml" ContentType="${TIPO_CONTEUDO.desenho}"/></Types>`
    );

    // 2. A aba ganha uma ligação para o desenho (no .rels dela, que pode já existir por causa das tabelas)
    const caminhoRels = `xl/worksheets/_rels/sheet${aba}.xml.rels`;
    let rels = (await zip.file(caminhoRels)?.async("string")) ?? relacoes([]);
    const usados = new Set([...rels.matchAll(/Id="([^"]+)"/g)].map((m) => m[1]));
    let n = 1;
    while (usados.has(`rId${n}`)) n += 1; // um id que ainda não existe
    const idDesenho = `rId${n}`;
    rels = rels.replace(
      "</Relationships>",
      `<Relationship Id="${idDesenho}" Type="${TIPO_REL.desenho}" Target="../drawings/drawing${numeroDesenho}.xml"/></Relationships>`
    );
    zip.file(caminhoRels, rels);

    // 3. E a tag <drawing> no XML da aba, no lugar certo da ordem do padrão:
    //    antes de legacyDrawing / tableParts / extLst (o que vier primeiro), ou no fim
    if (!planilha.includes(`xmlns:r="${NS_RELS}"`)) {
      planilha = planilha.replace("<worksheet ", `<worksheet xmlns:r="${NS_RELS}" `);
    }
    const tagDesenho = `<drawing r:id="${idDesenho}"/>`;
    const depois = ["<legacyDrawing", "<tableParts", "<extLst", "</worksheet>"]
      .map((tag) => planilha.indexOf(tag))
      .filter((pos) => pos >= 0);
    const posicao = Math.min(...depois);
    planilha = planilha.slice(0, posicao) + tagDesenho + planilha.slice(posicao);
    zip.file(caminhoAba, planilha);
  }

  zip.file("[Content_Types].xml", tipos);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
