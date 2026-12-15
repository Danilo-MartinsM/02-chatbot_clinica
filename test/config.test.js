// ============================================================
// config.test.js — a checagem do .env antes de ligar o servidor (src/config.js).
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { conferirConfiguracao, simuladorEstaLigado } from "../src/config.js";

// Uma configuração de produção completa e correta; cada teste estraga uma parte
const producaoBoa = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://x",
  JWT_SEGREDO: "a".repeat(40),
  GEMINI_API_KEY: "chave",
  WHATSAPP_PROVEDOR: "meta",
  WHATSAPP_TOKEN: "token",
  WHATSAPP_APP_SECRET: "segredo",
  WHATSAPP_VERIFY_TOKEN: "verifica",
};

test("CONFIG: produção completa passa sem erros", () => {
  assert.deepEqual(conferirConfiguracao(producaoBoa).erros, []);
});

test("CONFIG: em produção, segredo de login fraco impede de ligar", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, JWT_SEGREDO: "troque-por-um-texto" });
  assert.equal(erros.length, 1);
});

test("CONFIG: em produção, WhatsApp sem a chave secreta da Meta impede de ligar", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, WHATSAPP_APP_SECRET: "" });
  assert.match(erros.join(), /WHATSAPP_APP_SECRET/);
});

test("CONFIG: em desenvolvimento, a mesma falta é só um aviso", () => {
  const { erros, avisos } = conferirConfiguracao({ ...producaoBoa, NODE_ENV: "", WHATSAPP_APP_SECRET: "" });
  assert.deepEqual(erros, []);
  assert.match(avisos.join(), /WHATSAPP_APP_SECRET/);
});

test("CONFIG: provedor de WhatsApp desconhecido é erro", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, WHATSAPP_PROVEDOR: "telegram" });
  assert.match(erros.join(), /WHATSAPP_PROVEDOR/);
});

test("CONFIG: em produção, WhatsApp Web (QR Code) sem a chave de ensaio não liga", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, WHATSAPP_PROVEDOR: "web", WHATSAPP_TESTE_NUMEROS: "5585999999999" });
  assert.match(erros.join(), /WHATSAPP_WEB_SERVIDOR/);
});

test("CONFIG: em produção, WhatsApp Web com WHATSAPP_WEB_SERVIDOR=1 liga com aviso", () => {
  const { erros, avisos } = conferirConfiguracao({
    ...producaoBoa, WHATSAPP_PROVEDOR: "web", WHATSAPP_TESTE_NUMEROS: "5585999999999", WHATSAPP_WEB_SERVIDOR: "1",
  });
  assert.deepEqual(erros, []);
  assert.match(avisos.join(), /ENSAIO/);
});

test("CONFIG: WhatsApp Web no servidor ainda exige os números de teste", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, WHATSAPP_PROVEDOR: "web", WHATSAPP_WEB_SERVIDOR: "1" });
  assert.match(erros.join(), /WHATSAPP_TESTE_NUMEROS/);
});

test("CONFIG: em produção, sem a chave da IA não liga", () => {
  const { erros } = conferirConfiguracao({ ...producaoBoa, GEMINI_API_KEY: "" });
  assert.match(erros.join(), /GEMINI_API_KEY/);
});

// O menu lateral só mostra o item "Simulador" quando o servidor deixa o simulador ligado
test("CONFIG: simulador ligado no desenvolvimento e desligado em produção (a não ser com SIMULADOR=1)", () => {
  assert.equal(simuladorEstaLigado({}), true);
  assert.equal(simuladorEstaLigado({ SIMULADOR: "0" }), false);
  assert.equal(simuladorEstaLigado({ NODE_ENV: "production" }), false);
  assert.equal(simuladorEstaLigado({ NODE_ENV: "production", SIMULADOR: "1" }), true);
});
