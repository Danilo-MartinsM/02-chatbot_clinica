// ============================================================
// rotas/admin.js — ADMINISTRAÇÃO (só para atendentes com admin = true).
//
//   GET   /api/admin/atendentes             → lista as contas do setor
//   POST  /api/admin/atendentes             → cria uma conta (senha provisória)
//   PATCH /api/admin/atendentes/:id         → muda nome, e-mail, admin, ativa/desativa
//   POST  /api/admin/atendentes/:id/senha   → define uma senha provisória nova
//   GET   /api/admin/registros              → registro de acesso (LGPD)
//
// O server.js coloca exigirLogin + exigirAdmin antes de todas.
// Regras de segurança:
//   - Ninguém apaga contas: desativa (as mensagens antigas continuam apontando para ela).
//   - O admin não pode tirar o próprio acesso de admin nem se desativar (evita ficar sem admin).
//   - Senha criada pelo admin é provisória: a pessoa troca no primeiro acesso.
// ============================================================
import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { problemaNaSenha } from "../auth.js";
import { registrar } from "../registro.js";

export const rotasAdmin = Router();

// Só letras minúsculas, números, ponto, traço e sublinhado (ex.: "maria.souza")
const FORMATO_USUARIO = /^[a-z0-9._-]{3,30}$/;

// Nunca devolvemos o senhaHash para o navegador
function semSenha(a) {
  return {
    id: a.id,
    nome: a.nome,
    usuario: a.usuario,
    email: a.email,
    admin: a.admin,
    ativo: a.ativo,
    precisaTrocarSenha: a.precisaTrocarSenha,
  };
}

// Busca uma atendente do MESMO setor do admin
async function buscarDoSetor(req, res) {
  const atendente = await prisma.atendente.findFirst({
    where: { id: Number(req.params.id), setorId: req.atendente.setorId },
  });
  if (!atendente) res.status(404).json({ erro: "Atendente não encontrada." });
  return atendente;
}

rotasAdmin.get("/atendentes", async (req, res) => {
  const lista = await prisma.atendente.findMany({
    where: { setorId: req.atendente.setorId },
    orderBy: [{ ativo: "desc" }, { nome: "asc" }],
  });
  res.json(lista.map(semSenha));
});

rotasAdmin.post("/atendentes", async (req, res) => {
  const nome = String(req.body?.nome ?? "").trim();
  const usuario = String(req.body?.usuario ?? "").trim().toLowerCase();
  const email = String(req.body?.email ?? "").trim() || null;
  const senha = req.body?.senha;

  if (!nome) return res.status(400).json({ erro: "Informe o nome." });
  if (!FORMATO_USUARIO.test(usuario)) {
    return res.status(400).json({
      erro: "Usuário: 3 a 30 caracteres, só letras minúsculas, números, ponto, traço ou sublinhado.",
    });
  }
  const problema = problemaNaSenha(senha, usuario);
  if (problema) return res.status(400).json({ erro: problema });
  if (await prisma.atendente.findUnique({ where: { usuario } })) {
    return res.status(409).json({ erro: "Esse usuário já existe." });
  }

  const nova = await prisma.atendente.create({
    data: {
      nome,
      usuario,
      email,
      admin: req.body?.admin === true,
      senhaHash: await bcrypt.hash(senha, 10),
      precisaTrocarSenha: true, // a senha foi o admin que escolheu
      setorId: req.atendente.setorId,
    },
  });
  registrar(req.atendente.id, "criou_atendente", { detalhe: usuario });
  res.status(201).json(semSenha(nova));
});

rotasAdmin.patch("/atendentes/:id", async (req, res) => {
  const alvo = await buscarDoSetor(req, res);
  if (!alvo) return;
  const ehEu = alvo.id === req.atendente.id;
  const { nome, email, admin, ativo } = req.body ?? {};

  if (ehEu && (admin === false || ativo === false)) {
    return res.status(400).json({ erro: "Você não pode tirar o seu próprio acesso." });
  }

  const dados = {};
  if (typeof nome === "string" && nome.trim()) dados.nome = nome.trim();
  if (typeof email === "string") dados.email = email.trim() || null;
  if (typeof admin === "boolean") dados.admin = admin;
  if (typeof ativo === "boolean") {
    dados.ativo = ativo;
    // Desativar derruba o login dela na hora
    if (!ativo) dados.sessaoVersao = { increment: 1 };
  }

  const atualizado = await prisma.atendente.update({ where: { id: alvo.id }, data: dados });
  registrar(req.atendente.id, "alterou_atendente", {
    detalhe: `${alvo.usuario}: ${Object.keys(dados).join(", ")}`,
  });
  res.json(semSenha(atualizado));
});

rotasAdmin.post("/atendentes/:id/senha", async (req, res) => {
  const alvo = await buscarDoSetor(req, res);
  if (!alvo) return;
  const problema = problemaNaSenha(req.body?.senha, alvo.usuario);
  if (problema) return res.status(400).json({ erro: problema });

  await prisma.atendente.update({
    where: { id: alvo.id },
    data: {
      senhaHash: await bcrypt.hash(req.body.senha, 10),
      precisaTrocarSenha: true,
      sessaoVersao: { increment: 1 }, // derruba os logins com a senha antiga
    },
  });
  registrar(req.atendente.id, "redefiniu_senha", { detalhe: alvo.usuario });
  res.json({ ok: true });
});

// Registro de acesso: as últimas ações (padrão 200, máximo 1000)
rotasAdmin.get("/registros", async (req, res) => {
  const limite = Math.min(Number(req.query.limite) || 200, 1000);
  const registros = await prisma.registroAcesso.findMany({
    where: { OR: [{ atendente: { setorId: req.atendente.setorId } }, { atendenteId: null }] },
    include: { atendente: true },
    orderBy: { id: "desc" },
    take: limite,
  });
  res.json(
    registros.map((r) => ({
      quando: r.criadoEm,
      quem: r.atendente?.nome ?? "sistema",
      acao: r.acao,
      atendimentoId: r.atendimentoId,
      detalhe: r.detalhe,
    }))
  );
});
