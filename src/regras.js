// ============================================================
// regras.js — regras "puras" da triagem.
// "Pura" = só recebe dados e devolve um resultado: não mexe no banco,
// não chama a IA, não manda mensagem. Por isso é fácil de TESTAR
// (veja test/regras.test.js).
// ============================================================

// \u0300-\u036f = os acentos "soltos" que o normalize("NFD") separa das letras.
// Tira acentos e deixa minúsculo: "Convulsão" → "convulsao"
export function normalizar(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Rede de segurança: palavras que SEMPRE disparam urgência ou "quero humano",
// mesmo que a IA não perceba.
const PALAVRAS_URGENCIA = [
  "falta de ar", "nao consegue respirar", "nao esta respirando", "dor no peito",
  "desmai", "convuls", "sangramento", "sangrando", "inconsciente", "nao acorda",
  "engasg", "avc", "infarto", "parada cardiaca",
];
const PALAVRAS_HUMANO = ["atendente", "humano", "falar com uma pessoa", "falar com alguem"];

export function detectarSinais(texto) {
  const t = normalizar(texto);
  return {
    urgente: PALAVRAS_URGENCIA.some((p) => t.includes(p)),
    pediuHumano: PALAVRAS_HUMANO.some((p) => t.includes(p)),
  };
}

// Junta os dados antigos com os novos. Um campo novo VAZIO não apaga o antigo.
export function juntarDados(antigos, novos) {
  const resultado = { ...(antigos ?? {}) };
  for (const [campo, valor] of Object.entries(novos ?? {})) {
    if (typeof valor === "string" && valor.trim() !== "") resultado[campo] = valor.trim();
  }
  return resultado;
}

// "14/02/1950" → objeto Date (ou null se vier num formato estranho)
export function converterData(texto) {
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto ?? "");
  if (!partes) return null;
  const [, dia, mes, ano] = partes;
  const data = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  // O JavaScript "conserta" datas impossíveis sem avisar: 31/02 vira 02/03.
  // Então conferimos se o dia e o mês continuam os mesmos que a pessoa digitou.
  const mesmaData =
    data.getUTCDate() === Number(dia) && data.getUTCMonth() === Number(mes) - 1;
  return mesmaData ? data : null;
}
