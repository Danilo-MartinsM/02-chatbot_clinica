// ============================================================
// rotas/admin.js — ADMINISTRAÇÃO (só para atendentes com admin = true).
//
//   GET   /api/admin/atendentes?pagina=1    → contas de TODOS os setores, 10 por página
//   POST  /api/admin/atendentes             → cria uma conta (senha provisória) no setor escolhido
//   PATCH /api/admin/atendentes/:id         → muda nome, e-mail, admin, setor, ativa/desativa
//   POST  /api/admin/atendentes/:id/senha   → define uma senha provisória nova
//   GET   /api/admin/registros?pagina=1     → registro de acesso (LGPD), 20 por página
//
// O server.js coloca exigirLogin + exigirAdmin antes de todas.
// Regras de segurança:
//   - Ninguém apaga contas: desativa (as mensagens antigas continuam apontando para ela).
//   - O admin não pode tirar o próprio acesso de admin nem se desativar (evita ficar sem admin).
//   - Senha criada pelo admin é provisória: a pessoa troca no primeiro acesso.
//   - O admin gerencia as CONTAS de todos os setores (decisão de 28/11/2026), mas as
//     CONVERSAS continuam visíveis só para o setor de cada uma.
// ============================================================
import { Router } from "express";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { problemaNaSenha } from "../auth.js";
import { registrar } from "../registro.js";
import { emitir, desconectarAtendente } from "../eventos.js";
import { exportarDadosDoContato, apagarDadosDoContato } from "../lgpd.js";
import { calcularPagina } from "../paginacao.js";
import { conferirIds } from "./id-valido.js";

export const rotasAdmin = Router();
conferirIds(rotasAdmin, "id"); // id que não é número → 404 (veja id-valido.js)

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
    setorId: a.setorId,
    setor: a.setor?.nome ?? null,
    // Outros setores em que ela também atende (vazio = só o principal)
    setoresExtras: (a.setoresExtras ?? []).map((x) => ({ id: x.id, nome: x.nome })),
  };
}

// Busca uma atendente (de qualquer setor)
async function buscarAtendente(req, res) {
  const id = Number(req.params.id);
  const atendente = Number.isInteger(id) ? await prisma.atendente.findUnique({ where: { id } }) : null;
  if (!atendente) res.status(404).json({ erro: "Atendente não encontrada." });
  return atendente;
}

// O setor escolhido existe? Devolve o id, ou null (e já responde 400)
async function setorValido(valor, res) {
  const id = Number(valor);
  const setor = Number.isInteger(id) ? await prisma.setor.findUnique({ where: { id } }) : null;
  if (!setor) res.status(400).json({ erro: "Escolha um setor válido." });
  return setor;
}

// Uma página de cada vez: o banco não traz todas as contas de uma vez,
// e a tabela não fica comprida demais na tela.
const ATENDENTES_POR_PAGINA = 10;

// GET /api/admin/atendentes?pagina=1 — lista as contas, 10 por página (nunca devolve o hash da senha)
rotasAdmin.get("/atendentes", async (req, res) => {
  // count = "quantas existem no total" (para saber quantas páginas são)
  const total = await prisma.atendente.count();
  const { pagina, totalPaginas, skip, take } = calcularPagina(req.query.pagina, total, ATENDENTES_POR_PAGINA);

  const lista = await prisma.atendente.findMany({
    include: { setor: true, setoresExtras: { orderBy: { id: "asc" } } },
    // Agrupadas por setor; dentro do setor, ativas primeiro e em ordem alfabética.
    // O id no fim desempata nomes iguais: sem isso, a mesma pessoa poderia
    // aparecer em duas páginas (ou em nenhuma).
    orderBy: [{ setorId: "asc" }, { ativo: "desc" }, { nome: "asc" }, { id: "asc" }],
    skip, // pula as páginas anteriores
    take, // e pega só uma página
  });
  res.json({ itens: lista.map(semSenha), pagina, totalPaginas, total });
});

