// ============================================================
// regras.test.js — testes das regras "puras" (src/regras.js).
// Não precisam de banco nem de servidor: são os mais rápidos.
//
// Como ler um teste:
//   test("o que deveria acontecer", () => {
//     assert.equal(valorQueVeio, valorEsperado);   ← se for diferente, o teste FALHA
//   });
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectarSinais, juntarDados, converterData, normalizar } from "../src/regras.js";

test("normalizar tira acentos e deixa minúsculo", () => {
  assert.equal(normalizar("Convulsão NÃO"), "convulsao nao");
});

test("URGÊNCIA: frases de risco disparam urgência, mesmo com maiúsculas e acentos", () => {
  const frases = [
    "Meu pai está com FALTA DE AR",
    "ela teve uma convulsão agora",
    "minha mãe desmaiou",
    "ele não está respirando direito",
    "dor no peito forte",
    "está sangrando muito",
  ];
  for (const frase of frases) {
    assert.equal(detectarSinais(frase).urgente, true, `deveria ser urgente: "${frase}"`);
  }
});

test("URGÊNCIA: mensagens comuns NÃO disparam urgência", () => {
  const frases = [
    "oi, boa tarde",
    "queria saber o horário da fisioterapia",
    "minha mãe está respirando bem hoje",
  ];
  for (const frase of frases) {
    assert.equal(detectarSinais(frase).urgente, false, `não deveria ser urgente: "${frase}"`);
  }
});

test("HUMANO: pedir atendente/pessoa é reconhecido", () => {
  for (const frase of ["quero falar com uma pessoa", "ATENDENTE", "me passa para um humano"]) {
    assert.equal(detectarSinais(frase).pediuHumano, true, `deveria pedir humano: "${frase}"`);
  }
  assert.equal(detectarSinais("oi, tudo bem?").pediuHumano, false);
});

test("juntarDados: campo novo vazio NÃO apaga o que já tinha", () => {
  const antigos = { nomeContato: "Ana", carteirinha: "123" };
  const novos = { nomeContato: "", carteirinha: "  456  ", motivo: "curativo" };
  assert.deepEqual(juntarDados(antigos, novos), {
    nomeContato: "Ana", // manteve
    carteirinha: "456", // atualizou (e tirou os espaços)
    motivo: "curativo", // acrescentou
  });
});

test("juntarDados aceita começar sem nada", () => {
  assert.deepEqual(juntarDados(null, { motivo: "x" }), { motivo: "x" });
});

test("converterData: DD/MM/AAAA válida vira data", () => {
  assert.equal(converterData("14/02/1950").toISOString().slice(0, 10), "1950-02-14");
});

test("converterData: formato errado ou data impossível vira null", () => {
  assert.equal(converterData("1950-02-14"), null);
  assert.equal(converterData("sei lá"), null);
  assert.equal(converterData(""), null);
  assert.equal(converterData("31/02/2020"), null); // 31 de fevereiro não existe
});
