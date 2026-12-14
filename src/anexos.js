// ============================================================
// anexos.js — guardar e ler os ARQUIVOS das mensagens (fotos, áudios, PDFs...).
//
// Onde ficam: na pasta PASTA_ANEXOS (padrão "uploads/"), FORA da pasta public/.
// Assim ninguém abre um arquivo só sabendo o endereço: a única porta é a rota
// /api/anexos/:id, que exige login e confere o setor (LGPD: são dados de saúde).
//
// O nome na pasta é ALEATÓRIO (ex.: "3f2a...9c.jpg"): o nome original (que pode
// ter o nome do paciente) fica só no banco, e ninguém adivinha o arquivo de outro.
// ============================================================
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import { join, resolve, basename } from "node:path";

export const PASTA_ANEXOS = resolve(process.env.PASTA_ANEXOS || "uploads");

// Limite de tamanho: o mesmo da Meta para documentos é 100 MB, mas para fotos é 5 MB
// e para áudio/vídeo 16 MB. Usamos 16 MB para tudo: cabe o que a clínica usa no dia a dia.
export const TAMANHO_MAXIMO = 16 * 1024 * 1024;

// Tipos de arquivo ACEITOS (lista branca: o que não está aqui é recusado).
// mime → [tipo da mensagem, extensão]
const ACEITOS = {
  "image/jpeg": ["IMAGEM", "jpg"],
  "image/png": ["IMAGEM", "png"],
  "image/webp": ["FIGURINHA", "webp"], // no WhatsApp, webp quase sempre é figurinha
  "audio/ogg": ["AUDIO", "ogg"],
  "audio/mpeg": ["AUDIO", "mp3"],
  "audio/mp4": ["AUDIO", "m4a"],
  "audio/aac": ["AUDIO", "aac"],
  "audio/amr": ["AUDIO", "amr"],
  "audio/webm": ["AUDIO", "webm"], // gravado no Chrome; convertemos para ogg antes de enviar
  "video/mp4": ["VIDEO", "mp4"],
  "video/3gpp": ["VIDEO", "3gp"],
  "application/pdf": ["DOCUMENTO", "pdf"],
  "application/msword": ["DOCUMENTO", "doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["DOCUMENTO", "docx"],
  "application/vnd.ms-excel": ["DOCUMENTO", "xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["DOCUMENTO", "xlsx"],
  "text/plain": ["DOCUMENTO", "txt"],
};

// ---------- O arquivo é mesmo do tipo que diz ser? ----------
// O tipo (mime) vem de quem enviou e pode ser mentira: no teste no ar de 14/12, um texto
// qualquer foi aceito como "receita.pdf". Os formatos abaixo sempre começam com os mesmos
// bytes (a "assinatura" do arquivo), então conferimos o começo. Áudio e vídeo ficam de
// fora: o WhatsApp manda variações demais, e o painel não abre esses arquivos como página.
const ASSINATURAS = {
  "image/jpeg": [[0xff, 0xd8, 0xff]],
  "image/png": [[0x89, 0x50, 0x4e, 0x47]], // \x89PNG
  "image/webp": [[0x52, 0x49, 0x46, 0x46]], // RIFF
  "application/pdf": [[0x25, 0x50, 0x44, 0x46]], // %PDF
  "application/msword": [[0xd0, 0xcf, 0x11, 0xe0]], // formato antigo do Office
  "application/vnd.ms-excel": [[0xd0, 0xcf, 0x11, 0xe0]],
  // .docx e .xlsx são arquivos .zip por dentro (começam com "PK")
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [[0x50, 0x4b]],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [[0x50, 0x4b]],
};

// true = o começo do arquivo bate com o tipo (ou é um tipo que não conferimos)
export function conteudoBateComTipo(buffer, mime) {
  const esperadas = ASSINATURAS[mime];
  if (!esperadas) return true;
  // O PDF pode ter alguns bytes "sobrando" antes do %PDF: procuramos no primeiro 1 KB
  if (mime === "application/pdf") return buffer.subarray(0, 1024).includes("%PDF");
  return esperadas.some((bytes) => bytes.every((b, i) => buffer[i] === b));
}

// "audio/ogg; codecs=opus" → "audio/ogg" (tira os detalhes depois do ";")
export function mimeLimpo(mime) {
  return String(mime ?? "").split(";")[0].trim().toLowerCase();
}

// Guarda o arquivo e devolve os campos para salvar na Mensagem.
//   buffer: os bytes do arquivo   mime: o tipo   nome: nome original (opcional)
// Lança um erro com .status = 400/413 se o arquivo não pode ser aceito.
export async function salvarAnexo(buffer, mime, nome) {
  const limpo = mimeLimpo(mime);
  const aceito = ACEITOS[limpo];
  if (!aceito) throw Object.assign(new Error(`Tipo de arquivo não aceito (${limpo || "desconhecido"}).`), { status: 400 });
  if (!buffer?.length) throw Object.assign(new Error("Arquivo vazio."), { status: 400 });
  if (buffer.length > TAMANHO_MAXIMO) {
    throw Object.assign(new Error("Arquivo maior que 16 MB."), { status: 413 });
  }
  if (!conteudoBateComTipo(buffer, limpo)) {
    throw Object.assign(new Error(`O arquivo não é um ${aceito[1].toUpperCase()} de verdade.`), { status: 400 });
  }

  const [tipo, extensao] = aceito;
  const arquivo = `${randomUUID()}.${extensao}`;
  await mkdir(PASTA_ANEXOS, { recursive: true });
  await writeFile(join(PASTA_ANEXOS, arquivo), buffer);
  return {
    tipo,
    anexoArquivo: arquivo,
    anexoMime: limpo,
    // basename: tira qualquer "pasta/../" que venha no nome (segurança)
    anexoNome: nome ? basename(String(nome)).slice(0, 200) : `${tipo.toLowerCase()}.${extensao}`,
    anexoTamanho: buffer.length,
  };
}

// Caminho completo do arquivo na pasta. Recusa nomes que tentem "sair" da pasta.
export function caminhoDoAnexo(arquivo) {
  if (!/^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(String(arquivo))) throw new Error("Nome de anexo inválido.");
  return join(PASTA_ANEXOS, arquivo);
}

// Lê o arquivo do disco e devolve o conteúdo (Buffer). Usado pela rota que abre o anexo no painel.
export function lerAnexo(arquivo) {
  return readFile(caminhoDoAnexo(arquivo));
}

// Usado ao apagar dados de um contato (LGPD): some o arquivo também
export async function apagarAnexo(arquivo) {
  if (!arquivo) return;
  await unlink(caminhoDoAnexo(arquivo)).catch(() => {}); // já não existe: tudo bem
}

// O que a IA "vê" de uma mensagem com anexo (a IA não recebe o arquivo: LGPD)
const DESCRICAO = {
  IMAGEM: "uma foto",
  AUDIO: "um áudio",
  VIDEO: "um vídeo",
  DOCUMENTO: "um documento",
  FIGURINHA: "uma figurinha",
};
// O que a IA "vê" de uma mensagem: o texto, ou uma descrição do arquivo ("[enviou uma foto]").
// A IA NUNCA recebe o arquivo em si (LGPD: fotos e documentos de saúde não saem do servidor).
export function textoParaIA(mensagem) {
  if (!mensagem.tipo || mensagem.tipo === "TEXTO") return mensagem.texto;
  const legenda = mensagem.texto ? ` com a legenda: "${mensagem.texto}"` : "";
  return `[enviou ${DESCRICAO[mensagem.tipo] ?? "um arquivo"}${legenda}]`;
}
