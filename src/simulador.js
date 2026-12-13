// ============================================================
// simulador.js — um "WhatsApp de mentira" para testar sem a Meta.
// A página public/simulador.html faz o papel do celular do paciente:
// ela manda mensagens para cá, e elas seguem EXATAMENTE o mesmo
// caminho de uma mensagem real (receberMensagemDoContato).
// Exige login, para ninguém de fora usar.
// ============================================================
import express, { Router } from "express";
import { prisma } from "./db.js";
import { receberMensagemDoContato, comNomeDaAtendente } from "./conversa.js";
import { TAMANHO_MAXIMO } from "./anexos.js";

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
      // Apagada para todos: no celular do contato some (fica só o aviso, como no WhatsApp)
      texto: m.apagadaEm
        ? "🚫 Mensagem apagada"
        : (m.remetente === "ATENDENTE" && m.texto ? comNomeDaAtendente(m.atendente?.nome, m.texto) : m.texto) +
          (m.editadaEm ? " (editada)" : ""),
      enviadaEm: m.enviadaEm,
      tipo: m.tipo,
      anexo: m.anexoArquivo && !m.apagadaEm ? { url: `/api/anexos/${m.id}`, mime: m.anexoMime, nome: m.anexoNome } : null,
    }))
  );
});

// POST /api/simulador/anexo?telefone=...&setorId=...  (corpo = o arquivo, "cru")
// O "contato" do simulador manda uma foto, áudio ou documento.
// Cabeçalhos: Content-Type (tipo do arquivo), X-Nome-Arquivo e X-Legenda (com encodeURIComponent)
rotasSimulador.post(
  "/anexo",
  express.raw({ type: () => true, limit: TAMANHO_MAXIMO + 1024 }),
  async (req, res) => {
    const telefone = String(req.query.telefone ?? "").replace(/\D/g, "");
    if (!telefone || !Buffer.isBuffer(req.body) || !req.body.length) {
      return res.status(400).json({ erro: "Informe telefone e arquivo." });
    }
    // Lê um cabeçalho do pedido que veio "codificado" (o nome do arquivo pode ter acentos)
    const ler = (cabecalho) => {
      try {
        return decodeURIComponent(req.get(cabecalho) ?? "");
      } catch {
        return "";
      }
    };
    await receberMensagemDoContato({
      telefone,
      texto: ler("x-legenda").trim(),
      anexo: { buffer: req.body, mime: req.get("content-type"), nome: ler("x-nome-arquivo") },
      setorId: Number(req.query.setorId) || undefined,
      nomePerfil: ler("x-nome-perfil") || undefined,
      canal: "SIMULADOR",
    });
    res.json({ ok: true });
  }
);
