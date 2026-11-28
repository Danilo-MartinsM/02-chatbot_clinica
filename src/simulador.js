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

// GET /api/simulador/numeros → os "números da clínica" para onde o contato pode escrever
// (cada setor tem o seu; no simulador escolhemos num menu)
rotasSimulador.get("/numeros", async (_req, res) => {
  const setores = await prisma.setor.findMany({ select: { id: true, nome: true }, orderBy: { id: "asc" } });
  res.json(setores);
});

// POST /api/simulador/mensagem  { telefone, nome, texto, setorId }
// setorId = para qual número da clínica o contato está escrevendo
rotasSimulador.post("/mensagem", async (req, res) => {
  const telefone = String(req.body?.telefone ?? "").replace(/\D/g, "");
  const texto = String(req.body?.texto ?? "").trim();
  if (!telefone || !texto) return res.status(400).json({ erro: "Informe telefone e texto." });
  const setorId = Number(req.body?.setorId) || undefined;

  // Esperamos a IA responder antes de devolver, para o simulador já mostrar a resposta
  await receberMensagemDoContato({
    telefone,
    texto,
    setorId,
    nomePerfil: req.body?.nome,
    canal: "SIMULADOR",
  });
  res.json({ ok: true });
});

// GET /api/simulador/conversa?telefone=...&setorId=...
// → as mensagens do atendimento mais recente DAQUELE número (como no celular:
//   cada número da clínica é uma conversa separada no WhatsApp)
rotasSimulador.get("/conversa", async (req, res) => {
  const telefone = String(req.query.telefone ?? "").replace(/\D/g, "");
  const setorId = Number(req.query.setorId) || undefined;
  const atendimento = await prisma.atendimento.findFirst({
    where: { contato: { telefone }, ...(setorId && { setorEntradaId: setorId }) },
    orderBy: { criadoEm: "desc" },
    include: {
      // Notas internas (SISTEMA) não aparecem no "celular" do contato
      mensagens: {
        where: { remetente: { not: "SISTEMA" } },
        orderBy: { enviadaEm: "asc" },
        include: { atendente: true },
      },
    },
  });
  res.json(
    (atendimento?.mensagens ?? []).map((m) => ({
      remetente: m.remetente,
      texto: m.remetente === "ATENDENTE" ? `*${m.atendente?.nome}:* ${m.texto}` : m.texto,
      enviadaEm: m.enviadaEm,
    }))
  );
});
