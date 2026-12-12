// ============================================================
// clinica.test.js — nome e logo da clínica (GET /api/clinica).
// A rota é pública (a tela de login usa), e o nome vem do .env (CLINICA_NOME).
// ============================================================
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ligarServidor, pedido, prisma } from "./ajuda.js";
import { dadosDaClinica } from "../src/clinica.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});

test("CLÍNICA: a rota responde sem login, com o nome e o logo", async () => {
  const r = await pedido(url, "/api/clinica");
  assert.equal(r.status, 200);
  assert.equal(typeof r.dados.nome, "string");
  assert.ok(r.dados.nome.length > 0);
  assert.ok(r.dados.logo === null || r.dados.logo.startsWith("/logo."));
});

test("CLÍNICA: sem CLINICA_NOME o nome é 'Atendimento'; com ele, o nome configurado", () => {
  const semArquivo = () => false; // finge que não existe nenhum logo na pasta
  assert.deepEqual(dadosDaClinica({}, semArquivo), { nome: "Atendimento", logo: null });
  assert.deepEqual(dadosDaClinica({ CLINICA_NOME: "  " }, semArquivo).nome, "Atendimento");
  assert.equal(dadosDaClinica({ CLINICA_NOME: "Clínica Exemplo" }, semArquivo).nome, "Clínica Exemplo");
});

test("CLÍNICA: o logo SVG tem preferência sobre o PNG", () => {
  const soPng = (caminho) => caminho === "public/logo.png";
  const osDois = () => true;
  assert.equal(dadosDaClinica({}, soPng).logo, "/logo.png");
  assert.equal(dadosDaClinica({}, osDois).logo, "/logo.svg");
});
