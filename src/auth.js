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
// - Limite de senhas erradas (detalhes em limite-login.js, guardado no BANCO):
//     5 erradas do mesmo endereço (IP), em qualquer usuário, bloqueiam aquele IP por 15 min;
//     100 erradas numa conta, somando todos os IPs, bloqueiam a conta (ataque de muitos computadores).
// - "Versão da sessão": trocar a senha, desativar a conta ou clicar em Sair derruba os logins antigos.
// ============================================================
import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "./db.js";
import { registrar } from "./registro.js";
import { recursos } from "./envio.js";
import { desconectarAtendente } from "./eventos.js";
import { simuladorEstaLigado } from "./config.js";
import {
  LIMITE_IP, LIMITE_USUARIO, chavesDoLogin, situacao, anotarErro, devolverErros, zerarTentativas,
} from "./limite-login.js";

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

// Os testes automáticos usam para começar do zero (a função mora no limite-login.js)
export { zerarTentativas };

// Resposta de "bloqueado": 429 = "muitos pedidos". Manda também ATÉ QUANDO (liberaEm),
// para a tela de login mostrar a contagem regressiva.
function responderBloqueado(res, liberaEm, onde = "neste computador") {
  const segundos = Math.max(1, Math.ceil((liberaEm - Date.now()) / 1000));
  const minutos = Math.ceil(segundos / 60);
  res.set("Retry-After", String(segundos)); // o mesmo aviso, no formato padrão da web
  return res.status(429).json({
    erro: `Muitas tentativas erradas ${onde}. Tente de novo em ${minutos} minuto${minutos > 1 ? "s" : ""}.`,
    liberaEm: liberaEm.toISOString(),
  });
}

// Um hash de mentira, para o "usuário não existe" levar o MESMO tempo que "senha errada".
// Sem isso, quem mede o tempo da resposta descobre quais usuários existem
// (conferir a senha com o bcrypt é a parte demorada: ~0,1 s).
const HASH_DE_MENTIRA = bcrypt.hashSync("senha-que-ninguem-usa", 10);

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

  // req.ip = endereço de quem pediu. Em produção o app fica atrás do Caddy, então o
  // endereço verdadeiro vem do cabeçalho X-Forwarded-For (CONFIAR_PROXY="1", ver app.js).
  const chaves = chavesDoLogin(usuario, req.ip);

  // Bloqueado? Primeiro o IP (o caso comum), depois a conta (ataque de muitos computadores)
  const doIp = await situacao(chaves.ip, LIMITE_IP);
  if (doIp.bloqueado) return responderBloqueado(res, doIp.liberaEm);
  const daConta = await situacao(chaves.usuario, LIMITE_USUARIO);
  if (daConta.bloqueado) return responderBloqueado(res, daConta.liberaEm, "nesta conta");

  const atendente = await prisma.atendente.findUnique({ where: { usuario } });

  // Mesma mensagem para "usuário não existe" e "senha errada":
  // assim ninguém descobre quais usuários existem.
  // Usuário inexistente também passa pelo bcrypt (com o hash de mentira): mesmo tempo de resposta
  const senhaConfere = await bcrypt.compare(String(senha), atendente?.senhaHash ?? HASH_DE_MENTIRA);
  if (!atendente || !atendente.ativo || !senhaConfere) {
    const erroIp = await anotarErro(chaves.ip, LIMITE_IP);
    await anotarErro(chaves.usuario, LIMITE_USUARIO);
    await anotarErro(chaves.dupla, null); // só anota: serve para devolver os erros se ela acertar depois
    // Este erro foi o que bloqueou? Já avisa (a tela trava o botão e mostra a contagem)
    if (erroIp.bloqueado) return responderBloqueado(res, erroIp.liberaEm);
    // "restantes": quantas chances este computador ainda tem (a tela avisa quando faltam poucas)
    return res.status(401).json({ erro: "Usuário ou senha incorretos.", restantes: erroIp.restantes });
  }

  await devolverErros(chaves); // acertou: devolve ao IP os erros DELA (os de outras contas continuam)
  gravarSessao(res, atendente);
  await registrar(atendente.id, "login");
  res.json({ nome: atendente.nome, precisaTrocarSenha: atendente.precisaTrocarSenha });
});

