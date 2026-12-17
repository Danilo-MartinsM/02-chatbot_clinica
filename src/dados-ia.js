// ============================================================
// dados-ia.js — AS REGRAS de quando a IA pode mexer no cadastro (Contato e Paciente).
//
// Antes (até 17/12), a IA reescrevia o cadastro no fim de cada conversa: se não ouvia o
// endereço daquela vez, apagava o que estava salvo. Agora, para cada campo que a IA ouviu:
//
//   1. Campo VAZIO                         → a IA preenche (e fica "a conferir")
//   2. Mesmo valor que já está salvo        → nada muda (e some a sugestão daquele campo)
//   3. Valor diferente, e o campo foi preenchido pela IA NESTA MESMA conversa e ninguém
//      conferiu ainda                       → a IA corrige (ela mesma tinha entendido errado)
//   4. Valor diferente em qualquer outro caso → NÃO muda o cadastro: vira SUGESTÃO,
//      e a atendente decide na ficha (Usar ou Ignorar)
//
// "Conferido" = uma atendente clicou ✓ ou editou o campo. A IA nunca muda um campo conferido
// (no máximo deixa uma sugestão). A atendente sempre pode editar qualquer campo à mão.
//
// Este arquivo só faz a CONTA (não fala com o banco): recebe o que existe e o que a IA ouviu,
// e devolve o que gravar. Assim dá para testar as regras sem banco (test/dados-ia.test.js).
// ============================================================
import { Prisma } from "@prisma/client";
import { dobrar } from "./trecho.js";

// "Sem sugestões" no banco. (O Prisma não aceita null puro num campo Json: usa DbNull.)
const SEM_SUGESTOES = Prisma.DbNull;

// Os campos que a IA pode preencher em cada tabela
export const CAMPOS_CONTATO = ["nome", "tipo"];
export const CAMPOS_PACIENTE = ["nome", "cpf", "numeroCarteirinha", "plano", "dataNascimento", "endereco"];

// Valor "vazio"? (null, undefined ou texto só com espaços)
function vazio(valor) {
  return valor == null || (typeof valor === "string" && valor.trim() === "");
}

// Deixa dois valores comparáveis: datas viram "AAAA-MM-DD"; textos ficam sem acento, minúsculos
// e com um espaço só entre as palavras. Assim "Rua das Flores, 10" e "rua das  flores, 10"
// contam como o mesmo valor (não vira sugestão à toa).
function paraComparar(valor) {
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return dobrar(String(valor).trim().replace(/\s+/g, " "));
}

export function mesmoValor(a, b) {
  if (vazio(a) || vazio(b)) return vazio(a) && vazio(b);
  return paraComparar(a) === paraComparar(b);
}

// A conta principal.
//   atual:       o registro como está no banco (com conferidos, origemIA e sugestoesIA)
//   ouvido:      { campo: valor } que a IA ouviu nesta conversa (só os campos de "campos")
//   atendimentoId: de qual conversa veio
// Devolve o "data" para o prisma.update (só o que muda) — ou {} se nada mudou.
export function mesclarDadosDaIA({ atual, ouvido, campos, atendimentoId, agora = new Date() }) {
  const conferidos = new Set(atual.conferidos ?? []);
  const origem = { ...(atual.origemIA ?? {}) };
  const sugestoes = { ...(atual.sugestoesIA ?? {}) };
  const data = {};
  let mudouControle = false;

  for (const campo of campos) {
    const novo = ouvido[campo];
    if (vazio(novo)) continue; // a IA não ouviu nada deste campo: não mexe (nunca apaga)
    const salvo = atual[campo];

    if (mesmoValor(salvo, novo)) {
      // Regra 2: igual. Se havia uma sugestão antiga para este campo, ela não faz mais sentido.
      if (sugestoes[campo]) {
        delete sugestoes[campo];
        mudouControle = true;
      }
      continue;
    }

    const podePreencher =
      vazio(salvo) && !conferidos.has(campo); // regra 1 (um campo que a equipe deixou vazio de propósito e conferiu, não)
    const corrigindoASiMesma =
      !conferidos.has(campo) && origem[campo] === atendimentoId; // regra 3

    if (podePreencher || corrigindoASiMesma) {
      data[campo] = novo;
      origem[campo] = atendimentoId;
      delete sugestoes[campo];
      mudouControle = true;
    } else {
      // Regra 4: vira sugestão (a mais recente substitui a anterior do mesmo campo)
      const anterior = sugestoes[campo];
      if (!anterior || !mesmoValor(anterior.valor, novo)) {
        sugestoes[campo] = { valor: novo instanceof Date ? novo.toISOString() : novo, atendimentoId, em: agora.toISOString() };
        mudouControle = true;
      }
    }
  }

  if (mudouControle) {
    data.origemIA = origem;
    data.sugestoesIA = Object.keys(sugestoes).length ? sugestoes : SEM_SUGESTOES;
  }
  return data;
}

// Quando a ATENDENTE edita campos à mão: eles viram conferidos e as sugestões deles somem.
// Devolve os campos de controle para juntar no "data" do update.
export function controleAoEditar(atual, camposEditados) {
  const conferidos = new Set(atual.conferidos ?? []);
  const sugestoes = { ...(atual.sugestoesIA ?? {}) };
  for (const campo of camposEditados) {
    conferidos.add(campo);
    delete sugestoes[campo];
  }
  return { conferidos: [...conferidos], sugestoesIA: Object.keys(sugestoes).length ? sugestoes : SEM_SUGESTOES };
}

// Os campos preenchidos que ninguém conferiu ainda (a ficha mostra "a conferir")
export function camposAConferir(registro, campos) {
  const conferidos = new Set(registro.conferidos ?? []);
  return campos.filter((campo) => !vazio(registro[campo]) && !conferidos.has(campo));
}
