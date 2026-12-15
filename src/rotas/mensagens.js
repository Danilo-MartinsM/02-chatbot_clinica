// ============================================================
// rotas/mensagens.js — AÇÕES sobre uma mensagem (como no WhatsApp):
//
//   POST   /api/mensagens/:id/reacao   { emoji }        → reagir ("" tira a reação)
//   PATCH  /api/mensagens/:id          { texto }        → editar (só a sua, até 15 min)
//   DELETE /api/mensagens/:id                           → apagar para todos (só a sua, até 60 h)
//   POST   /api/mensagens/encaminhar   { ids, destinoId } → encaminhar para outra conversa
//
// Responder "citando" fica na rota de enviar (POST /api/atendimentos/:id/mensagens, campo respondeA).
//
// As regras (quem pode o quê) ficam AQUI, no servidor: esconder botão no painel é só conforto.
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { recursos } from "../envio.js";
import {
  reagirComoAtendente,
  editarMensagemDaAtendente,
  apagarMensagemDaAtendente,
  encaminharMensagens,
} from "../conversa.js";
import { conferirIds } from "./id-valido.js";

export const rotasMensagens = Router();
conferirIds(rotasMensagens, "id"); // id que não é número → 404 (veja id-valido.js)

// Os mesmos prazos do WhatsApp
const PRAZO_EDITAR_MS = 15 * 60 * 1000; // 15 minutos
const PRAZO_APAGAR_MS = 60 * 60 * 60 * 1000; // 60 horas (2 dias e meio)

// O que a atendente PODE fazer com uma mensagem (usado aqui e na lista do painel)
export function permissoes(mensagem, atendenteId, agora = Date.now()) {
  const minha = mensagem.remetente === "ATENDENTE" && mensagem.atendenteId === atendenteId;
  const idade = agora - new Date(mensagem.enviadaEm).getTime();
  const viva = !mensagem.apagadaEm && mensagem.remetente !== "SISTEMA";
  return {
    reagir: viva && recursos.reagir,
    responder: viva && recursos.responder,
    editar: viva && minha && recursos.editar && mensagem.tipo === "TEXTO" && idade <= PRAZO_EDITAR_MS,
    apagar: viva && minha && recursos.apagar && idade <= PRAZO_APAGAR_MS,
  };
}

// Busca a mensagem (de uma conversa do MEU setor) e confere se a conversa está COMIGO
// (para mudar algo no WhatsApp do contato, tem que ter assumido)
async function minhaMensagem(req, res) {
  const id = Number(req.params.id);
  const mensagem = Number.isInteger(id)
    ? await prisma.mensagem.findFirst({
        where: { id, atendimento: { setorId: { in: req.atendente.setores } } },
        include: { atendimento: { include: { contato: true, setorEntrada: true } } },
      })
    : null;
  if (!mensagem) {
    res.status(404).json({ erro: "Mensagem não encontrada." });
    return null;
  }
  const a = mensagem.atendimento;
  if (a.status !== "EM_ATENDIMENTO" || a.atendenteId !== req.atendente.id) {
    res.status(403).json({ erro: "Assuma o atendimento para fazer isso." });
    return null;
  }
  return mensagem;
}

// Erros "esperados" (o WhatsApp recusou, por ex.) têm .status; os outros viram 500
function responderErro(res, erro) {
  if (erro.status) return res.status(erro.status).json({ erro: erro.message });
  throw erro;
}

// ---------- Reagir ----------
// \p{Extended_Pictographic} = "é um emoji" (regra do próprio Unicode)
const UM_EMOJI = /^\p{Extended_Pictographic}/u;

// POST /api/mensagens/:id/reacao { emoji } — reage a uma mensagem (emoji vazio = tira a reação)
rotasMensagens.post("/:id/reacao", async (req, res) => {
  const mensagem = await minhaMensagem(req, res);
  if (!mensagem) return;
  const emoji = String(req.body?.emoji ?? "");
  if (emoji && (emoji.length > 16 || !UM_EMOJI.test(emoji))) return res.status(400).json({ erro: "Emoji inválido." });
  if (!permissoes(mensagem, req.atendente.id).reagir) return res.status(403).json({ erro: "Não dá para reagir a esta mensagem." });
  try {
    await reagirComoAtendente(mensagem.atendimento, mensagem, req.atendente, emoji);
    res.json({ ok: true });
  } catch (erro) {
    responderErro(res, erro);
  }
});

