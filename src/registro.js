// ============================================================
// registro.js — LGPD: registro de acesso ("quem fez o quê, e quando").
//
// Guardamos só a AÇÃO (ex.: "abriu a conversa 12"), nunca o conteúdo da
// conversa. Serve para responder perguntas como "quem viu os dados
// deste paciente?" ou "quem apagou este contato?".
// ============================================================
import { prisma } from "./db.js";

// O painel recarrega a conversa toda vez que chega mensagem. Para o registro não
// virar uma enxurrada, "abriu a conversa" só é gravado de novo depois de 30 minutos.
const ultimaVisualizacao = new Map();
const INTERVALO_VISUALIZACAO_MS = 30 * 60 * 1000;

// Registra que a atendente ABRIU uma conversa. Para não encher o registro quando ela abre
// a mesma conversa várias vezes seguidas, só anota de novo depois de 30 min (INTERVALO_VISUALIZACAO_MS).
export function registrarVisualizacao(atendenteId, atendimentoId) {
  const chave = `${atendenteId}:${atendimentoId}`;
  const ultima = ultimaVisualizacao.get(chave) ?? 0;
  if (Date.now() - ultima < INTERVALO_VISUALIZACAO_MS) return;
  ultimaVisualizacao.set(chave, Date.now());
  return registrar(atendenteId, "abriu_conversa", { atendimentoId });
}

// Nunca deixa um erro no registro derrubar a ação principal (por isso o catch)
export function registrar(atendenteId, acao, { atendimentoId, detalhe } = {}) {
  return prisma.registroAcesso
    .create({ data: { atendenteId, acao, atendimentoId, detalhe } })
    .catch((erro) => console.error("Falha ao gravar registro de acesso:", erro.message));
}
