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
// Frases que só são urgência com DUAS partes juntas: "oxigênio" + "acabando".
// (Só "oxigênio" não: "quero trocar o horário da entrega do oxigênio" não é urgente.)
// Vieram do teste no ar de 14/12: "O oxigênio do meu pai está acabando" não virou urgência.
// "acab" pega acabou, acabando, acabar... Febre de 38 ficou de fora: a clínica decide (pergunta 9).
const URGENCIA_COMBINADA = [
  /oxigenio.*(acab|terminando|termin|sem |falt|vazio|nao tem)|(acab|termin|falt|sem ).*oxigenio/,
  /febre (alta|muito alta|de (39|40|41))|\b(39|40|41)([.,]\d)? ?(graus|°|º)/,
];

// Também quem NÃO GOSTOU de falar com a IA ("não quero falar com robô", "você não entende"):
// passa direto para uma atendente.
const PALAVRAS_HUMANO = [
  "atendente", "humano", "falar com uma pessoa", "falar com alguem",
  "robo", "pessoa de verdade", "pessoa real", "nao quero falar com ia", "nao quero ia",
  "voce nao entende", "voce nao esta entendendo", "nao esta me entendendo",
];

// ---------- A IA está "andando em círculos"? ----------
// Compara a resposta nova da IA com as que ela já mandou nesta conversa. Conta quantas
// anteriores são "quase iguais": quase todas as palavras da nova já estavam numa antiga.
// (Palavras de 3 letras ou mais, sem acento: "o", "de", "e" não contam.)
// Com REPETICOES_PARA_PASSAR repetições, o servidor desiste da IA e passa para a fila.
export const REPETICOES_PARA_PASSAR = 2;
const palavrasDe = (texto) => new Set(normalizar(String(texto ?? "")).match(/[a-z0-9]{3,}/g) ?? []);
export function contarRepeticoes(nova, anteriores) {
  const novas = palavrasDe(nova);
  if (novas.size < 3) return 0; // "Certo!" ou "Obrigada" repetidos não contam
  return anteriores.filter((antiga) => {
    const velhas = palavrasDe(antiga);
    const iguais = [...novas].filter((p) => velhas.has(p)).length;
    return iguais / novas.size >= 0.75; // 75% das palavras já estavam lá = repetição
  }).length;
}

// Procura palavras de urgência ("falta de ar") e de pedido de atendente ("quero falar com alguém")
// no texto, sem diferenciar maiúsculas e acentos. É a 2ª camada de segurança, além da IA.
export function detectarSinais(texto) {
  const t = normalizar(texto);
  return {
    urgente: PALAVRAS_URGENCIA.some((p) => t.includes(p)) || URGENCIA_COMBINADA.some((r) => r.test(t)),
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

// ---------- Horário de funcionamento ----------
// Fuso da clínica (todo o Brasil "comercial" usa -03:00 hoje). Configurável no .env.
const FUSO = process.env.FUSO_HORARIO || "America/Sao_Paulo";

// Descobre dia da semana (0=domingo) e "HH:MM" de uma data, NO FUSO DA CLÍNICA
// (o servidor pode estar em outro fuso, por exemplo nos EUA).
export function horaLocal(data = new Date(), fuso = FUSO) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: fuso,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(data);
  // pegar("hour") = acha o pedaço "hora" na data formatada no fuso da clínica
  const pegar = (tipo) => partes.find((p) => p.type === tipo).value;
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dia: dias[pegar("weekday")], hora: `${pegar("hour")}:${pegar("minute")}` };
}

// true = a clínica está aberta agora. Sem horário configurado = sempre aberta.
export function dentroDoHorario(setor, data = new Date(), fuso = FUSO) {
  if (!setor?.horarioInicio || !setor?.horarioFim) return true;
  const { dia, hora } = horaLocal(data, fuso);
  const dias = String(setor.diasAtendimento ?? "")
    .split(",")
    .map((d) => Number(d.trim()));
  // "08:00" <= "14:30" < "18:00" funciona comparando texto, porque o formato é sempre HH:MM
  return dias.includes(dia) && hora >= setor.horarioInicio && hora < setor.horarioFim;
}

export const MENSAGEM_FORA_HORARIO_PADRAO =
  "Nossa equipe está fora do horário de atendimento agora. Sua mensagem ficou registrada e " +
  "vamos responder assim que possível. Em caso de emergência, ligue para o SAMU (192).";

// ---------- Avaliação do atendimento (nota de 1 a 5) ----------
export const PERGUNTA_AVALIACAO =
  "Como você avalia este atendimento? Responda com um número de 1 (ruim) a 5 (ótimo).";
