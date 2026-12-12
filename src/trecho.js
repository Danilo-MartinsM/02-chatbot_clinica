// ============================================================
// trecho.js — ajudantes da BUSCA PELO TEXTO DAS MENSAGENS.
//
// A busca não diferencia maiúsculas nem acentos: "joao" acha "João".
// Para isso, "dobramos" os dois textos (tiramos acento e deixamos minúsculo)
// e comparamos os textos dobrados.
//
// O banco faz o mesmo na consulta (veja SQL_SEM_ACENTO em rotas/atendimentos.js):
// os dois lados precisam dobrar do MESMO jeito, senão um acha e o outro não.
// ============================================================

// As letras com acento que aparecem em português (e algumas parecidas), e a letra sem acento.
// É uma lista fixa (e não a extensão "unaccent" do PostgreSQL) para funcionar em qualquer
// servidor de banco, sem precisar de permissão para instalar extensões.
export const COM_ACENTO = "ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ";
export const SEM_ACENTO = "AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn";

// Uma letra → a mesma letra sem acento e minúscula ("É" → "e"). As outras ficam como estão.
function dobrarLetra(letra) {
  const posicao = COM_ACENTO.indexOf(letra);
  return (posicao >= 0 ? SEM_ACENTO[posicao] : letra).toLowerCase();
}

// "Olá, JOÃO" → "ola, joao". Cada letra vira UMA letra: assim a posição de cada
// letra no texto dobrado é a mesma do texto original (importante para recortar o trecho).
export function dobrar(texto) {
  return [...String(texto ?? "")].map(dobrarLetra).join("");
}

// Recorta um pedaço da mensagem em volta do termo encontrado, para mostrar na lista:
//   trechoComTermo("Bom dia, a consulta da Maria é amanhã", "maria")
//   → { antes: "…consulta da ", achado: "Maria", depois: " é amanhã" }
// O painel desenha "achado" dentro de <mark> (amarelinho, como marca-texto).
// "antes"/"depois" = quantas letras mostrar antes e depois do termo. Antes é POUCO de
// propósito: a lista mostra uma linha só, e o termo precisa aparecer antes do "…" do fim.
// Não achou (não deveria acontecer)? Devolve só o começo da mensagem.
export function trechoComTermo(texto, termo, { antes: raioAntes = 16, depois: raioDepois = 60 } = {}) {
  // [...texto] separa por letra de verdade (um emoji conta como 1, e não como 2 pedaços)
  const letras = [...String(texto ?? "").replace(/\s+/g, " ").trim()];
  const procurado = [...dobrar(termo.trim())];
  const dobrado = letras.map(dobrarLetra);

  let inicio = -1;
  for (let i = 0; i + procurado.length <= dobrado.length; i++) {
    if (procurado.every((letra, j) => dobrado[i + j] === letra)) {
      inicio = i;
      break;
    }
  }
  if (inicio < 0 || procurado.length === 0) {
    const tamanho = raioAntes + raioDepois;
    return { antes: letras.slice(0, tamanho).join(""), achado: "", depois: letras.length > tamanho ? "…" : "" };
  }
  const fim = inicio + procurado.length;
  const de = Math.max(0, inicio - raioAntes);
  const ate = Math.min(letras.length, fim + raioDepois);
  return {
    antes: (de > 0 ? "…" : "") + letras.slice(de, inicio).join(""),
    achado: letras.slice(inicio, fim).join(""), // do jeito que está escrito na mensagem (com acento)
    depois: letras.slice(fim, ate).join("") + (ate < letras.length ? "…" : ""),
  };
}

// Prepara o termo para o LIKE/ILIKE do banco: dobra e "escapa" os caracteres especiais
// (% = qualquer coisa, _ = uma letra qualquer). Sem isso, buscar "50%" acharia "50 reais"
// também. O caractere de escape é o "!" (a consulta diz ESCAPE '!'), então o próprio "!"
// também é escapado. O resultado vai entre % ... % (= "contém").
export function padraoParaLike(termo) {
  return `%${dobrar(termo.trim()).replace(/[!%_]/g, (c) => "!" + c)}%`;
}
