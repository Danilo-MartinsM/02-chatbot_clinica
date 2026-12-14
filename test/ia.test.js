// ============================================================
// ia.test.js — a escolha entre o modelo PRINCIPAL e o RESERVA do Gemini.
// Não fala com o Google: usamos um "Gemini de mentira" (a função chamar),
// que faz o que o teste mandar (responder, dar erro 503, demorar demais...).
// E um relógio de mentira (agora), para "pular" 5 minutos sem esperar.
// ============================================================
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chamarComReserva, rearmarDisjuntor, CONFIG_IA } from "../src/ia.js";

const { modelo, modeloReserva, LIMITE_PRINCIPAL_MS, PAUSA_PRINCIPAL_MS, NOVAS_TENTATIVAS } = CONFIG_IA;

beforeEach(rearmarDisjuntor); // cada teste começa com o principal liberado

// Monta um Gemini de mentira. "comportamento" diz o que cada modelo faz.
// Guarda em "chamadas" quais modelos foram chamados, e com qual limite de tempo.
function geminiFalso(comportamento) {
  const chamadas = [];
  const chamar = async (nomeModelo, limiteMs) => {
    chamadas.push([nomeModelo, limiteMs]);
    const acao = comportamento[nomeModelo];
    if (acao === "ok") return { text: `resposta do ${nomeModelo}` };
    if (acao === "503") throw Object.assign(new Error("sobrecarregado"), { status: 503 });
    if (acao === "429") throw Object.assign(new Error("muitos pedidos"), { status: 429 });
    if (acao === "demorou") throw Object.assign(new Error("cancelado"), { name: "AbortError" });
    if (acao === "chave") throw Object.assign(new Error("chave inválida"), { status: 400 });
  };
  return { chamar, chamadas };
}

// Relógio de mentira: começa em 0 e a gente avança quando quiser
function relogio() {
  let ms = 0;
  return { agora: () => ms, avancar: (mais) => (ms += mais) };
}

test("IA: principal funcionando → usa só o principal, com o limite de tempo", async () => {
  const { chamar, chamadas } = geminiFalso({ [modelo]: "ok" });
  const r = await chamarComReserva(chamar);
  assert.equal(r.text, `resposta do ${modelo}`);
  assert.deepEqual(chamadas, [[modelo, LIMITE_PRINCIPAL_MS]]);
});

for (const falha of ["503", "429", "demorou"]) {
  test(`IA: principal com falha "${falha}" → responde pelo reserva`, async () => {
    const { chamar, chamadas } = geminiFalso({ [modelo]: falha, [modeloReserva]: "ok" });
    const r = await chamarComReserva(chamar);
    assert.equal(r.text, `resposta do ${modeloReserva}`);
    assert.deepEqual(chamadas.map(([m]) => m), [modelo, modeloReserva]);
  });
}

test("IA: DISJUNTOR — depois da falha, vai direto ao reserva por 5 min; depois tenta o principal de novo", async () => {
  const { agora, avancar } = relogio();
  const { chamar, chamadas } = geminiFalso({ [modelo]: "503", [modeloReserva]: "ok" });

  await chamarComReserva(chamar, agora); // principal falha → reserva (2 chamadas)
  avancar(60 * 1000); // 1 minuto depois
  await chamarComReserva(chamar, agora); // nem tenta o principal (1 chamada)
  assert.deepEqual(chamadas.map(([m]) => m), [modelo, modeloReserva, modeloReserva]);

  avancar(PAUSA_PRINCIPAL_MS); // passou a pausa
  await chamarComReserva(chamar, agora); // tenta o principal de novo
  assert.equal(chamadas.at(-2)[0], modelo);
});

test("IA: erro que NÃO é passageiro (ex.: chave errada) não tenta o reserva e sobe o erro", async () => {
  const { chamar, chamadas } = geminiFalso({ [modelo]: "chave", [modeloReserva]: "ok" });
  await assert.rejects(() => chamarComReserva(chamar), /chave inválida/);
  assert.deepEqual(chamadas.map(([m]) => m), [modelo]);
});

// "Esperar" de mentira: anota quanto esperaria, mas não espera (o teste fica rápido)
function esperaFalsa() {
  const esperas = [];
  return { esperar: async (ms) => esperas.push(ms), esperas };
}

test("IA: os dois sobrecarregados → espera e tenta de novo (principal, depois reserva) antes de desistir", async () => {
  const { chamar, chamadas } = geminiFalso({ [modelo]: "503", [modeloReserva]: "503" });
  const { esperar, esperas } = esperaFalsa();
  await assert.rejects(() => chamarComReserva(chamar, undefined, esperar), /sobrecarregado/);
  assert.deepEqual(chamadas.map(([m]) => m), [modelo, modeloReserva, modelo, modeloReserva]);
  assert.deepEqual(esperas, NOVAS_TENTATIVAS.map(([, , espera]) => espera));
});