// POST /api/admin/atendentes — cria uma conta com senha PROVISÓRIA (a pessoa troca no 1º acesso)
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
  // Sem setor no pedido = o setor de quem está criando (como era antes)
  const setor = await setorValido(req.body?.setorId ?? req.atendente.setorId, res);
  if (!setor) return;

  const nova = await prisma.atendente.create({
    data: {
      nome,
      usuario,
      email,
      admin: req.body?.admin === true,
      senhaHash: await bcrypt.hash(senha, 10),
      precisaTrocarSenha: true, // a senha foi o admin que escolheu
      setorId: setor.id,
    },
    include: { setor: true },
  });
  await registrar(req.atendente.id, "criou_atendente", { detalhe: `${usuario} (${setor.nome})` });
  res.status(201).json(semSenha(nova));
});

// PATCH /api/admin/atendentes/:id — muda nome, e-mail, setor, admin ou ativa/desativa.
// setoresExtras: [ids] = os OUTROS setores em que ela também atende (troca a lista inteira).
// Desativar ou tirar o admin derruba os logins dela na hora (sessaoVersao).
rotasAdmin.patch("/atendentes/:id", async (req, res) => {
  const alvo = await buscarAtendente(req, res);
  if (!alvo) return;
  const ehEu = alvo.id === req.atendente.id;
  const { nome, email, admin, ativo, setorId, setoresExtras } = req.body ?? {};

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

  // ---- Setores: o principal (setorId) e os extras (setoresExtras: [ids]) ----
  // Os de antes e os de depois; se ela PERDER algum setor, não pode estar atendendo conversa dele
  // (a conversa ficaria "presa" com uma pessoa que não enxerga mais aquele setor).
  const atual = await prisma.atendente.findUnique({ where: { id: alvo.id }, include: { setoresExtras: true } });
  const antes = [atual.setorId, ...atual.setoresExtras.map((x) => x.id)];
  let principal = atual.setorId;
  if (setorId !== undefined && Number(setorId) !== alvo.setorId) {
    const setor = await setorValido(setorId, res);
    if (!setor) return;
    principal = setor.id;
    dados.setorId = setor.id;
  }
  let extras = atual.setoresExtras.map((x) => x.id);
  if (setoresExtras !== undefined) {
    if (!Array.isArray(setoresExtras) || setoresExtras.length > 50) {
      return res.status(400).json({ erro: "Setores extras: mande uma lista de ids." });
    }
    extras = [...new Set(setoresExtras.map(Number))];
    const existem = extras.every(Number.isInteger) ? await prisma.setor.count({ where: { id: { in: extras } } }) : -1;
    if (existem !== extras.length) {
      return res.status(400).json({ erro: "Algum dos setores escolhidos não existe." });
    }
  }
  extras = extras.filter((id) => id !== principal); // o principal não se repete nos extras
  const depois = [principal, ...extras];
  const mudouSetores = antes.length !== depois.length || antes.some((id) => !depois.includes(id));
  if (mudouSetores) {
    const perdidos = antes.filter((id) => !depois.includes(id));
    if (perdidos.length) {
      const atendendo = await prisma.atendimento.count({
        where: { atendenteId: alvo.id, status: "EM_ATENDIMENTO", setorId: { in: perdidos } },
      });
      if (atendendo > 0) {
        return res.status(409).json({
          erro: `${alvo.nome} está com ${atendendo} conversa(s) em atendimento num setor que ela vai perder. Devolva ou encerre antes.`,
        });
      }
    }
    dados.setoresExtras = { set: extras.map((id) => ({ id })) };
    // Derruba o login: o painel aberto ainda está "ouvindo" os setores antigos (tempo real)
    dados.sessaoVersao = { increment: 1 };
  }

  const atualizado = await prisma.atendente.update({
    where: { id: alvo.id },
    data: dados,
    include: { setor: true, setoresExtras: { orderBy: { id: "asc" } } },
  });
  // Login derrubado: fecha também o "tempo real" que o painel dela já tinha aberto
  if (dados.sessaoVersao) desconectarAtendente(alvo.id);
  await registrar(req.atendente.id, "alterou_atendente", {
    detalhe: `${alvo.usuario}: ${Object.keys(dados).join(", ")}`,
  });
  res.json(semSenha(atualizado));
});

