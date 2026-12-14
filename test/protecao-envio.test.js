// ============================================================
// protecao-envio.test.js — o "porteiro" que protege o número no modo Baileys
// (src/protecao-envio.js): limite por minuto, "digitando..." e urgência sem espera.
// O relógio é de mentira: "esperar" só avança o relógio, sem esperar de verdade.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { criarProtetor, tempoDigitando, lerConfigProtecao, PADRAO } from "../src/protecao-envio.js";
import { criarClienteBaileys } from "../src/baileys-cliente.js";

// Relógio falso: agora() devolve o tempo atual; esperar(ms) avança o relógio
function relogioFalso() {
  let tempo = 0;
  const esperas = [];
  return {
    agora: () => tempo,
    esperar: async (ms) => { esperas.push(ms); tempo += ms; },
    esperas,
  };
}
const meio = () => 0.5; // "aleatório" fixo: sem variação (100%)

test("PROTEÇÃO: 'digitando...' cresce com o tamanho do texto e tem teto", () => {
  const curto = tempoDigitando("Oi!", { automatica: true, aleatorio: meio });
  const medio = tempoDigitando("x".repeat(100), { automatica: true, aleatorio: meio });
  const enorme = tempoDigitando("x".repeat(5000), { automatica: true, aleatorio: meio });
  assert.equal(curto, PADRAO.digitandoMinimoMs + 3 * PADRAO.digitandoPorLetraMs);
  assert.ok(medio > curto);
  assert.equal(enorme, PADRAO.digitandoMaximoMs);
});

test("PROTEÇÃO: atendente e urgência não esperam 'digitando...'", () => {
  assert.equal(tempoDigitando("Olá, sou a Ana", { automatica: false }), 0);
  assert.equal(tempoDigitando("Ligue 192 agora", { automatica: true, urgente: true }), 0);
});

test("PROTEÇÃO: variação de ±15% para não ficar sempre igual", () => {
  const texto = "x".repeat(50);
  const base = PADRAO.digitandoMinimoMs + 50 * PADRAO.digitandoPorLetraMs;
  assert.equal(tempoDigitando(texto, { automatica: true, aleatorio: () => 0 }), Math.round(base * 0.85));
  assert.equal(tempoDigitando(texto, { automatica: true, aleatorio: () => 1 }), Math.round(base * 1.15));
});

test("PROTEÇÃO: resposta automática mostra 'digitando...', espera e depois manda", async () => {
  const relogio = relogioFalso();
  const protetor = criarProtetor({ ...relogio, aleatorio: meio });
  const passos = [];
  const r = await protetor.enviar("a", { texto: "Oi!", automatica: true }, {
    digitando: (estado) => passos.push(estado),
    mandar: () => { passos.push(`mandou em ${relogio.agora()}`); return "ok"; },
  });
  assert.equal(r, "ok");
  const ms = PADRAO.digitandoMinimoMs + 3 * PADRAO.digitandoPorLetraMs;
  assert.deepEqual(passos, ["composing", "paused", `mandou em ${ms}`]);
});

test("PROTEÇÃO: áudio mostra 'gravando áudio...' em vez de 'digitando...'", async () => {
  const protetor = criarProtetor({ ...relogioFalso(), aleatorio: meio });
  const estados = [];
  await protetor.enviar("a", { texto: "", automatica: true, audio: true }, { digitando: (e) => estados.push(e), mandar: () => {} });
  assert.deepEqual(estados, ["recording", "paused"]);
});

test("PROTEÇÃO: se o aviso de 'digitando...' falhar, a mensagem sai assim mesmo", async () => {
  const protetor = criarProtetor({ ...relogioFalso(), aleatorio: meio });
  const r = await protetor.enviar("a", { texto: "Oi", automatica: true }, {
    digitando: async () => { throw new Error("sem internet"); },
    mandar: () => "saiu",
  });
  assert.equal(r, "saiu");
});

test("PROTEÇÃO: passou do limite por minuto, a próxima espera a vez (e não se perde)", async () => {
  const relogio = relogioFalso();
  const protetor = criarProtetor({ ...relogio, config: { ...PADRAO, maxPorMinuto: 3 } });
  const horarios = [];
  for (let i = 0; i < 4; i++) {
    await protetor.enviar(`contato${i}`, { texto: "oi" }, { mandar: () => horarios.push(relogio.agora()) });
  }
  // As 3 primeiras saem na hora; a 4ª espera a 1ª "vencer" (60 s depois)
  assert.deepEqual(horarios, [0, 0, 0, 60_000]);
});

