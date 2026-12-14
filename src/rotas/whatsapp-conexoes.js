// ============================================================
// rotas/whatsapp-conexoes.js — CONECTAR números de WhatsApp pelo painel (só admin).
// Funciona no modo WhatsApp Web (teste, por QR Code): um número para cada setor.
//
//   GET  /api/admin/whatsapp                    → cada setor com a situação da conexão
//                                                 (e a imagem do QR Code, quando está esperando)
//   POST /api/admin/whatsapp/:setorId/conectar     → abre o WhatsApp do setor (gera o QR)
//        corpo opcional { telefone: "5585..." }      → em vez do QR, gera um CÓDIGO de 8 letras
//                                                      para digitar no celular ("Conectar com número")
//   POST /api/admin/whatsapp/:setorId/desconectar  → tira o aparelho do celular e apaga o login salvo
//
// Na API oficial da Meta não existe QR Code (o número é ligado no site da Meta):
// nesse caso a lista vem com modoWeb: false e os botões respondem 409.
// O app.js coloca exigirLogin + exigirAdmin antes de todas.
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { provedor } from "../envio.js";
import { conferirIds } from "./id-valido.js";

export const rotasWhatsappConexoes = Router();
conferirIds(rotasWhatsappConexoes, "setorId"); // id que não é número → 404 (veja id-valido.js)

const modoWeb = provedor === "web";
// Só carrega o arquivo do WhatsApp Web quando ele está ligado (igual ao envio.js)
const web = () => import("../whatsapp-web.js");

// GET /api/admin/whatsapp — a situação de cada setor (conectado, esperando o QR, erro...)
rotasWhatsappConexoes.get("/whatsapp", async (_req, res) => {
  const setores = await prisma.setor.findMany({
    orderBy: { id: "asc" },
    select: { id: true, nome: true, telefoneWhatsapp: true },
  });
  if (!modoWeb) {
    return res.json({ modoWeb, setores: setores.map((s) => ({ ...s, estado: "DESCONECTADO" })) });
  }
  const w = await web();
  // "..." junta os dados do setor com a situação da conexão: { estado, qr, numero, erro }
  res.json({ modoWeb, iniciado: w.webIniciado(), setores: setores.map((s) => ({ ...s, ...w.situacaoSetorWeb(s.id) })) });
});

// Confere o pedido e devolve o setor (ou responde o erro e devolve null)
async function setorDoPedido(req, res) {
  if (!modoWeb) {
    res.status(409).json({ erro: "Conectar por QR Code só funciona no modo WhatsApp Web (npm run dev:whatsapp-web)." });
    return null;
  }
  const setor = await prisma.setor.findUnique({ where: { id: Number(req.params.setorId) || 0 } });
  if (!setor) res.status(404).json({ erro: "Setor não encontrado." });
  return setor;
}

// POST /api/admin/whatsapp/:setorId/conectar — começa a conexão; o QR Code aparece na situação
rotasWhatsappConexoes.post("/whatsapp/:setorId/conectar", async (req, res) => {
  // Conectar pelo número: só dígitos, com DDI e DDD (o mesmo formato do cadastro do setor)
  const telefone = req.body?.telefone ? String(req.body.telefone).replace(/\D/g, "") : "";
  if (req.body?.telefone && !/^\d{10,15}$/.test(telefone)) {
    return res.status(400).json({ erro: "Número inválido: use DDI e DDD, só dígitos (ex.: 558581234567)." });
  }
  const setor = await setorDoPedido(req, res);
  if (!setor) return;
  try {
    const situacao = (await web()).conectarSetorWeb(setor.id, telefone ? { telefone } : {});
    await registrar(req.atendente.id, "conectou_whatsapp", { detalhe: setor.nome });
    res.json(situacao);
  } catch (erro) {
    res.status(409).json({ erro: erro.message });
  }
});

// POST /api/admin/whatsapp/:setorId/desconectar — sai do WhatsApp e apaga o login salvo
rotasWhatsappConexoes.post("/whatsapp/:setorId/desconectar", async (req, res) => {
  const setor = await setorDoPedido(req, res);
  if (!setor) return;
  try {
    const situacao = await (await web()).desconectarSetorWeb(setor.id);
    await registrar(req.atendente.id, "desconectou_whatsapp", { detalhe: setor.nome });
    res.json(situacao);
  } catch (erro) {
    res.status(409).json({ erro: erro.message });
  }
});
