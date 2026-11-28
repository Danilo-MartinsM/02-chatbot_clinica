// ============================================================
// simulador.js — um "WhatsApp de mentira" para testar sem a Meta.
// A página public/simulador.html faz o papel do celular do paciente:
// ela manda mensagens para cá, e elas seguem EXATAMENTE o mesmo
// caminho de uma mensagem real (receberMensagemDoContato).
// Exige login, para ninguém de fora usar.
// ============================================================
import { Router } from "express";
import { prisma } from "./db.js";
import { receberMensagemDoContato } from "./conversa.js";

export const rotasSimulador = Router();

// POST /api/simulador/mensagem  { telefone, nome, texto }
rotasSimulador.post("/mensagem", async (req, res) => {
  const telefone = String(req.body?.telefone ?? "").replace(/\D/g, "");
  const texto = String(req.body?.texto ?? "").trim();
  if (!telefone || !texto) return res.status(400).json({ erro: "Informe telefone e texto." });

  // Esperamos a IA responder antes de devolver, para o simulador já mostrar a resposta
  await receberMensagemDoContato({ telefone, texto, nomePerfil: req.body?.nome, canal: "SIMULADOR" });
  res.json({ ok: true });
});

// GET /api/simulador/conversa?telefone=...  → as mensagens do atendimento mais recente
rotasSimulador.get("/conversa", async (req, res) => {
  const telefone = String(req.query.telefone ?? "").replace(/\D/g, "");
  const atendimento = await prisma.atendimento.findFirst({
    where: { contato: { telefone } },
    orderBy: { criadoEm: "desc" },
    include: { mensagens: { orderBy: { enviadaEm: "asc" }, include: { atendente: true } } },
  });
  res.json(
    (atendimento?.mensagens ?? []).map((m) => ({
      remetente: m.remetente,
      texto: m.remetente === "ATENDENTE" ? `*${m.atendente?.nome}:* ${m.texto}` : m.texto,
      enviadaEm: m.enviadaEm,
    }))
  );
});