test("PROTEÇÃO: urgência não fica presa no limite por minuto", async () => {
  const relogio = relogioFalso();
  const protetor = criarProtetor({ ...relogio, config: { ...PADRAO, maxPorMinuto: 2 } });
  const horarios = [];
  const mandar = () => horarios.push(relogio.agora());
  await protetor.enviar("a", { texto: "1" }, { mandar });
  await protetor.enviar("b", { texto: "2" }, { mandar });
  await protetor.enviar("c", { texto: "SAMU 192", automatica: true, urgente: true }, { mandar });
  assert.deepEqual(horarios, [0, 0, 0]);
  assert.deepEqual(relogio.esperas, []); // nem "digitando...", nem fila
});

test("PROTEÇÃO: para o MESMO contato, as mensagens saem na ordem pedida", async () => {
  // Relógio de verdade, mas com esperas curtinhas: a 1ª "digita" mais tempo que a 2ª
  const protetor = criarProtetor({ esperar: (ms) => new Promise((r) => setTimeout(r, ms / 100)), aleatorio: meio });
  const ordem = [];
  await Promise.all([
    protetor.enviar("a", { texto: "x".repeat(150), automatica: true }, { mandar: () => ordem.push("primeira") }),
    protetor.enviar("a", { texto: "oi" }, { mandar: () => ordem.push("segunda") }),
  ]);
  assert.deepEqual(ordem, ["primeira", "segunda"]);
});

test("PROTEÇÃO: um erro ao mandar não trava a fila do contato", async () => {
  const protetor = criarProtetor({ ...relogioFalso() });
  await assert.rejects(protetor.enviar("a", { texto: "1" }, { mandar: () => { throw new Error("caiu"); } }), /caiu/);
  assert.equal(await protetor.enviar("a", { texto: "2" }, { mandar: () => "ok" }), "ok");
});

test("PROTEÇÃO: valores do .env (vazio ou inválido usa o padrão)", () => {
  assert.deepEqual(lerConfigProtecao({}), PADRAO);
  assert.equal(lerConfigProtecao({ WHATSAPP_WEB_MAX_POR_MINUTO: "10" }).maxPorMinuto, 10);
  assert.equal(lerConfigProtecao({ WHATSAPP_WEB_MAX_POR_MINUTO: "abc" }).maxPorMinuto, PADRAO.maxPorMinuto);
  assert.equal(lerConfigProtecao({ WHATSAPP_WEB_MAX_POR_MINUTO: "0" }).maxPorMinuto, PADRAO.maxPorMinuto);
  // Teto 0 desliga o "digitando..."
  const semDigitar = lerConfigProtecao({ WHATSAPP_WEB_DIGITANDO_MAX_MS: "0" });
  assert.equal(tempoDigitando("Olá, tudo bem?", { automatica: true, aleatorio: meio }, semDigitar), 0);
});

test("PROTEÇÃO + BAILEYS: resposta da IA manda 'digitando...' para o contato antes do texto", async () => {
  const presencas = [];
  const enviadas = [];
  const sock = {
    ev: new EventEmitter(),
    user: { id: "558599990000:7@s.whatsapp.net" },
    sendPresenceUpdate: async (estado, jid) => presencas.push([estado, jid]),
    sendMessage: async (jid, conteudo) => { enviadas.push({ jid, conteudo, presencasAntes: presencas.length }); return { key: { id: "ENV1" } }; },
    end: () => {},
  };
  const baileys = {
    DisconnectReason: {},
    useMultiFileAuthState: async () => ({ state: { creds: { registered: true } }, saveCreds: () => {} }),
    default: () => sock,
  };
  const protetor = criarProtetor({ ...relogioFalso(), aleatorio: meio });
  const client = criarClienteBaileys({ baileys, pastaSessao: "x", protetor });
  await client.initialize();
  await client.sendMessage("558581234567@c.us", "Olá! Como posso ajudar?", { automatica: true });
  const jid = "558581234567@s.whatsapp.net";
  assert.deepEqual(presencas, [["composing", jid], ["paused", jid]]);
  assert.equal(enviadas[0].presencasAntes, 2); // o texto saiu DEPOIS do "digitando..."
  assert.deepEqual(enviadas[0].conteudo, { text: "Olá! Como posso ajudar?" });

  // Mensagem da atendente: sem "digitando..."
  await client.sendMessage("558581234567@c.us", "*Ana:* Oi!");
  assert.equal(presencas.length, 2);
});
