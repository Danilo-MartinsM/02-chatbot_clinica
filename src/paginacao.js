// ============================================================
// paginacao.js — a conta das PÁGINAS de uma lista longa, num lugar só.
// Usado pela lista de contas e pelo registro de acesso (rotas/admin.js).
//
// Exemplo: 23 itens, 10 por página, pediu a página 3
//   → { pagina: 3, totalPaginas: 3, skip: 20, take: 10 }
//   (skip = "pule os 20 primeiros"; take = "pegue 10")
// ============================================================

export function calcularPagina(paginaPedida, total, porPagina) {
  const totalPaginas = Math.max(Math.ceil(total / porPagina), 1); // lista vazia = 1 página
  // Nunca menor que 1 nem maior que a última. Number("abc") = NaN → vira 1.
  // (ex.: estava na página 3 e uma conta sumiu: mostra a última que existe)
  const pagina = Math.min(Math.max(Number(paginaPedida) || 1, 1), totalPaginas);
  return { pagina, totalPaginas, skip: (pagina - 1) * porPagina, take: porPagina };
}
