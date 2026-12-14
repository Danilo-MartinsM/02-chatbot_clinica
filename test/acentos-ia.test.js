// ============================================================
// acentos-ia.test.js — a IA às vezes devolve acentos como códigos
// ("Ol%u00e1" em vez de "Olá"). Aqui conferimos que o servidor conserta.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { consertarAcentos, lerJsonDaIA } from "../src/ia.js";

test("troca %uXXXX pela letra (o caso do print de 14/12)", () => {
  const veio = "Ol%u00e1, Daniel! Voc%u00ea est%u00e1 falando como o pr%u00f3prio paciente ou como profissional de sa%u00fade? E qual %u00e9 o motivo?";
  assert.equal(
    consertarAcentos(veio),
    "Olá, Daniel! Você está falando como o próprio paciente ou como profissional de saúde? E qual é o motivo?",
  );
});

test("troca \\uXXXX que sobrou como texto (barra invertida literal)", () => {
  assert.equal(consertarAcentos("Ol\\u00e1, tudo bem? Cora\\u00e7\\u00e3o"), "Olá, tudo bem? Coração");
});

test("texto normal, com acentos e com %, não muda", () => {
  const normal = "Olá! Desconto de 10% u na próxima. 100%useful? Não.";
  assert.equal(consertarAcentos(normal), normal);
});

test("lerJsonDaIA conserta todos os textos do JSON e mantém o resto", () => {
  const json = JSON.stringify({
    resposta: "Voc%u00ea est%u00e1 bem?",
    urgente: false,
    perfil: "FAMILIAR",
    resumo: "Familiar pediu visita m%u00e9dica",
    dados: { nome: "Jo%u00e3o", endereco: null, lista: ["S%u00e3o Paulo"] },
  });
  assert.deepEqual(lerJsonDaIA(json), {
    resposta: "Você está bem?",
    urgente: false,
    perfil: "FAMILIAR",
    resumo: "Familiar pediu visita médica",
    dados: { nome: "João", endereco: null, lista: ["São Paulo"] },
  });
});
