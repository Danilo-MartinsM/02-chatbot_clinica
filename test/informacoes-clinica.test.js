// ============================================================
// informacoes-clinica.test.js — as informações fixas da clínica que a IA pode responder
// (config/informacoes-clinica.txt) e as regras novas das instruções (13/12/2026,
// com as respostas da atendente: assuntos mais comuns e o que nunca prometer).
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { montarInstrucoes, lerInformacoesDaClinica } from "../src/ia.js";

test("INFORMAÇÕES: o arquivo é lido sem as linhas de comentário (#)", () => {
  const pasta = mkdtempSync(join(tmpdir(), "info-"));
  const arquivo = join(pasta, "info.txt");
  writeFileSync(arquivo, "# comentário que a IA não vê\r\nEndereço: Rua A, 1.\n  # outro comentário\nHorário: 8h às 18h.\n");
  assert.equal(lerInformacoesDaClinica(arquivo), "Endereço: Rua A, 1.\nHorário: 8h às 18h.");
});

test("INFORMAÇÕES: sem arquivo, segue sem erro (texto vazio)", () => {
  assert.equal(lerInformacoesDaClinica(join(tmpdir(), "nao-existe-mesmo.txt")), "");
});

test("INFORMAÇÕES: entram nas instruções; sem elas, a IA é avisada para não responder", () => {
  const com = montarInstrucoes({}, {}, "Endereço: Rua A, 1.");
  assert.match(com, /INFORMAÇÕES DA CLÍNICA \(você pode responder/);
  assert.match(com, /Endereço: Rua A, 1\./);
  const sem = montarInstrucoes({}, {}, "");
  assert.match(sem, /INFORMAÇÕES DA CLÍNICA: nenhuma cadastrada/);
});

test("INSTRUÇÕES: assuntos mais comuns e o que nunca prometer", () => {
  const texto = montarInstrucoes({}, {}, "");
  for (const trecho of ["FALTA DE MEDICAÇÃO", "FALTA DE ATENDIMENTO", "PEDIR VISITA", "DÚVIDA SOBRE MEDICAÇÃO",
    "ENTREGA DE MATERIAL", "PROFISSIONAL QUE QUER TRABALHAR", "NUNCA PROMETA", "plano de saúde"]) {
    assert.ok(texto.includes(trecho), `faltou "${trecho}" nas instruções`);
  }
});
