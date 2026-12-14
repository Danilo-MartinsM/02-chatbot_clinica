// ============================================================
// id-valido.js — barra ids estranhos nas rotas ("/api/atendimentos/abc/assumir").
// No teste no ar de 14/12, um id de texto chegava até o banco e voltava
// "Erro interno" (500). Agora o pedido para aqui mesmo, com "não encontrado" (404).
// O banco guarda os ids como "Int" do PostgreSQL: de 1 até 2147483647.
// ============================================================
const MAIOR_ID = 2_147_483_647;

// true = é um número inteiro positivo que cabe no banco ("12" sim; "abc", "1.5", "-3" não)
export function idValido(valor) {
  return /^\d{1,10}$/.test(String(valor)) && Number(valor) >= 1 && Number(valor) <= MAIOR_ID;
}

// Liga a conferência num Router para os parâmetros que ele usa (":id", ":etiquetaId"...).
// router.param = "toda rota deste Router que tiver esse parâmetro passa por aqui antes"
export function conferirIds(router, ...nomes) {
  for (const nome of nomes) {
    router.param(nome, (req, res, next, valor) => {
      if (!idValido(valor)) return res.status(404).json({ erro: "Não encontrado." });
      next();
    });
  }
  return router;
}
