// ============================================================
// rotas/etiquetas.js — ETIQUETAS do setor (marcadores coloridos das conversas).
//
//   Para TODAS as atendentes (login):
//     GET    /api/etiquetas                → as etiquetas do MEU setor (para aplicar e filtrar)
//   Só ADMIN (do próprio setor, como as respostas rápidas):
//     POST   /api/admin/etiquetas          → cria   { nome, cor }
//     PATCH  /api/admin/etiquetas/:id      → muda   { nome?, cor? }
//     DELETE /api/admin/etiquetas/:id      → apaga (some de todas as conversas)
//
// Aplicar e tirar de uma conversa fica em rotas/atendimentos.js
// (PUT/DELETE /api/atendimentos/:id/etiquetas/:etiquetaId), junto das outras ações da conversa.
// ============================================================
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { emitir } from "../eventos.js";
import { registrar } from "../registro.js";
import { conferirIds } from "./id-valido.js";

// A paleta fixa: só estes nomes são aceitos. O tom de cada cor está no style.css
// (--etiqueta-<cor>-fundo e --etiqueta-<cor>-texto), com versão para o tema escuro.
// Paleta fixa = toda etiqueta fica legível (contraste conferido) e o painel não vira arco-íris.
export const CORES_ETIQUETA = ["verde", "azul", "roxo", "rosa", "vermelho", "laranja", "amarelo", "cinza"];

// O formato que o painel recebe
export const paraPainel = ({ id, nome, cor, setorId }) => ({ id, nome, cor, setorId });

// Confere nome e cor. Devolve a mensagem de erro, ou null se estiver tudo certo.
// (parcial = PATCH: só confere o que veio)
function problemaNaEtiqueta({ nome, cor }, parcial = false) {
  if (!parcial || nome !== undefined) {
    if (!nome || nome.length > 30) return "Nome: de 1 a 30 caracteres.";
  }
  if (!parcial || cor !== undefined) {
    if (!CORES_ETIQUETA.includes(cor)) return "Escolha uma das cores da lista.";
  }
  return null;
}

// P2002 = o Prisma avisando "esse valor já existe" (o @@unique [setorId, nome])
const nomeRepetido = (erro) => erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002";

// ---------- Leitura (todas as atendentes) ----------
export const rotasEtiquetas = Router();

// GET /api/etiquetas — as etiquetas dos MEUS setores (qualquer atendente lê).
// Cada uma vem com o setorId: o painel oferece só as do setor da conversa.
rotasEtiquetas.get("/", async (req, res) => {
  const lista = await prisma.etiqueta.findMany({
    where: { setorId: { in: req.atendente.setores } },
    orderBy: { nome: "asc" },
  });
  res.json(lista.map(paraPainel));
});

// ---------- Administração ----------
export const rotasEtiquetasAdmin = Router();
conferirIds(rotasEtiquetasAdmin, "id"); // id que não é número → 404 (veja id-valido.js)

// POST /api/admin/etiquetas { nome, cor } — só admin
rotasEtiquetasAdmin.post("/etiquetas", async (req, res) => {
  const nome = String(req.body?.nome ?? "").trim();
  const cor = String(req.body?.cor ?? "");
  const problema = problemaNaEtiqueta({ nome, cor });
  if (problema) return res.status(400).json({ erro: problema });
  try {
    const nova = await prisma.etiqueta.create({ data: { nome, cor, setorId: req.atendente.setorId } });
    await registrar(req.atendente.id, "criou_etiqueta", { detalhe: nome });
    // Os painéis do setor recarregam a lista de etiquetas (filtro e botões)
    emitir(req.atendente.setorId, "etiquetas");
    res.status(201).json(paraPainel(nova));
  } catch (erro) {
    if (nomeRepetido(erro)) return res.status(409).json({ erro: "Já existe uma etiqueta com esse nome." });
    throw erro;
  }
});

// PATCH /api/admin/etiquetas/:id — muda nome e/ou cor (só admin, só do MEU setor)
rotasEtiquetasAdmin.patch("/etiquetas/:id", async (req, res) => {
  const dados = {};
  if (req.body?.nome !== undefined) dados.nome = String(req.body.nome).trim();
  if (req.body?.cor !== undefined) dados.cor = String(req.body.cor);
  const problema = problemaNaEtiqueta(dados, true);
  if (problema) return res.status(400).json({ erro: problema });
  try {
    // updateMany com o setor no where: só muda se for do MEU setor (senão count = 0)
    const { count } = await prisma.etiqueta.updateMany({
      where: { id: Number(req.params.id), setorId: req.atendente.setorId },
      data: dados,
    });
    if (!count) return res.status(404).json({ erro: "Etiqueta não encontrada." });
  } catch (erro) {
    if (nomeRepetido(erro)) return res.status(409).json({ erro: "Já existe uma etiqueta com esse nome." });
    throw erro;
  }
  await registrar(req.atendente.id, "editou_etiqueta", { detalhe: dados.nome });
  emitir(req.atendente.setorId, "etiquetas");
  res.json({ ok: true });
});

// DELETE /api/admin/etiquetas/:id — só admin
rotasEtiquetasAdmin.delete("/etiquetas/:id", async (req, res) => {
  // Apagar a etiqueta apaga junto as ligações com as conversas (onDelete: Cascade no schema)
  const { count } = await prisma.etiqueta.deleteMany({
    where: { id: Number(req.params.id), setorId: req.atendente.setorId },
  });
  if (!count) return res.status(404).json({ erro: "Etiqueta não encontrada." });
  await registrar(req.atendente.id, "apagou_etiqueta");
  emitir(req.atendente.setorId, "etiquetas");
  res.json({ ok: true });
});
