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
import {
  detectarSinais,
  juntarDados,
  converterData,
  normalizar,
  dentroDoHorario,
  horaLocal,
  lerNotaDaAvaliacao,
} from "../src/regras.js";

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
    "O oxigênio do meu pai está acabando",
    "acabou o oxigênio da minha mãe",
    "ele está sem oxigênio em casa",
    "minha avó está com febre alta",
    "febre de 39 desde ontem",
    "está com 39,5 graus de febre",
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
    "queria trocar o horário da entrega do oxigênio",
    "a febre passou, está com 36 graus",
    "minha avó está com febre de 38 graus",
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

// ---------- Horário de funcionamento ----------
const comercial = { horarioInicio: "08:00", horarioFim: "18:00", diasAtendimento: "1,2,3,4,5" };
const SP = "America/Sao_Paulo";
// Datas em UTC; o fuso da clínica (São Paulo) é UTC-3
const segunda9h = new Date("2026-11-30T12:00:00Z"); // segunda, 09:00 em SP
const domingo9h = new Date("2026-11-29T12:00:00Z"); // domingo, 09:00 em SP

test("HORÁRIO: converte para o fuso da clínica (UTC-3)", () => {
  assert.deepEqual(horaLocal(segunda9h, SP), { dia: 1, hora: "09:00" });
});

test("HORÁRIO: sem horário configurado, está sempre aberto", () => {
  assert.equal(dentroDoHorario({ diasAtendimento: "1" }, domingo9h, SP), true);
});

test("HORÁRIO: dia útil no meio do expediente está aberto; domingo está fechado", () => {
  assert.equal(dentroDoHorario(comercial, segunda9h, SP), true);
  assert.equal(dentroDoHorario(comercial, domingo9h, SP), false);
});

test("HORÁRIO: o início vale, o fim não (18:00 já está fechado)", () => {
  assert.equal(dentroDoHorario(comercial, new Date("2026-11-30T11:00:00Z"), SP), true); // 08:00
  assert.equal(dentroDoHorario(comercial, new Date("2026-11-30T21:00:00Z"), SP), false); // 18:00
  assert.equal(dentroDoHorario(comercial, new Date("2026-11-30T10:59:00Z"), SP), false); // 07:59
});

test("AVALIAÇÃO: entende a nota em vários jeitos de escrever, e só de 1 a 5", () => {
  for (const [texto, nota] of [
    ["5", 5], [" 3 ", 3], ["nota 5", 5], ["Nota: 4", 4], ["5 estrelas", 5], ["1 estrela", 1], ["2!", 2],
  ]) {
    assert.equal(lerNotaDaAvaliacao(texto), nota, texto);
  }
  // Fora da regra: vira conversa normal
  for (const texto of ["0", "6", "10", "5 dias", "obrigado", "tenho 5 perguntas", "", null]) {
    assert.equal(lerNotaDaAvaliacao(texto), null, String(texto));
  }
});

test("REPETIÇÃO: conta as mensagens da IA quase iguais à nova; frases curtas não contam", async () => {
  const { contarRepeticoes } = await import("../src/regras.js");
  const pedido = "Para continuarmos, por favor me informe o seu nome, o nome completo do paciente e o número da carteirinha.";
  const anteriores = [
    "Olá! Aqui é a assistente virtual. " + pedido, // a 1ª vem com a saudação na frente
    "Entendi. Qual o plano de saúde?",
    pedido,
  ];
  assert.equal(contarRepeticoes(pedido, anteriores), 2);
  assert.equal(contarRepeticoes("Qual é o endereço do paciente para a entrega?", anteriores), 0);
  assert.equal(contarRepeticoes("Certo!", ["Certo!", "Certo!"]), 0);
});

test("ATENDENTE: quem não quer falar com a IA vai para a fila", async () => {
  const { detectarSinais } = await import("../src/regras.js");
  for (const texto of ["Não quero falar com robô", "você não entende nada", "quero uma pessoa de verdade"]) {
    assert.equal(detectarSinais(texto).pediuHumano, true, texto);
  }
  assert.equal(detectarSinais("Meu pai precisa de fisioterapia").pediuHumano, false);
});

test("CORTESIA: 'obrigada', 'ok 👍' e emoji são só cortesia; pedido junto ou saudação sozinha não", async () => {
  const { ehSoCortesia } = await import("../src/regras.js");
  const cortesias = [
    "Obrigada!", "muito obrigado 🙏", "ok", "Ok 👍", "valeu, boa tarde", "👍", "🙏🙏", "tá bom",
    "Obrigado por tudo, Deus abençoe", "kkk obrigado", "não, obrigado", "ok obrigada a senhora também",
  ];
  for (const texto of cortesias) assert.equal(ehSoCortesia(texto), true, texto);
  const assuntos = [
    "bom dia", "sim", "5", "", "esqueci de falar uma coisa", "ok, e o remédio de amanhã?",
    "obrigada, tenho outra dúvida", "ok, mas ele está com falta de ar",
  ];
  for (const texto of assuntos) assert.equal(ehSoCortesia(texto), false, texto);
});
