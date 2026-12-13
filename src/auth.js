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
//
// Proteções extras:
// - Limite de tentativas: 5 senhas erradas seguidas bloqueiam aquele usuário por 15 min,
//   e 20 erradas vindas do MESMO endereço (IP) bloqueiam aquele IP por 15 min
//   (impede alguém de testar uma senha comum em muitos usuários diferentes).
// - "Versão da sessão": trocar a senha ou desativar a conta derruba os logins antigos.
// ============================================================
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "./db.js";
import { registrar } from "./registro.js";
import { recursos } from "./envio.js";

const NOME_COOKIE = "sessao";
const DURACAO_HORAS = 12; // um turno de trabalho

export const rotasAuth = Router();

// ---------- Regras de senha (usadas aqui e na administração) ----------
export function problemaNaSenha(senha, usuario) {
  if (typeof senha !== "string" || senha.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (senha.length > 72) return "A senha pode ter no máximo 72 caracteres."; // limite do bcrypt
  if (usuario && senha.toLowerCase().includes(usuario.toLowerCase())) {
    return "A senha não pode conter o nome de usuário.";
  }
  return null; // null = senha ok
}

// ---------- Limite de tentativas (guardado na memória do servidor) ----------
// Map = "dicionário": chave → { falhas, desde }
// As chaves são "usuario:maria" (por conta) e "ip:200.1.2.3" (por endereço de origem).
const tentativas = new Map();
const MAX_FALHAS = 5; // por usuário
const MAX_FALHAS_IP = 20; // por IP (folga para uma recepção inteira atrás do mesmo IP)
const JANELA_MS = 15 * 60 * 1000; // 15 minutos
// Teto de chaves guardadas: sem ele, alguém mandando milhões de usuários inventados
// faria o Map crescer até a memória do servidor acabar.
const MAX_CHAVES = 10_000;

// Este usuário (ou IP) já errou demais dentro da janela de 15 min? true = bloqueado.
function bloqueado(chave, limite = MAX_FALHAS) {
  const registro = tentativas.get(chave);
  if (!registro) return false;
  if (Date.now() - registro.desde > JANELA_MS) {
    tentativas.delete(chave); // passou o tempo: zera
    return false;
  }
  return registro.falhas >= limite;
}

// Joga fora as anotações vencidas. Só roda quando o Map passa do teto (raro).
function limparVencidas() {
  const agora = Date.now();
  for (const [chave, registro] of tentativas) {
    if (agora - registro.desde > JANELA_MS) tentativas.delete(chave);
  }
  // Ainda cheio (ataque em andamento)? Esquece as anotações por USUÁRIO e mantém as por IP,
  // que são as que seguram quem está atacando.
  if (tentativas.size >= MAX_CHAVES) {
    for (const chave of tentativas.keys()) if (chave.startsWith("usuario:")) tentativas.delete(chave);
  }
}

// Soma 1 falha para a chave. Passada a janela de 15 min, a contagem recomeça do 1.
function anotarFalha(chave) {
  if (tentativas.size >= MAX_CHAVES) limparVencidas();
  const registro = tentativas.get(chave);
  if (!registro || Date.now() - registro.desde > JANELA_MS) {
    tentativas.set(chave, { falhas: 1, desde: Date.now() });
  } else {
    registro.falhas++;
  }
}

// Usado pelos testes automáticos para começar do zero
export function zerarTentativas() {
  tentativas.clear();
}

// ---------- Cookie de sessão ----------
function gravarSessao(res, atendente) {
  // O token guarda o id e a "versão da sessão". A assinatura (JWT_SEGREDO) impede falsificação.
  const token = jwt.sign({ id: atendente.id, v: atendente.sessaoVersao }, process.env.JWT_SEGREDO, {
    expiresIn: `${DURACAO_HORAS}h`,
  });
  res.cookie(NOME_COOKIE, token, {
    httpOnly: true, // o JavaScript da página NÃO consegue ler (protege contra roubo)
    sameSite: "lax", // não é enviado por sites de fora
    secure: process.env.NODE_ENV === "production", // em produção, só por HTTPS
    maxAge: DURACAO_HORAS * 60 * 60 * 1000,
  });
}

// POST /api/login  { usuario, senha }
rotasAuth.post("/login", async (req, res) => {
  const usuario = String(req.body?.usuario ?? "").trim().toLowerCase();
  const senha = req.body?.senha;
  if (!usuario || !senha) {
    return res.status(400).json({ erro: "Informe usuário e senha." });
  }

  const chave = `usuario:${usuario}`;
  // req.ip = endereço de quem pediu (em produção, o que o Caddy informa: CONFIAR_PROXY="1")
  const chaveIp = `ip:${req.ip}`;
  if (bloqueado(chave) || bloqueado(chaveIp, MAX_FALHAS_IP)) {
    // 429 = "muitos pedidos"
    return res.status(429).json({ erro: "Muitas tentativas erradas. Espere 15 minutos." });
  }

  const atendente = await prisma.atendente.findUnique({ where: { usuario } });

  // Mesma mensagem para "usuário não existe" e "senha errada":
  // assim ninguém descobre quais usuários existem.
  const senhaConfere = atendente && (await bcrypt.compare(String(senha), atendente.senhaHash));
  if (!atendente || !atendente.ativo || !senhaConfere) {
    anotarFalha(chave);
    anotarFalha(chaveIp);
    return res.status(401).json({ erro: "Usuário ou senha incorretos." });
  }

  tentativas.delete(chave); // acertou: zera as falhas do usuário (as do IP continuam contando)
  gravarSessao(res, atendente);
  await registrar(atendente.id, "login");
  res.json({ nome: atendente.nome, precisaTrocarSenha: atendente.precisaTrocarSenha });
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
    const { id, v } = jwt.verify(token, process.env.JWT_SEGREDO); // erro se falso/vencido
    const atendente = await prisma.atendente.findUnique({ where: { id } });
    if (!atendente || !atendente.ativo) throw new Error("inativa");
    // Senha trocada (ou conta desativada e reativada) depois deste login: vale mais não
    if (atendente.sessaoVersao !== v) throw new Error("sessão antiga");
    req.atendente = atendente;
  } catch {
    return res.status(401).json({ erro: "Faça login." });
  }

  // Senha provisória: enquanto não trocar, só pode ver quem é e trocar a senha
  const liberadas = ["/api/eu", "/api/minha-senha"];
  if (req.atendente.precisaTrocarSenha && !liberadas.includes(req.originalUrl)) {
    return res.status(403).json({ erro: "Troque a sua senha provisória primeiro.", trocarSenha: true });
  }
  next();
}

// MIDDLEWARE: só deixa passar administradores (usar DEPOIS do exigirLogin)
export function exigirAdmin(req, res, next) {
  if (!req.atendente?.admin) return res.status(403).json({ erro: "Só administradores." });
  next();
}

// GET /api/eu — o painel pergunta "quem sou eu?" ao abrir
rotasAuth.get("/eu", exigirLogin, async (req, res) => {
  const setor = await prisma.setor.findUnique({ where: { id: req.atendente.setorId } });
  res.json({
    id: req.atendente.id,
    nome: req.atendente.nome,
    usuario: req.atendente.usuario,
    admin: req.atendente.admin,
    precisaTrocarSenha: req.atendente.precisaTrocarSenha,
    setorId: setor.id,
    setor: setor.nome,
    whatsappProvedor: (process.env.WHATSAPP_PROVEDOR || "meta").toLowerCase(),
    // O que o WhatsApp ligado consegue fazer (o painel mostra só os botões que funcionam)
    recursos,
  });
});

// POST /api/minha-senha  { senhaAtual, senhaNova } — qualquer atendente troca a própria senha
rotasAuth.post("/minha-senha", exigirLogin, async (req, res) => {
  const { senhaAtual, senhaNova } = req.body ?? {};
  const eu = req.atendente;

  if (!(await bcrypt.compare(String(senhaAtual ?? ""), eu.senhaHash))) {
    return res.status(400).json({ erro: "A senha atual está errada." });
  }
  const problema = problemaNaSenha(senhaNova, eu.usuario);
  if (problema) return res.status(400).json({ erro: problema });

  const atualizado = await prisma.atendente.update({
    where: { id: eu.id },
    data: {
      senhaHash: await bcrypt.hash(senhaNova, 10),
      precisaTrocarSenha: false,
      sessaoVersao: { increment: 1 }, // derruba logins em outros computadores
    },
  });
  gravarSessao(res, atualizado); // mas mantém ESTE login funcionando
  await registrar(eu.id, "trocou_a_propria_senha");
  res.json({ ok: true });
});