// ---------- Editar ----------
rotasMensagens.patch("/:id", async (req, res) => {
  const mensagem = await minhaMensagem(req, res);
  if (!mensagem) return;
  const texto = String(req.body?.texto ?? "").trim();
  if (!texto) return res.status(400).json({ erro: "Mensagem vazia." });
  if (texto.length > 4000) return res.status(400).json({ erro: "Mensagem muito longa." });
  if (!permissoes(mensagem, req.atendente.id).editar) {
    return res.status(403).json({ erro: "Só dá para editar as suas mensagens de texto, até 15 minutos depois de enviar." });
  }
  try {
    await editarMensagemDaAtendente(mensagem.atendimento, mensagem, req.atendente, texto);
    await registrar(req.atendente.id, "editou_mensagem", { atendimentoId: mensagem.atendimentoId });
    res.json({ ok: true });
  } catch (erro) {
    responderErro(res, erro);
  }
});

// ---------- Apagar para todos ----------
rotasMensagens.delete("/:id", async (req, res) => {
  const mensagem = await minhaMensagem(req, res);
  if (!mensagem) return;
  if (!permissoes(mensagem, req.atendente.id).apagar) {
    return res.status(403).json({ erro: "Só dá para apagar as suas mensagens, até 60 horas depois de enviar." });
  }
  try {
    await apagarMensagemDaAtendente(mensagem.atendimento, mensagem);
    await registrar(req.atendente.id, "apagou_mensagem", { atendimentoId: mensagem.atendimentoId });
    res.json({ ok: true });
  } catch (erro) {
    responderErro(res, erro);
  }
});

// ---------- Encaminhar ----------
// ids: as mensagens (de qualquer conversa do meu setor); destinoId: uma conversa que está COMIGO
rotasMensagens.post("/encaminhar", async (req, res) => {
  const ids = [...new Set((req.body?.ids ?? []).map(Number).filter(Number.isInteger))];
  if (!ids.length || ids.length > 20) return res.status(400).json({ erro: "Escolha de 1 a 20 mensagens." });
  const destino = await prisma.atendimento.findFirst({
    where: { id: Number(req.body?.destinoId), setorId: { in: req.atendente.setores } },
    include: { contato: true, setorEntrada: true },
  });
  if (!destino) return res.status(404).json({ erro: "Conversa de destino não encontrada." });
  if (destino.status !== "EM_ATENDIMENTO" || destino.atendenteId !== req.atendente.id) {
    return res.status(403).json({ erro: "Só dá para encaminhar para uma conversa que está com você." });
  }
  if (!recursos.anexos) {
    // Sem envio de arquivos (Twilio): só textos
    const comArquivo = await prisma.mensagem.count({ where: { id: { in: ids }, anexoArquivo: { not: null } } });
    if (comArquivo) return res.status(400).json({ erro: "O WhatsApp ligado não envia arquivos." });
  }
  const mensagens = await prisma.mensagem.findMany({
    where: { id: { in: ids }, apagadaEm: null, remetente: { not: "SISTEMA" }, atendimento: { setorId: { in: req.atendente.setores } } },
    orderBy: { enviadaEm: "asc" }, // na mesma ordem em que foram escritas
  });
  if (mensagens.length !== ids.length) return res.status(400).json({ erro: "Alguma mensagem não pode ser encaminhada." });
  try {
    await encaminharMensagens(mensagens, destino, req.atendente);
    await registrar(req.atendente.id, "encaminhou", { atendimentoId: destino.id, detalhe: `${mensagens.length} mensagem(ns)` });
    res.json({ ok: true, encaminhadas: mensagens.length });
  } catch (erro) {
    responderErro(res, erro);
  }
});
