// ============================================================
// rotas/configuracoes.js — respostas rápidas e horário de funcionamento.
//
//   Para TODAS as atendentes (login):
//     GET    /api/respostas-rapidas             → lista para usar no painel
//   Só ADMIN:
//     POST   /api/admin/respostas-rapidas       → cria  { titulo, texto }
//     DELETE /api/admin/respostas-rapidas/:id   → apaga
//     GET    /api/admin/horario                 → horário do setor
//     PUT    /api/admin/horario                 → muda { horarioInicio, horarioFim, diasAtendimento, mensagemForaHorario }
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { MENSAGEM_FORA_HORARIO_PADRAO } from "../regras.js";
import { conferirIds } from "./id-valido.js";

// ---------- Leitura (todas as atendentes) ----------
export const rotasRespostas = Router();

// GET /api/respostas-rapidas — as respostas prontas dos MEUS setores (qualquer atendente lê).
// Cada uma vem com o setorId: o painel mostra só as do setor da conversa aberta.
rotasRespostas.get("/", async (req, res) => {
  const lista = await prisma.respostaRapida.findMany({
    where: { setorId: { in: req.atendente.setores } },
    orderBy: { titulo: "asc" },
  });
  res.json(lista.map(({ id, titulo, texto, setorId }) => ({ id, titulo, texto, setorId })));
});

// ---------- Administração ----------
export const rotasConfiguracoesAdmin = Router();
conferirIds(rotasConfiguracoesAdmin, "id"); // id que não é número → 404 (veja id-valido.js)

// POST /api/admin/respostas-rapidas { titulo, texto } — o admin cria uma resposta pronta
rotasConfiguracoesAdmin.post("/respostas-rapidas", async (req, res) => {
  const titulo = String(req.body?.titulo ?? "").trim();
  const texto = String(req.body?.texto ?? "").trim();
  if (!titulo || titulo.length > 40) return res.status(400).json({ erro: "Título: de 1 a 40 caracteres." });
  if (!texto || texto.length > 2000) return res.status(400).json({ erro: "Texto: de 1 a 2000 caracteres." });

  const nova = await prisma.respostaRapida.create({
    data: { titulo, texto, setorId: req.atendente.setorId },
  });
  await registrar(req.atendente.id, "criou_resposta_rapida", { detalhe: titulo });
  res.status(201).json({ id: nova.id, titulo, texto });
});

// DELETE /api/admin/respostas-rapidas/:id
rotasConfiguracoesAdmin.delete("/respostas-rapidas/:id", async (req, res) => {
  // deleteMany com o setor no where: só apaga se for do MEU setor
  const { count } = await prisma.respostaRapida.deleteMany({
    where: { id: Number(req.params.id), setorId: req.atendente.setorId },
  });
  if (!count) return res.status(404).json({ erro: "Resposta não encontrada." });
  await registrar(req.atendente.id, "apagou_resposta_rapida");
  res.json({ ok: true });
});

const FORMATO_HORA = /^([01]\d|2[0-3]):[0-5]\d$/; // "00:00" até "23:59"

// GET /api/admin/horario — horário de funcionamento do MEU setor
rotasConfiguracoesAdmin.get("/horario", async (req, res) => {
  const setor = await prisma.setor.findUnique({ where: { id: req.atendente.setorId } });
  res.json({
    horarioInicio: setor.horarioInicio,
    horarioFim: setor.horarioFim,
    diasAtendimento: setor.diasAtendimento,
    mensagemForaHorario: setor.mensagemForaHorario,
    mensagemPadrao: MENSAGEM_FORA_HORARIO_PADRAO,
  });
});

// PUT /api/admin/horario — muda o horário, os dias e a mensagem de fora do horário
rotasConfiguracoesAdmin.put("/horario", async (req, res) => {
  const inicio = String(req.body?.horarioInicio ?? "").trim();
  const fim = String(req.body?.horarioFim ?? "").trim();
  const dias = String(req.body?.diasAtendimento ?? "").trim();
  const mensagem = String(req.body?.mensagemForaHorario ?? "").trim();

  // Os dois vazios = "sem horário" (atende sempre). Senão, os dois precisam ser válidos.
  const semHorario = !inicio && !fim;
  if (!semHorario) {
    if (!FORMATO_HORA.test(inicio) || !FORMATO_HORA.test(fim)) {
      return res.status(400).json({ erro: "Use o formato HH:MM (ex.: 08:00)." });
    }
    if (inicio >= fim) return res.status(400).json({ erro: "O início precisa ser antes do fim." });
  }
  if (!/^[0-6](,[0-6])*$/.test(dias)) {
    return res.status(400).json({ erro: "Escolha pelo menos um dia da semana." });
  }

  await prisma.setor.update({
    where: { id: req.atendente.setorId },
    data: {
      horarioInicio: semHorario ? null : inicio,
      horarioFim: semHorario ? null : fim,
      diasAtendimento: dias,
      mensagemForaHorario: mensagem || null,
    },
  });
  await registrar(req.atendente.id, "alterou_horario", { detalhe: semHorario ? "sem horário" : `${inicio}-${fim} dias ${dias}` });
  res.json({ ok: true });
});