test("IA: os dois sobrecarregados, mas o reserva volta na nova tentativa → responde", async () => {
  let vezesReserva = 0;
  const chamar = async (nomeModelo) => {
    if (nomeModelo === modelo) throw Object.assign(new Error("sobrecarregado"), { status: 503 });
    vezesReserva++;
    if (vezesReserva === 1) throw Object.assign(new Error("sobrecarregado"), { status: 503 });
    return { text: "voltou" };
  };
  const { esperar } = esperaFalsa();
  const r = await chamarComReserva(chamar, undefined, esperar);
  assert.equal(r.text, "voltou");
});

test("IA: se o reserva DEMOROU demais, não insiste (a pessoa já esperou)", async () => {
  const { chamar, chamadas } = geminiFalso({ [modelo]: "503", [modeloReserva]: "demorou" });
  const { esperar, esperas } = esperaFalsa();
  await assert.rejects(() => chamarComReserva(chamar, undefined, esperar), /cancelado/);
  assert.equal(chamadas.length, 2);
  assert.deepEqual(esperas, []);
});

// ---------- Picos de mensagens (teste no ar de 14/12) ----------
// Erro 429 como o Google manda de verdade: com o "tente de novo em X s" no texto
const erro429 = (segundos) =>
  Object.assign(
    new Error(`{"error":{"code":429,"message":"You exceeded your current quota... Please retry in ${segundos}s.","status":"RESOURCE_EXHAUSTED"}}`),
    { status: 429 }
  );

test("IA: lê do erro do Google quanto tempo ele pede para esperar", async () => {
  const { esperaPedidaPeloGoogle } = await import("../src/ia.js");
  assert.equal(esperaPedidaPeloGoogle(erro429("33.598862238")), 33599);
  assert.equal(esperaPedidaPeloGoogle(new Error('..."retryDelay":"17s"...')), 17000);
  assert.equal(esperaPedidaPeloGoogle(new Error("sobrecarregado")), null);
  assert.equal(esperaPedidaPeloGoogle(undefined), null);
});

test("IA: principal pausado e o reserva estoura o limite → tenta o principal (e rearma se ele responder)", async () => {
  const { agora, avancar } = relogio();
  let principalFalha = true;
  const chamadas = [];
  const chamar = async (nomeModelo) => {
    chamadas.push(nomeModelo);
    if (nomeModelo === modelo && principalFalha) throw Object.assign(new Error("sobrecarregado"), { status: 503 });
    if (nomeModelo === modeloReserva && chamadas.length > 2) throw erro429(20);
    return { text: `resposta do ${nomeModelo}` };
  };
  await chamarComReserva(chamar, agora); // principal 503 → reserva ok (principal pausado)
  principalFalha = false;
  avancar(60 * 1000);
  const r = await chamarComReserva(chamar, agora); // reserva 429 → principal (que voltou)
  assert.equal(r.text, `resposta do ${modelo}`);
  assert.deepEqual(chamadas, [modelo, modeloReserva, modeloReserva, modelo]);
  // Disjuntor rearmado: a próxima já vai direto ao principal
  await chamarComReserva(chamar, agora);
  assert.equal(chamadas.at(-1), modelo);
  assert.equal(chamadas.length, 5);
});

test("IA: os dois no limite (429) → espera o tempo que o Google pediu, se for curto", async () => {
  const { chamar } = geminiFalso({ [modelo]: "429", [modeloReserva]: "429" });
  const chamarComTempo = async (nomeModelo, limiteMs) => {
    try {
      return await chamar(nomeModelo, limiteMs);
    } catch (erro) {
      throw erro.status === 429 ? erro429(17.2) : erro;
    }
  };
  const { esperar, esperas } = esperaFalsa();
  await assert.rejects(() => chamarComReserva(chamarComTempo, undefined, esperar));
  assert.deepEqual(esperas, [17200, 17200]); // em vez de 2 s e 4 s
});

test("IA: Google pede espera LONGA demais → não segue (usa as esperas curtas de sempre)", async () => {
  const { ESPERA_MAXIMA_SUGERIDA_MS } = CONFIG_IA;
  const segundos = ESPERA_MAXIMA_SUGERIDA_MS / 1000 + 30;
  const chamar = async () => {
    throw erro429(segundos);
  };
  const { esperar, esperas } = esperaFalsa();
  await assert.rejects(() => chamarComReserva(chamar, undefined, esperar));
  assert.deepEqual(esperas, NOVAS_TENTATIVAS.map(([, , espera]) => espera));
});

test("IA: principal com 429 fica pausado só o tempo que o Google pediu (não 5 min)", async () => {
  const { agora, avancar } = relogio();
  const chamadas = [];
  const chamar = async (nomeModelo) => {
    chamadas.push(nomeModelo);
    if (nomeModelo === modelo && chamadas.length === 1) throw erro429(20);
    return { text: "ok" };
  };
  await chamarComReserva(chamar, agora); // principal 429 (20 s) → reserva
  avancar(21 * 1000);
  await chamarComReserva(chamar, agora); // 21 s depois já tenta o principal
  assert.deepEqual(chamadas, [modelo, modeloReserva, modelo]);
});
