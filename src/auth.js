// ============================================================
// auth.js — LOGIN das atendentes.
//
// Como funciona:
// 1. A atendente manda usuário e senha (POST /api/login).
// 2. Conferimos a senha com o HASH guardado (bcrypt). A senha pura nunca é salva.
// 3. Se bater, criamos um "token" assinado (JWT) com o id dela e guardamos
//    num COOKIE. O navegador manda esse cookie sozinho em todo pedido.
// 4. Em cada rota protegida, o middleware exigirLogin lê o cookie e descobre
//    QUEM está pedindo. Nunca confiamos num "atendenteId" mandado pelo navegador.
// ============================================================
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "./db.js";

const NOME_COOKIE = "sessao";
const DURACAO_HORAS = 12; // um turno de trabalho

export const rotasAuth = Router();

// POST /api/login  { usuario, senha }
rotasAuth.post("/login", async (req, res) => {
  const { usuario, senha } = req.body ?? {};
  if (!usuario || !senha) {
    return res.status(400).json({ erro: "Informe usuário e senha." });
  }

  const atendente = await prisma.atendente.findUnique({ where: { usuario } });

  // Mesma mensagem para "usuário não existe" e "senha errada":
  // assim ninguém descobre quais usuários existem.
  const senhaConfere = atendente && (await bcrypt.compare(senha, atendente.senhaHash));
  if (!atendente || !atendente.ativo || !senhaConfere) {
    return res.status(401).json({ erro: "Usuário ou senha incorretos." });
  }

  // O token guarda só o id. A assinatura (JWT_SEGREDO) impede que alguém o falsifique.
  const token = jwt.sign({ id: atendente.id }, process.env.JWT_SEGREDO, {
    expiresIn: `${DURACAO_HORAS}h`,
  });

  res.cookie(NOME_COOKIE, token, {
    httpOnly: true, // o JavaScript da página NÃO consegue ler (protege contra roubo)
    sameSite: "lax", // não é enviado por sites de fora
    secure: process.env.NODE_ENV === "production", // em produção, só por HTTPS
    maxAge: DURACAO_HORAS * 60 * 60 * 1000,
  });
  res.json({ nome: atendente.nome });
});

// POST /api/logout — apaga o cookie
rotasAuth.post("/logout", (req, res) => {
  res.clearCookie(NOME_COOKIE);
  res.json({ ok: true });
});

// MIDDLEWARE: roda ANTES das rotas protegidas.
// Se o cookie for válido, coloca a atendente em req.atendente e deixa passar (next).
// Se não, responde 401 ("não autorizado") e a rota nem roda.
export async function exigirLogin(req, res, next) {
  try {
    const token = req.cookies[NOME_COOKIE];
    const { id } = jwt.verify(token, process.env.JWT_SEGREDO); // erro se falso/vencido
    const atendente = await prisma.atendente.findUnique({ where: { id } });
    if (!atendente || !atendente.ativo) throw new Error("inativa");
    req.atendente = atendente;
    next();
  } catch {
    res.status(401).json({ erro: "Faça login." });
  }
}

// GET /api/eu — o painel pergunta "quem sou eu?" ao abrir
rotasAuth.get("/eu", exigirLogin, async (req, res) => {
  const setor = await prisma.setor.findUnique({ where: { id: req.atendente.setorId } });
  res.json({
    id: req.atendente.id,
    nome: req.atendente.nome,
    admin: req.atendente.admin,
    setor: setor.nome,
  });
});
