// ============================================================
// audio-ogg.test.js — a troca de "caixa" WebM → Ogg do áudio gravado.
// Montamos um WebM "na mão" (como o Chrome grava) e conferimos o Ogg que sai:
// páginas, soma de conferência (CRC), tempo acumulado e os pedaços de som intactos.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { webmParaOgg, lerWebmOpus, amostrasDoPacote, crcOgg } from "../src/audio-ogg.js";

// ---- Escritor de WebM bem simples (só para o teste) ----
// Tamanho em vint de 8 bytes (cabe qualquer coisa); "desconhecido" = todos os bits 1
function tamanho(n, desconhecido = false) {
  const b = Buffer.alloc(8);
  if (desconhecido) {
    b[0] = 0x01;
    b.fill(0xff, 1);
    return b;
  }
  b.writeBigUInt64BE(BigInt(n));
  b[0] = 0x01; // marcador de "8 bytes" (o número cabe nos outros 7)
  return b;
}
function idBytes(id) {
  const hex = id.toString(16);
  return Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
}
function el(id, conteudo, desconhecido = false) {
  const corpo = Buffer.isBuffer(conteudo) ? conteudo : Buffer.concat(conteudo);
  return Buffer.concat([idBytes(id), tamanho(corpo.length, desconhecido), corpo]);
}
const OPUS_HEAD = Buffer.concat([
  Buffer.from("OpusHead", "latin1"),
  Buffer.from([1, 1]), // versão 1, 1 canal
  Buffer.from([0x38, 0x01]), // pre-skip 312
  Buffer.from([0x80, 0xbb, 0, 0]), // 48000 Hz
  Buffer.from([0, 0, 0]), // ganho 0, mapeamento 0
]);
// Pacotes Opus de mentira: o 1º byte (TOC) decide a duração
const PACOTE_20MS = (n) => Buffer.from([0xfc, n, n, n]); // config 31 (CELT 20 ms), 1 quadro = 960 amostras
const PACOTE_2x20MS = (n) => Buffer.from([0xfd, n, n]); // mesmo config, 2 quadros = 1920 amostras

function blocoSimples(pacote) {
  // faixa 1 (vint 0x81) + tempo 0 (2 bytes) + bandeiras 0x80 (quadro-chave, sem lacing)
  return el(0xa3, Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), pacote]));
}

function webmDeTeste(pacotes, { clusterDesconhecido = true } = {}) {
  const faixas = el(0x1654ae6b, [
    el(0xae, [
      el(0xd7, Buffer.from([1])),
      el(0x86, Buffer.from("A_OPUS", "latin1")),
      el(0x63a2, OPUS_HEAD),
    ]),
  ]);
  // Dois "clusters" (grupos de blocos), como o Chrome faz ao longo da gravação
  const metade = Math.ceil(pacotes.length / 2);
  const cluster = (lista) => el(0x1f43b675, [el(0xe7, Buffer.from([0])), ...lista.map(blocoSimples)], clusterDesconhecido);
  const ebml = el(0x1a45dfa3, Buffer.from("cabecalho-ebml"));
  return Buffer.concat([
    ebml,
    el(0x18538067, [faixas, cluster(pacotes.slice(0, metade)), cluster(pacotes.slice(metade))], true),
  ]);
}

// ---- Leitor de Ogg (para conferir o que saiu) ----
function lerOgg(buf) {
  const paginas = [];
  let pos = 0;
  while (pos < buf.length) {
    assert.equal(buf.toString("latin1", pos, pos + 4), "OggS", "toda página começa com OggS");
    const nSeg = buf[pos + 26];
    const segs = [...buf.subarray(pos + 27, pos + 27 + nSeg)];
    const tamanhoDados = segs.reduce((a, b) => a + b, 0);
    const fim = pos + 27 + nSeg + tamanhoDados;
    const pag = Buffer.from(buf.subarray(pos, fim));
    const crc = pag.readUInt32LE(22);
    pag.writeUInt32LE(0, 22);
    paginas.push({
      tipo: buf[pos + 5],
      granule: Number(buf.readBigUInt64LE(pos + 6)),
      sequencia: buf.readUInt32LE(pos + 18),
      crcOk: crc === crcOgg(pag),
      dados: buf.subarray(pos + 27 + nSeg, fim),
    });
    pos = fim;
  }
  return paginas;
}

test("ÁUDIO: duração de cada pacote Opus pelo 1º byte (TOC)", () => {
  assert.equal(amostrasDoPacote(PACOTE_20MS(1)), 960);
  assert.equal(amostrasDoPacote(PACOTE_2x20MS(1)), 1920);
  assert.equal(amostrasDoPacote(Buffer.from([0x08])), 960); // SILK config 1 = 20 ms
  assert.equal(amostrasDoPacote(Buffer.from([0x83, 0x03])), 3 * 120); // CELT 2,5 ms, 3 quadros
});

for (const clusterDesconhecido of [true, false]) {
  test(`ÁUDIO: WebM → Ogg (cluster com tamanho ${clusterDesconhecido ? "desconhecido" : "conhecido"})`, () => {
    const pacotes = [PACOTE_20MS(1), PACOTE_2x20MS(2), PACOTE_20MS(3), PACOTE_20MS(4), PACOTE_20MS(5)];
    const ogg = webmParaOgg(webmDeTeste(pacotes, { clusterDesconhecido }));
    const paginas = lerOgg(ogg);

    assert.equal(paginas.length, 2 + pacotes.length); // OpusHead + OpusTags + 1 por pacote
    assert.ok(paginas.every((p) => p.crcOk), "CRC certo em todas as páginas");
    assert.deepEqual(paginas.map((p) => p.sequencia), [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(paginas[0].tipo, 0x02); // primeira
    assert.ok(paginas[0].dados.equals(OPUS_HEAD));
    assert.equal(paginas[1].dados.toString("latin1", 0, 8), "OpusTags");
    assert.equal(paginas.at(-1).tipo, 0x04); // última
    // Tempo acumulado: 960, +1920, +960, +960, +960
    assert.deepEqual(paginas.slice(2).map((p) => p.granule), [960, 2880, 3840, 4800, 5760]);
    // O som em si não muda nada
    paginas.slice(2).forEach((p, i) => assert.ok(p.dados.equals(pacotes[i])));
  });
}

test("ÁUDIO: pacote com 255+ bytes usa a tabela de tamanhos certa", () => {
  const grande = Buffer.concat([Buffer.from([0xfc]), Buffer.alloc(509, 7)]); // 510 bytes = 255 + 255 + 0
  const [, , som] = lerOgg(webmParaOgg(webmDeTeste([grande])));
  assert.ok(som.dados.equals(grande));
});

test("ÁUDIO: WebM sem Opus ou vazio é recusado com mensagem clara", () => {
  const semOpus = webmDeTeste([PACOTE_20MS(1)]).toString("latin1").replace("A_OPUS", "A_MPEG") // mesmo tamanho (6 letras), outro codec;
  assert.throws(() => webmParaOgg(Buffer.from(semOpus, "latin1")), /Opus/);
  assert.throws(() => lerWebmOpus(webmDeTeste([])), /vazio/);
  assert.throws(() => webmParaOgg(Buffer.from("isto não é webm")), /WebM|Opus/);
});