// GET /api/login/situacao — a tela de login pergunta, ao abrir, se ESTE computador está bloqueado.
// É isso que faz o bloqueio continuar aparecendo depois de atualizar a página.
// Só fala do IP de quem pergunta (nada sobre contas: não ajuda a descobrir usuários).
rotasAuth.get("/login/situacao", async (req, res) => {
  const s = await situacao(chavesDoLogin("", req.ip).ip, LIMITE_IP);
  res.json(s.bloqueado ? { bloqueado: true, liberaEm: s.liberaEm.toISOString() } : s);
});

// POST /api/logout — encerra o login DE VERDADE.
// Só apagar o cookie não basta: se alguém tivesse copiado o cookie antes, ele continuaria
// valendo até vencer (12 h). Por isso aumentamos a "versão da sessão" da conta: todo cookie
// antigo dela deixa de valer na hora — também os de outros aparelhos (Sair = sair de todos).
// (Revisão de segurança 13/12/2026.)
rotasAuth.post("/logout", async (req, res) => {
  try {
    const { id, v } = jwt.verify(req.cookies[NOME_COOKIE], process.env.JWT_SEGREDO);
    // "v" no filtro: um cookie que já era antigo não derruba quem entrou depois
    const { count } = await prisma.atendente.updateMany({
      where: { id, sessaoVersao: v },
      data: { sessaoVersao: { increment: 1 } },
    });
    if (count) {
      desconectarAtendente(id); // fecha também o "tempo real" (SSE) aberto com o cookie antigo
      await registrar(id, "logout");
    }
  } catch {
    // Sem cookie, ou cookie inválido/vencido: não há login para encerrar
  }
  res.clearCookie(NOME_COOKIE, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  res.json({ ok: true });
});

// MIDDLEWARE: roda ANTES das rotas protegidas.
// Se o cookie for válido, coloca a atendente em req.atendente e deixa passar (next).
// Se não, responde 401 ("não autorizado") e a rota nem roda.
export async function exigirLogin(req, res, next) {
  try {
    const token = req.cookies[NOME_COOKIE];
    const { id, v } = jwt.verify(token, process.env.JWT_SEGREDO); // erro se falso/vencido
    const atendente = await prisma.atendente.findUnique({
      where: { id },
      include: { setoresExtras: { select: { id: true } } },
    });
    if (!atendente || !atendente.ativo) throw new Error("inativa");
    // Senha trocada (ou conta desativada e reativada) depois deste login: vale mais não
    if (atendente.sessaoVersao !== v) throw new Error("sessão antiga");
    // TODOS os setores em que ela atende: o principal primeiro, depois os extras.
    // As rotas filtram as conversas com "setorId: { in: req.atendente.setores }".
    atendente.setores = [atendente.setorId, ...atendente.setoresExtras.map((s) => s.id)];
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
  // Os setores em que ela atende (o principal primeiro), com o nome, para o painel
  const meusSetores = await prisma.setor.findMany({
    where: { id: { in: req.atendente.setores } },
    select: { id: true, nome: true },
  });
  meusSetores.sort((a, b) => req.atendente.setores.indexOf(a.id) - req.atendente.setores.indexOf(b.id));
  res.json({
    id: req.atendente.id,
    nome: req.atendente.nome,
    usuario: req.atendente.usuario,
    admin: req.atendente.admin,
    precisaTrocarSenha: req.atendente.precisaTrocarSenha,
    setorId: setor.id,
    setor: setor.nome,
    setores: meusSetores, // [{ id, nome }]: mais de um = a lista mostra o setor de cada conversa
    whatsappProvedor: (process.env.WHATSAPP_PROVEDOR || "meta").toLowerCase(),
    // O que o WhatsApp ligado consegue fazer (o painel mostra só os botões que funcionam)
    recursos,
    // O simulador está ligado? (o menu lateral só mostra o item "Simulador" se estiver)
    simulador: simuladorEstaLigado(),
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
