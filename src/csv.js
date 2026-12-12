// ============================================================
// csv.js — monta planilhas CSV que o Excel (em português) abre direito.
//
// Três cuidados:
//   1. separador ";" (o Excel brasileiro usa a vírgula para os decimais: 4,5)
//   2. começa com o "BOM" (﻿), um caractere invisível que avisa o Excel
//      que o arquivo é UTF-8 (sem ele, "Avaliação" vira "AvaliaÃ§Ã£o")
//   3. texto que começa com = + - @ vira fórmula no Excel. Um nome de etiqueta como
//      "=HIPERLINK(...)" seria executado ao abrir: colocamos um ' na frente para
//      ele aparecer como texto (é a recomendação da OWASP para "CSV injection").
// ============================================================

export const BOM = "﻿";

// Um valor → o texto de uma célula
export function celula(valor) {
  if (valor == null) return "";
  // Número: vírgula nos decimais (4.5 → "4,5"), como o Excel brasileiro espera
  if (typeof valor === "number") return Number.isFinite(valor) ? String(valor).replace(".", ",") : "";
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  // Tem ; aspas ou quebra de linha? Vai entre aspas (e as aspas de dentro dobram: " → "")
  if (/[;"\r\n]/.test(texto)) texto = `"${texto.replaceAll('"', '""')}"`;
  return texto;
}

// Uma lista de linhas (cada linha = lista de valores) → o arquivo inteiro.
// "\r\n" no fim de cada linha: é o "enter" que o Excel do Windows espera.
export function montarCsv(linhas) {
  return BOM + linhas.map((linha) => linha.map(celula).join(";")).join("\r\n") + "\r\n";
}

// "Central de Atendimento" → "central-de-atendimento" (para o nome do arquivo)
export function paraNomeDeArquivo(texto) {
  return (
    String(texto)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "setor"
  );
}
