// ============================================================
// ficha-ia.js — a IA SUGERE remédios, alergias e cuidados que ouviu na conversa.
//
// Regra (Danilo, 18/12): a IA NUNCA grava na ficha do paciente. Ela só deixa SUGESTÕES
// (PacienteItem com situação SUGERIDO), com a frase da conversa em que se baseou. A ficha
// mostra "💡 A IA ouviu: Losartana 50 mg" e a equipe clica em Adicionar (pode corrigir antes)
// ou Ignorar. Erro de dose é perigoso: por isso nada entra sozinho.
//
// Para não encher a ficha de repetições, NÃO sugere de novo quando já existe um item do mesmo
// tipo com o mesmo nome e a mesma dose — em qualquer situação: em uso, suspenso, já sugerido
// ou IGNORADO (a equipe já disse "não").
// Chamado em conversa.js → atualizarResumo (ao encerrar a conversa e no botão Atualizar).
// ============================================================
import { prisma } from "./db.js";
import { mesmoValor } from "./dados-ia.js";

const MAXIMO_POR_CONVERSA = 10; // segurança: uma resposta estranha da IA não enche a ficha
const corta = (valor, maximo) => (typeof valor === "string" && valor.trim() ? valor.trim().slice(0, maximo) : null);

// ouvido: { remedios: [{ nome, dose, comoUsar, trecho }], alergias: [{ nome, trecho }],
//           cuidados: [{ nome, detalhe, trecho }] }   (o formato que a IA devolve, ia.js)
// Devolve quantas sugestões novas criou.
export async function registrarSugestoesClinicas(pacienteId, atendimentoId, ouvido = {}) {
  const novos = [
    ...(ouvido.remedios ?? []).map((r) => ({ tipo: "REMEDIO", nome: r?.nome, dose: r?.dose, comoUsar: r?.comoUsar, trecho: r?.trecho })),
    ...(ouvido.alergias ?? []).map((a) => ({ tipo: "ALERGIA", nome: a?.nome, trecho: a?.trecho })),
    ...(ouvido.cuidados ?? []).map((c) => ({ tipo: "CUIDADO", nome: c?.nome, dose: c?.detalhe, trecho: c?.trecho })),
  ]
    .map((i) => ({ ...i, nome: corta(i.nome, 120), dose: corta(i.dose, 80), comoUsar: corta(i.comoUsar, 200), trecho: corta(i.trecho, 300) }))
    .filter((i) => i.nome)
    .slice(0, MAXIMO_POR_CONVERSA);
  if (!novos.length) return 0;

  const existentes = await prisma.pacienteItem.findMany({ where: { pacienteId } });
  let criados = 0;
  for (const novo of novos) {
    const repetido = existentes.some(
      (e) => e.tipo === novo.tipo && mesmoValor(e.nome, novo.nome) && mesmoValor(e.dose ?? "", novo.dose ?? "")
    );
    if (repetido) continue;
    const item = await prisma.pacienteItem.create({
      data: {
        pacienteId, atendimentoId, tipo: novo.tipo, situacao: "SUGERIDO",
        nome: novo.nome, dose: novo.dose, comoUsar: novo.comoUsar, trechoIA: novo.trecho,
      },
    });
    existentes.push(item); // a mesma conversa não sugere duas vezes a mesma coisa
    criados++;
  }
  return criados;
}