// Profissional de saúde (perfil MEDICO) recebe, junto com o pedido de nota, o link para
// avaliar a clínica no Google. O link fica no .env (GOOGLE_AVALIACAO_LINK); sem link, nada muda.
// Só aceita endereço https (para não mandar qualquer coisa digitada errado ao contato).
export function perguntaDeAvaliacao(perfil, link = process.env.GOOGLE_AVALIACAO_LINK) {
  const endereco = String(link ?? "").trim();
  if (perfil !== "MEDICO" || !/^https:\/\/\S+$/.test(endereco)) return PERGUNTA_AVALIACAO;
  return `${PERGUNTA_AVALIACAO}\n\nSe puder, avalie também a clínica no Google, ajuda muito o nosso trabalho: ${endereco}`;
}
export const AGRADECIMENTO_AVALIACAO = "Obrigado pela sua avaliação! 😊";
export const HORAS_PARA_AVALIAR = 24;

// Lê a nota de uma resposta do contato. Aceita "5", "nota 5", "5 estrelas", "5!",
// "Nota: 4". Qualquer outra coisa ("5 dias", "obrigado", "10") devolve null:
// aí a mensagem segue o fluxo normal (vira uma conversa nova) e a nota é ignorada.
export function lerNotaDaAvaliacao(texto) {
  const t = normalizar(String(texto ?? "")).trim();
  // ^ e $ = a mensagem inteira tem que ser só isso (não pega "tenho 5 perguntas")
  const achou = t.match(/^(?:nota\s*:?\s*)?([1-5])\s*(?:estrelas?)?\s*[.!]*$/);
  return achou ? Number(achou[1]) : null;
}

// ---------- Retorno: o contato voltou a escrever logo depois do encerramento ----------
// Mensagens que são SÓ uma despedida ou um agradecimento ("obrigada!", "ok 👍", "valeu, boa tarde",
// um emoji, uma figurinha) não devem reabrir nada: ficam guardadas na conversa encerrada.
// Qualquer outra coisa ("ok, e o remédio?") vira um retorno de verdade.

// Palavras e frases de cortesia (já sem acento e em minúsculas, como o normalizar devolve).
// A ordem importa: as frases mais compridas vêm antes ("muito obrigada" antes de "obrigada").
const CORTESIAS = [
  "muitissimo obrigad[oa]s?", "muito obrigad[oa]s?", "obrigad[oa]s?", "obrigadinh[oa]", "brigad[oa]s?",
  "obg", "obgd[ao]?", "agradeco", "agradecemos", "grat[oa]", "gratidao", "valeu", "vlw", "thanks",
  "ok", "okay", "oki", "okk", "blz", "beleza", "certo", "certinho", "ta bom", "ta bem", "ta otimo", "ta certo",
  "esta bem", "tudo bem", "tudo certo", "entendi", "entendido", "perfeito", "otimo", "excelente", "show",
  "combinado", "fechado", "de nada", "imagina", "igualmente", "pra voce tambem", "para voce tambem",
  "voce tambem", "vc tambem", "a senhora tambem", "tchau", "tchauzinho", "ate mais", "ate logo",
  "ate amanha", "abraco", "abracos", "bjs", "beijos", "beijo", "deus abencoe", "fica com deus",
  "amem", "por tudo", "pela ajuda", "pela atencao", "de novo", "mais uma vez",
];
// Palavras que, SOZINHAS, podem ser o começo de um pedido novo ("bom dia" → "bom dia, preciso de..."),
// mas que junto de uma cortesia ("obrigada, boa tarde") também são só despedida.
const ENCHIMENTO = [
  "bom dia", "boa tarde", "boa noite", "boa semana", "bom fim de semana", "bom descanso",
  "kk+", "rs+", "ha(ha)+", "he(he)+", "e", "muito", "mto", "mt", "sim", "nao", "ta", "a", "o", "pra", "para",
];
const PADRAO_CORTESIA = new RegExp(`\\b(?:${CORTESIAS.join("|")})\\b`, "g");
const PADRAO_ENCHIMENTO = new RegExp(`\\b(?:${ENCHIMENTO.join("|")})\\b`, "g");

// true = a mensagem é SÓ cortesia (ou só emoji/pontuação). Texto vazio = false (nada a decidir).
//   ehSoCortesia("Muito obrigada! 🙏")       → true
//   ehSoCortesia("ok, e o remédio de amanhã?") → false (tem um pedido junto)
//   ehSoCortesia("bom dia")                   → false (pode ser o começo de um pedido novo)
export function ehSoCortesia(texto) {
  const original = String(texto ?? "").trim();
  if (!original || original.length > 80) return false; // mensagem comprida = tem assunto
  // Tira emojis e pontuação: fica só letra, número e espaço
  const t = normalizar(original).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return true; // era só emoji/pontuação ("👍", "🙏🙏", "!")
  const semCortesia = t.replace(PADRAO_CORTESIA, " ");
  if (semCortesia === t) return false; // não tinha nenhuma cortesia
  return semCortesia.replace(PADRAO_ENCHIMENTO, " ").trim() === "";
}
