// ============================================================
// ids.test.js — ids estranhos e atendimentos que não existem (teste no ar de 14/12).
// Antes: "/api/atendimentos/abc/assumir" dava "Erro interno" (500), e assumir um
// atendimento que não existe dizia "outra pessoa mudou" (409).
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { idValido } from "../src/rotas/id-valido.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

test("IDS: idValido aceita só inteiros positivos que cabem no banco", () => {
  for (const ok of ["1", "42", "2147483647"]) assert.equal(idValido(ok), true, ok);
  for (const ruim of ["abc", "0", "-3", "1.5", "2147483648", "99999999999", "", "1e3"]) {
    assert.equal(idValido(ruim), false, ruim);
  }
});

test("IDS: id de texto ou gigante → 404, nunca 500", async () => {
  const fernanda = await entrar(url, "fernanda");
  const casos = [
    ["PATCH", "/api/atendimentos/abc/assumir"],
    ["GET", "/api/atendimentos/abc"],
    ["GET", "/api/atendimentos/99999999999/mensagens"],
    ["PATCH", "/api/atendimentos/1.5/fechar"],
    ["PATCH", "/api/mensagens/abc"],
    ["GET", "/api/anexos/abc"],
  ];
  for (const [metodo, caminho] of casos) {
    const r = await pedido(url, caminho, { metodo, cookie: fernanda, corpo: metodo === "PATCH" ? {} : undefined });
    assert.equal(r.status, 404, `${metodo} ${caminho}`);
  }
});

test("IDS: assumir/encerrar atendimento que não existe → 404 (e não 409)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const assumir = await pedido(url, "/api/atendimentos/999999/assumir", { metodo: "PATCH", cookie: fernanda });
  assert.equal(assumir.status, 404);
  assert.match(assumir.dados.erro, /não encontrado/);
  const fechar404 = await pedido(url, "/api/atendimentos/999999/fechar", { metodo: "PATCH", cookie: fernanda });
  assert.equal(fechar404.status, 404);
});
