// ============================================================
// rotas/grupos.js — a ABA GRUPOS do painel (public/grupos.html).
//
//   GET  /api/grupos                       → os grupos que eu posso ver (com a última mensagem)
//   GET  /api/grupos/:id/mensagens?antes=N → mensagens do grupo (50 por vez; "antes" = mais antigas)
//   POST /api/grupos/:id/mensagens { texto } → escrever no grupo pelo número do setor
//   GET  /api/grupos/anexos/:id            → foto, áudio ou documento de uma mensagem de grupo
//
// Quem vê: a equipe do setor dono do número (principal ou extra) e os administradores.
// A IA não participa de nada disto (veja src/grupos.js).
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { caminhoDoAnexo } from "../anexos.js";
import { registrar } from "../registro.js";
import { emitir } from "../eventos.js";
import { grupoDisponivel, enviarMensagemNoGrupo } from "../grupos.js";
import { conferirIds } from "./id-valido.js";

export const rotasGrupos = Router();
conferirIds(rotasGrupos, "id");

const POR_PAGINA = 50;
const TAMANHO_MAXIMO_TEXTO = 4096; // o mesmo limite das conversas

// Filtro do banco: grupos que esta pessoa pode ver (admin vê os de todos os setores)
const meusGrupos = (atendente) => (atendente.admin ? {} : { setorId: { in: atendente.setores } });

// O grupo :id, se eu posso ver; senão null (a rota responde "não encontrado")
async function acharGrupo(req) {
  return prisma.grupo.findFirst({ where: { id: Number(req.params.id), ...meusGrupos(req.atendente) }, include: { setor: { select: { id: true, nome: true } } } });
}

// O que o painel recebe de cada mensagem (o arquivo vem pela rota de anexos)
function paraPainel(m) {
  return {
    id: m.id,
    texto: m.texto,
    tipo: m.tipo,
    daClinica: m.daClinica,
    autorNome: m.atendente?.nome ?? m.autorNome,
    autorTelefone: m.autorTelefone,
    porPainel: Boolean(m.atendenteId), // escrita por alguém da equipe aqui no painel
    anexoNome: m.anexoArquivo ? m.anexoNome : null,
    anexoMime: m.anexoArquivo ? m.anexoMime : null,
    statusEntrega: m.statusEntrega,
    erroEntrega: m.erroEntrega,
    enviadaEm: m.enviadaEm,
  };
}

// "abriu o grupo" vai para o registro de acesso (LGPD), no máximo 1 vez a cada 30 min
const ultimaVisualizacao = new Map();
function registrarVisualizacao(atendenteId, grupoId) {
  const chave = `${atendenteId}:${grupoId}`;
  if (Date.now() - (ultimaVisualizacao.get(chave) ?? 0) < 30 * 60 * 1000) return;
  ultimaVisualizacao.set(chave, Date.now());
  registrar(atendenteId, "abriu_grupo", { detalhe: `grupo ${grupoId}` });
}

// GET /api/grupos — a lista (quem falou por último em cima)
rotasGrupos.get("/", async (req, res) => {
  const grupos = await prisma.grupo.findMany({
    where: meusGrupos(req.atendente),
    include: {
      setor: { select: { id: true, nome: true } },
      mensagens: { orderBy: { id: "desc" }, take: 1, include: { atendente: { select: { nome: true } } } },
    },
    orderBy: [{ ultimaMensagemEm: { sort: "desc", nulls: "last" } }, { nome: "asc" }],
  });
  res.json({
    disponivel: grupoDisponivel(), // false = modo Meta: a página explica que precisa do WhatsApp Web
    grupos: grupos.map((g) => ({
      id: g.id,
      nome: g.nome,
      participantes: g.participantes,
      naoLidas: g.naoLidas,
      ultimaMensagemEm: g.ultimaMensagemEm,
      setor: g.setor,
      ultima: g.mensagens[0] ? paraPainel(g.mensagens[0]) : null,
    })),
  });
});

// GET /api/grupos/:id/mensagens — as últimas 50 (ou as 50 antes de "antes"), da mais velha para a mais nova
rotasGrupos.get("/:id/mensagens", async (req, res) => {
  const grupo = await acharGrupo(req);
  if (!grupo) return res.status(404).json({ erro: "Grupo não encontrado." });
  const antes = Number(req.query.antes);
  const lista = await prisma.mensagemGrupo.findMany({
    where: { grupoId: grupo.id, ...(Number.isInteger(antes) && antes > 0 && { id: { lt: antes } }) },
    include: { atendente: { select: { nome: true } } },
    orderBy: { id: "desc" },
    take: POR_PAGINA + 1, // 1 a mais só para saber se ainda tem mais antigas
  });
  const temMais = lista.length > POR_PAGINA;
  const mensagens = lista.slice(0, POR_PAGINA).reverse().map(paraPainel);

  // Abriu = leu: zera o contador do grupo para todo o setor
  if (grupo.naoLidas > 0 && !req.query.antes) {
    await prisma.grupo.update({ where: { id: grupo.id }, data: { naoLidas: 0 } });
    emitir(grupo.setorId, "grupos", {});
  }
  registrarVisualizacao(req.atendente.id, grupo.id);
  res.json({
    grupo: { id: grupo.id, nome: grupo.nome, participantes: grupo.participantes, setor: grupo.setor },
    mensagens,
    temMais,
  });
});

// POST /api/grupos/:id/mensagens — a atendente escreve no grupo
rotasGrupos.post("/:id/mensagens", async (req, res) => {
  const grupo = await acharGrupo(req);
  if (!grupo) return res.status(404).json({ erro: "Grupo não encontrado." });
  if (!grupoDisponivel()) return res.status(409).json({ erro: "Grupos só funcionam no modo WhatsApp Web." });
  const texto = String(req.body?.texto ?? "").trim();
  if (!texto) return res.status(400).json({ erro: "Escreva a mensagem." });
  if (texto.length > TAMANHO_MAXIMO_TEXTO) return res.status(400).json({ erro: "Mensagem longa demais." });
  const mensagem = await enviarMensagemNoGrupo(grupo, req.atendente, texto);
  const completa = await prisma.mensagemGrupo.findUnique({ where: { id: mensagem.id }, include: { atendente: { select: { nome: true } } } });
  res.status(201).json(paraPainel(completa));
});

// GET /api/grupos/anexos/:id — o arquivo de uma mensagem de grupo (só de grupos que eu vejo)
rotasGrupos.get("/anexos/:id", async (req, res) => {
  const mensagem = await prisma.mensagemGrupo.findFirst({
    where: { id: Number(req.params.id), anexoArquivo: { not: null }, grupo: meusGrupos(req.atendente) },
  });
  if (!mensagem) return res.status(404).json({ erro: "Arquivo não encontrado." });
  // Os mesmos cuidados das conversas (rotas/anexos.js): Word, planilha e texto sempre baixam
  const baixar = req.query.baixar === "1" || !/^(image\/(jpeg|png|webp)|audio\/|video\/|application\/pdf)/.test(mensagem.anexoMime);
  res.set({
    "Content-Type": mensagem.anexoMime,
    "Content-Disposition": `${baixar ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(mensagem.anexoNome ?? "arquivo")}`,
    "Cache-Control": "private, max-age=3600",
  });
  res.sendFile(caminhoDoAnexo(mensagem.anexoArquivo), (erro) => {
    if (erro && !res.headersSent) res.status(404).json({ erro: "Arquivo não encontrado na pasta." });
  });
});