// POST /api/admin/atendentes/:id/senha — o admin define uma nova senha provisória para a conta
rotasAdmin.post("/atendentes/:id/senha", async (req, res) => {
  const alvo = await buscarAtendente(req, res);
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
  desconectarAtendente(alvo.id); // o painel aberto com a senha antiga para de receber avisos
  await registrar(req.atendente.id, "redefiniu_senha", { detalhe: alvo.usuario });
  res.json({ ok: true });
});

// ---------- LGPD: direitos do titular dos dados ----------
// O contato precisa ter conversado com o MEU setor
async function contatoDoSetor(req, res) {
  const id = Number(req.params.id);
  const existe = await prisma.atendimento.findFirst({
    where: { contatoId: id, setorId: { in: req.atendente.setores } },
  });
  if (!existe) res.status(404).json({ erro: "Contato não encontrado." });
  return existe ? id : null;
}

// GET /api/admin/contatos/:id/exportar → tudo o que guardamos sobre a pessoa (JSON)
rotasAdmin.get("/contatos/:id/exportar", async (req, res) => {
  const id = await contatoDoSetor(req, res);
  if (!id) return;
  const dados = await exportarDadosDoContato(id);
  await registrar(req.atendente.id, "exportou_dados_contato", { detalhe: `contato ${id}` });
  // Content-Disposition: o navegador baixa como arquivo em vez de mostrar na tela
  res.set("Content-Disposition", `attachment; filename="dados-contato-${id}.json"`);
  res.json(dados);
});

// DELETE /api/admin/contatos/:id  { confirmacao: "APAGAR" } → apaga tudo da pessoa
rotasAdmin.delete("/contatos/:id", async (req, res) => {
  // Pedimos a palavra "APAGAR" para ninguém apagar por um clique sem querer
  if (req.body?.confirmacao !== "APAGAR") {
    return res.status(400).json({ erro: 'Para confirmar, envie a palavra "APAGAR".' });
  }
  const id = await contatoDoSetor(req, res);
  if (!id) return;
  const resultado = await apagarDadosDoContato(id);
  // O registro guarda SÓ os números (não o nome nem o telefone: esses foram apagados)
  await registrar(req.atendente.id, "apagou_dados_contato", {
    detalhe: `${resultado.atendimentos} atendimento(s), ${resultado.mensagens} mensagem(ns), ${resultado.pacientes} paciente(s)`,
  });
  for (const setorId of req.atendente.setores) emitir(setorId, "atualizou", {});
  res.json(resultado);
});

// Registro de acesso: as ações mais recentes primeiro, 20 por página.
// Mostra as ações das pessoas do MEU setor e as do "sistema" (ex.: prazo de guarda).
const REGISTROS_POR_PAGINA = 20;

// GET /api/admin/registros?pagina=1 — registro de acesso (LGPD) do MEU setor, 20 por página.
// Entram também as ações sem atendente (atendenteId vazio), como a limpeza automática.
rotasAdmin.get("/registros", async (req, res) => {
  const where = { OR: [{ atendente: { setorId: req.atendente.setorId } }, { atendenteId: null }] };
  const total = await prisma.registroAcesso.count({ where }); // o MESMO filtro da lista
  const { pagina, totalPaginas, skip, take } = calcularPagina(req.query.pagina, total, REGISTROS_POR_PAGINA);

  const registros = await prisma.registroAcesso.findMany({
    where,
    include: { atendente: true },
    orderBy: { id: "desc" }, // o id é único: não precisa de desempate
    skip,
    take,
  });
  res.json({
    itens: registros.map((r) => ({
      quando: r.criadoEm,
      quem: r.atendente?.nome ?? "sistema",
      acao: r.acao,
      atendimentoId: r.atendimentoId,
      detalhe: r.detalhe,
    })),
    pagina,
    totalPaginas,
    total,
  });
});
