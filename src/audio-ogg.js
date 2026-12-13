// ============================================================
// audio-ogg.js — troca a "caixa" do áudio gravado no navegador: WebM → Ogg.
//
// Por quê? O Chrome grava áudio em WebM (com o som no formato Opus), mas o
// WhatsApp (API da Meta) só aceita áudio em Ogg/Opus, MP3, AAC ou AMR.
// O SOM em si (Opus) é o mesmo nos dois: só muda a embalagem. Então não
// precisamos de um conversor pesado (ffmpeg): lemos os pedaços de som de dentro
// do WebM e os colocamos, um por um, em "páginas" Ogg. Sem perder qualidade.
//
// Analogia: é tirar as fotos de um álbum (WebM) e colocar em outro álbum (Ogg).
// As fotos (o som) não mudam; muda a capa e o jeito de organizar as páginas.
//
// Referências: Matroska/WebM (EBML), RFC 3533 (Ogg) e RFC 7845 (Opus em Ogg).
// ============================================================

// ---------- 1. Ler o WebM ----------
// O WebM é uma árvore de "elementos": cada um tem um ID, um TAMANHO e o conteúdo.
// IDs e tamanhos usam números de tamanho variável ("vint"): o primeiro byte diz
// quantos bytes o número tem (pelo primeiro bit 1 da esquerda).

function lerVint(buf, pos, manterMarcador) {
  const primeiro = buf[pos];
  if (primeiro === undefined) throw new Error("WebM cortado.");
  let tamanho = 1;
  while (tamanho <= 8 && !(primeiro & (0x80 >> (tamanho - 1)))) tamanho++;
  if (tamanho > 8) throw new Error("WebM inválido.");
  let valor = manterMarcador ? primeiro : primeiro & (0xff >> tamanho);
  let tudoUm = valor === 0xff >> tamanho; // tamanho "desconhecido" = todos os bits 1
  for (let i = 1; i < tamanho; i++) {
    const b = buf[pos + i];
    if (b === undefined) throw new Error("WebM cortado.");
    if (b !== 0xff) tudoUm = false;
    valor = valor * 256 + b; // * 256 em vez de << 8: números grandes não quebram
  }
  return { valor, tamanho, desconhecido: !manterMarcador && tudoUm };
}

// IDs que nos interessam
const ID = {
  SEGMENTO: 0x18538067,
  FAIXAS: 0x1654ae6b, // Tracks
  FAIXA: 0xae, // TrackEntry
  NUMERO_FAIXA: 0xd7,
  CODEC: 0x86,
  CODEC_PRIVADO: 0x63a2, // no Opus, é o cabeçalho "OpusHead"
  CLUSTER: 0x1f43b675,
  BLOCO_SIMPLES: 0xa3, // SimpleBlock
  GRUPO_BLOCO: 0xa0, // BlockGroup
  BLOCO: 0xa1,
};
// "Pastas" (elementos que têm outros elementos dentro): entramos nelas
const PASTAS = new Set([ID.SEGMENTO, ID.FAIXAS, ID.FAIXA, ID.CLUSTER, ID.GRUPO_BLOCO]);

// Percorre o WebM e devolve { opusHead, pacotes } (os pedaços de som, em ordem)
export function lerWebmOpus(buf) {
  let opusHead = null;
  let faixaOpus = null;
  const faixas = []; // { numero, codec, privado }
  const pacotes = [];

  // Anda pelos "blocos" do WebM entre as posições inicio e fim, guardando o que interessa
  // (as faixas e os pedaços de áudio). Blocos que contêm outros blocos são abertos por dentro.
  function percorrer(inicio, fim) {
    let pos = inicio;
    while (pos < fim) {
      const id = lerVint(buf, pos, true);
      const tam = lerVint(buf, pos + id.tamanho, false);
      const conteudo = pos + id.tamanho + tam.tamanho;
      // Tamanho desconhecido (o Chrome grava assim, ao vivo): vai até o fim do "pai"
      const fimConteudo = tam.desconhecido ? fim : Math.min(conteudo + tam.valor, fim);

      if (PASTAS.has(id.valor)) {
        if (id.valor === ID.FAIXA) faixas.push({});
        percorrer(conteudo, fimConteudo);
        // Com tamanho desconhecido, o conteúdo da "pasta" vai até o fim: já lemos tudo
        if (tam.desconhecido) return;
      } else if (id.valor === ID.NUMERO_FAIXA && faixas.length) {
        faixas.at(-1).numero = lerInteiro(buf, conteudo, fimConteudo);
      } else if (id.valor === ID.CODEC && faixas.length) {
        faixas.at(-1).codec = buf.subarray(conteudo, fimConteudo).toString("latin1");
      } else if (id.valor === ID.CODEC_PRIVADO && faixas.length) {
        faixas.at(-1).privado = buf.subarray(conteudo, fimConteudo);
      } else if (id.valor === ID.BLOCO_SIMPLES || id.valor === ID.BLOCO) {
        if (faixaOpus === null) escolherFaixa();
        lerBloco(conteudo, fimConteudo);
      }
      pos = fimConteudo;
    }
  }

  // Escolhe a faixa de áudio em Opus (o único formato que o WhatsApp aceita como mensagem de voz)
  // e confere se ela tem o cabeçalho "OpusHead", que vai no começo do arquivo Ogg.
  function escolherFaixa() {
    const opus = faixas.find((f) => f.codec === "A_OPUS");
    if (!opus) throw new Error("O áudio não está em Opus (formato não suportado).");
    if (!opus.privado || opus.privado.subarray(0, 8).toString("latin1") !== "OpusHead") {
      throw new Error("Cabeçalho do Opus não encontrado.");
    }
    faixaOpus = opus.numero ?? 1;
    opusHead = Buffer.from(opus.privado);
  }

  // Um bloco: número da faixa (vint) + tempo (2 bytes) + "bandeiras" (1 byte) + o som
  function lerBloco(inicio, fim) {
    const faixa = lerVint(buf, inicio, false);
    if (faixa.valor !== faixaOpus) return; // outra faixa (ex.: vídeo): ignora
    const bandeiras = buf[inicio + faixa.tamanho + 2];
    // "Lacing" = vários pedaços num bloco só. O Chrome não usa para Opus.
    if (bandeiras & 0x06) throw new Error("WebM com 'lacing' não é suportado.");
    pacotes.push(buf.subarray(inicio + faixa.tamanho + 3, fim));
  }

  percorrer(0, buf.length);
  if (!opusHead) escolherFaixa();
  if (!pacotes.length) throw new Error("O áudio está vazio.");
  return { opusHead, pacotes };
}

