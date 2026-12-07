// ============================================================
// perfil.test.js — QUEM está escrevendo: familiar, paciente ou profissional de saúde.
// A IA em si (o Gemini) não roda nos testes; aqui conferimos as partes do NOSSO código:
//   - o perfil já descoberto volta para a IA a cada mensagem (para ela não mudar de ideia)
//   - o que fica escrito na ligação Contato ↔ Paciente quando não há parentesco
// Para medir se a IA acerta o perfil de verdade, use: npm run ia:avaliar-perfis
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarInstrucoes } from "../src/ia.js";
import { ligacaoSemParentesco } from "../src/conversa.js";

test("perfil: as instruções levam o perfil já identificado, o nome do WhatsApp e os dados", () => {
  const texto = montarInstrucoes({ nomeContato: "Carla" }, { perfil: "MEDICO", nomePerfil: "Dra Carla" });
  assert.match(texto, /PERFIL JÁ IDENTIFICADO: MEDICO/);
  assert.match(texto, /NOME NO PERFIL DO WHATSAPP: Dra Carla/);
  assert.match(texto, /"nomeContato":"Carla"/);
});

test("perfil: sem perfil ainda, a IA é avisada que não foi identificado", () => {
  const texto = montarInstrucoes(null);
  assert.match(texto, /PERFIL JÁ IDENTIFICADO: \(ainda não identificado\)/);
  assert.match(texto, /NOME NO PERFIL DO WHATSAPP: \(não informado\)/);
});

test("perfil: ligação do profissional com o paciente usa a profissão", () => {
  assert.equal(ligacaoSemParentesco("MEDICO", { profissao: "fisioterapeuta" }), "fisioterapeuta");
  assert.equal(ligacaoSemParentesco("MEDICO", {}), "profissional de saúde");
  assert.equal(ligacaoSemParentesco("PACIENTE", {}), "o próprio paciente");
  assert.equal(ligacaoSemParentesco("FAMILIAR", {}), null);
});