// Lê um número inteiro escrito em vários bytes seguidos (o byte mais importante primeiro).
function lerInteiro(buf, inicio, fim) {
  let valor = 0;
  for (let i = inicio; i < fim; i++) valor = valor * 256 + buf[i];
  return valor;
}

// Quantas amostras (a 48 000 por segundo) tem um pacote Opus.
// O 1º byte do pacote ("TOC") diz a duração de cada quadro e quantos quadros há.
export function amostrasDoPacote(pacote) {
  const toc = pacote[0];
  const config = toc >> 3;
  let ms;
  if (config < 12) ms = [10, 20, 40, 60][config % 4]; // modo SILK
  else if (config < 16) ms = [10, 20][config % 2]; // modo híbrido
  else ms = [2.5, 5, 10, 20][config % 4]; // modo CELT
  const codigo = toc & 0x03;
  const quadros = codigo === 0 ? 1 : codigo < 3 ? 2 : pacote[1] & 0x3f;
  return Math.round(ms * 48) * quadros;
}

// ---------- 2. Escrever o Ogg ----------
// O Ogg é uma sequência de "páginas". Cada página tem um cabeçalho com:
//   "OggS", tipo (início/fim), posição no áudio (granule), número de série,
//   número da página, um CRC (soma de conferência) e a tabela de tamanhos.

// Tabela do CRC-32 do Ogg (polinômio 0x04C11DB7, sem inversão de bits)
const TABELA_CRC = new Uint32Array(256).map((_, i) => {
  let r = i << 24;
  for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

// CRC = um "dígito verificador" de cada página do Ogg: quem lê o arquivo confere se nada se corrompeu.
// Usa a tabela pronta TABELA_CRC (feita uma vez só, lá em cima) para ser rápido.
export function crcOgg(buf) {
  let crc = 0;
  for (const byte of buf) crc = ((crc << 8) ^ TABELA_CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  return crc;
}

// Uma página com UM pacote dentro
function pagina(pacote, { granule, serie, sequencia, tipo }) {
  // Tabela de tamanhos ("lacing"): pedaços de 255 + o resto (um 0 se o resto for 0)
  const segmentos = [];
  let resta = pacote.length;
  while (resta >= 255) {
    segmentos.push(255);
    resta -= 255;
  }
  segmentos.push(resta);
  if (segmentos.length > 255) throw new Error("Pedaço de áudio grande demais para uma página.");

  const cabecalho = Buffer.alloc(27 + segmentos.length);
  cabecalho.write("OggS", 0, "latin1");
  cabecalho[4] = 0; // versão
  cabecalho[5] = tipo; // 0x02 = primeira página, 0x04 = última
  cabecalho.writeBigUInt64LE(BigInt(granule), 6);
  cabecalho.writeUInt32LE(serie, 14);
  cabecalho.writeUInt32LE(sequencia, 18);
  // bytes 22..25 = CRC: calculado no fim, com esse espaço zerado
  cabecalho[26] = segmentos.length;
  Buffer.from(segmentos).copy(cabecalho, 27);

  const pagina = Buffer.concat([cabecalho, pacote]);
  pagina.writeUInt32LE(crcOgg(pagina), 22);
  return pagina;
}

// ---------- 3. Juntar: WebM → Ogg ----------
export function webmParaOgg(webm) {
  const { opusHead, pacotes } = lerWebmOpus(webm);
  const serie = (Math.random() * 0xffffffff) >>> 0; // identifica este áudio dentro do Ogg
  let sequencia = 0;
  const paginas = [];

  // Página 1: o cabeçalho do Opus (OpusHead)
  paginas.push(pagina(opusHead, { granule: 0, serie, sequencia: sequencia++, tipo: 0x02 }));

  // Página 2: as "etiquetas" (OpusTags): quem gravou e nenhum comentário
  const fornecedor = Buffer.from("chatbot-clinica", "latin1");
  const tags = Buffer.alloc(8 + 4 + fornecedor.length + 4);
  tags.write("OpusTags", 0, "latin1");
  tags.writeUInt32LE(fornecedor.length, 8);
  fornecedor.copy(tags, 12);
  tags.writeUInt32LE(0, 12 + fornecedor.length); // 0 comentários
  paginas.push(pagina(tags, { granule: 0, serie, sequencia: sequencia++, tipo: 0 }));

  // Páginas de som: a "granule" é quantas amostras já tocaram até o fim da página
  let amostras = 0;
  pacotes.forEach((pacote, i) => {
    amostras += amostrasDoPacote(pacote);
    const ultima = i === pacotes.length - 1;
    paginas.push(pagina(pacote, { granule: amostras, serie, sequencia: sequencia++, tipo: ultima ? 0x04 : 0 }));
  });

  return Buffer.concat(paginas);
}
