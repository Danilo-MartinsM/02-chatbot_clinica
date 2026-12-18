// ============================================================
// rotas/pacientes.js — a página PACIENTES do painel (pacientes.html).
//
//   GET   /api/pacientes?busca=rosa&pagina=2       → lista (20 por página), conversa mais recente primeiro
//         filtros: &plano=Unimed  &comSugestoes=1 (a IA deixou algo esperando a equipe)
//   GET   /api/pacientes/:id                       → ficha: dados, contatos, remédios, alergias,
//                                                   cuidados, sugestões da IA e conversas
//   POST  /api/pacientes                           → cadastra um paciente à mão  { nome, ..., contatoId?, parentesco? }
//   PATCH /api/pacientes/:id                       → corrige os dados (nome, CPF, plano..., observações)
//   POST  /api/pacientes/:id/contatos              → liga um contato  { contatoId, parentesco }
//   PATCH /api/pacientes/:id/contatos/:contatoId   → muda o parentesco ("filha", "médico")
//   DELETE /api/pacientes/:id/contatos/:contatoId  → desfaz a ligação (ligou o contato errado)
//   POST  /api/pacientes/:id/profissionais         → liga um profissional  { profissionalId, papel }
//                                                   ou cadastra e liga  { novo: { nome, funcao, ... }, papel }
//   PATCH /api/pacientes/:id/profissionais/:profissionalId → muda o papel ("médico responsável")
//   DELETE /api/pacientes/:id/profissionais/:profissionalId → deixou de acompanhar (tira da ficha)
//   POST  /api/pacientes/:id/conferir              → ✓ nos dados "a conferir"
//   POST  /api/pacientes/:id/sugestoes/:campo      → Usar / Ignorar sugestão de um DADO
//
//   Ficha clínica (remédios, alergias, cuidados e equipamentos):
//   POST  /api/pacientes/:id/itens                 → a equipe adiciona  { tipo, nome, dose, comoUsar, observacao }
//   PATCH /api/pacientes/:id/itens/:itemId         → corrige
//   POST  /api/pacientes/:id/itens/:itemId/suspender → parou (fica guardado com a data)
//   POST  /api/pacientes/:id/itens/:itemId/reativar  → voltou
//   POST  /api/pacientes/:id/itens/:itemId/aceitar   → sugestão da IA vira item (pode corrigir antes)
//   POST  /api/pacientes/:id/itens/:itemId/ignorar   → sugestão recusada (a IA não sugere de novo)
//   DELETE /api/pacientes/:id/itens/:itemId          → apaga (só para o que foi escrito por engano;
//                                                      remédio que PAROU se suspende, para ficar o histórico)
//
// Pacientes é a página PRINCIPAL da ficha (decisão do Danilo, 18/12): a equipe cadastra e mantém
// à mão; Contatos serve para ligar quem fala por quem.
// QUEM VÊ: todos os setores (como Contatos). QUEM EDITA: quem é de um setor que já conversou
// com um contato deste paciente (ou sobre ele); o admin edita todos. Paciente sem nenhuma
// conversa ainda (cadastrado à mão): qualquer atendente edita.
// A IA NUNCA grava remédio, alergia ou cuidado direto: só deixa SUGESTÕES (src/ficha-ia.js).
// ============================================================
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { COM_ACENTO, SEM_ACENTO, padraoParaLike } from "../trecho.js";
import { calcularPagina } from "../paginacao.js";
import { registrar } from "../registro.js";
import { conferirIds } from "./id-valido.js";
import { lerProfissional, profissionalParaPagina } from "./profissionais.js";
import { CAMPOS_PACIENTE, controleAoEditar } from "../dados-ia.js";
import {
  dataParaTexto, fotoDoContato, controleParaPagina, texto, lerPaciente, listaDeCampos,
  cpfRepetido, ERRO_CPF_REPETIDO, conferir, decidirSugestao,
} from "./contatos.js";

export const rotasPacientes = Router();
conferirIds(rotasPacientes, "id", "itemId", "contatoId", "profissionalId");

const POR_PAGINA = 20;
const TIPOS = ["REMEDIO", "ALERGIA", "CUIDADO"];

// As conversas que contam como "deste paciente": as que foram marcadas com ele, e as dos
// contatos ligados a ele que não foram marcadas com NENHUM paciente (ex.: a triagem não terminou).
// Conversas de um médico sobre OUTRO paciente ficam de fora.
function conversasDoPaciente(pacienteId, contatoIds) {
  return { OR: [{ pacienteId }, { contatoId: { in: contatoIds }, pacienteId: null }] };
}

// Busca o paciente com os contatos ligados. null = não existe.
export function buscarPaciente(id, include = {}) {
  return prisma.paciente.findUnique({
    where: { id },
    include: { vinculos: { include: { contato: true } }, ...include },
  });
}

// Pode editar? admin sempre; atendente se alguma conversa do paciente é de um setor dela.
export async function podeEditarPaciente(req, paciente) {
  if (req.atendente.admin) return true;
  const contatoIds = paciente.vinculos.map((v) => v.contatoId);
  const doPaciente = conversasDoPaciente(paciente.id, contatoIds);
  const umaDoMeuSetor = await prisma.atendimento.findFirst({
    where: { ...doPaciente, setorId: { in: req.atendente.setores } },
    select: { id: true },
  });
  if (umaDoMeuSetor) return true;
  // Nenhuma conversa ainda (cadastrado à mão, sem contato que já escreveu): ninguém "é dono"
  return !(await prisma.atendimento.findFirst({ where: doPaciente, select: { id: true } }));
}

// Para as rotas que MUDAM algo: responde 404/403 e devolve null quando não pode
async function pacienteEditavel(req, res) {
  const paciente = await buscarPaciente(Number(req.params.id));
  if (!paciente) {
    res.status(404).json({ erro: "Paciente não encontrado." });
    return null;
  }
  if (!(await podeEditarPaciente(req, paciente))) {
    res.status(403).json({ erro: "Só quem atende nos setores deste paciente pode editar." });
    return null;
  }
  return paciente;
}

// ---------- Lista ----------
// SQL "na mão" pelo mesmo motivo da lista de Contatos: ordenar pela conversa mais recente e
// buscar sem acento. Os ${...} viram parâmetros separados (sem SQL injection).
function condicoes(query) {
  const partes = [];
  const busca = String(query.busca ?? "").trim().slice(0, 100);
  if (busca) {
    const padrao = padraoParaLike(busca);
    const numeros = busca.replace(/\D/g, "");
    partes.push(Prisma.sql`AND (
         lower(translate(p."nome", ${COM_ACENTO}, ${SEM_ACENTO})) LIKE ${padrao} ESCAPE '!'
      OR lower(coalesce(p."numeroCarteirinha", '')) LIKE ${padrao} ESCAPE '!'
      ${numeros.length >= 3 ? Prisma.sql`OR p."cpf" LIKE ${"%" + numeros + "%"}` : Prisma.empty})`);
  }
  const plano = String(query.plano ?? "").trim().slice(0, 80);
  if (plano) partes.push(Prisma.sql`AND lower(trim(p."plano")) = lower(${plano})`);
  if (query.comSugestoes === "1") {
    partes.push(Prisma.sql`AND (p."sugestoesIA" IS NOT NULL OR EXISTS (
      SELECT 1 FROM "PacienteItem" i WHERE i."pacienteId" = p."id" AND i."situacao" = 'SUGERIDO'))`);
  }
  return partes.length ? Prisma.join(partes, " ") : Prisma.empty;
}

rotasPacientes.get("/", async (req, res) => {
  const filtros = condicoes(req.query);
  const [{ total }] = await prisma.$queryRaw`SELECT COUNT(*)::int AS total FROM "Paciente" p WHERE TRUE ${filtros}`;
  const { pagina, totalPaginas, skip, take } = calcularPagina(req.query.pagina, total, POR_PAGINA);
  // A conversa mais recente do paciente (marcada com ele, ou de um contato dele sem paciente)
  const linhas = await prisma.$queryRaw`
    SELECT p."id",
           (SELECT MAX(a."criadoEm") FROM "Atendimento" a
             WHERE a."pacienteId" = p."id"
                OR (a."pacienteId" IS NULL AND a."contatoId" IN (SELECT v."contatoId" FROM "Vinculo" v WHERE v."pacienteId" = p."id"))
           ) AS "ultimaConversa"
      FROM "Paciente" p
     WHERE TRUE ${filtros}
     ORDER BY "ultimaConversa" DESC NULLS LAST, p."nome", p."id"
     LIMIT ${take} OFFSET ${skip}`;

  const pacientes = await prisma.paciente.findMany({
    where: { id: { in: linhas.map((l) => l.id) } },
    include: {
      vinculos: { include: { contato: { select: { id: true, nome: true, nomePerfil: true, telefone: true } } } },
      itens: { where: { situacao: { in: ["ATIVO", "SUGERIDO"] } }, select: { tipo: true, situacao: true } },
    },
  });
  const porId = new Map(pacientes.map((p) => [p.id, p]));
  if (req.query.busca && pagina === 1) await registrar(req.atendente.id, "buscou_pacientes", { detalhe: `${total} resultado(s)` });

  res.json({
    itens: linhas.map(({ id, ultimaConversa }) => {
      const p = porId.get(id);
      return {
        id: p.id,
        nome: p.nome,
        dataNascimento: dataParaTexto(p.dataNascimento),
        plano: p.plano,
        // Quem fala por ele: "Camila (filha)"
        contatos: p.vinculos.map((v) => ({ nome: v.contato.nome || v.contato.nomePerfil || v.contato.telefone, parentesco: v.parentesco })),
        remedios: p.itens.filter((i) => i.tipo === "REMEDIO" && i.situacao === "ATIVO").length,
        alergias: p.itens.filter((i) => i.tipo === "ALERGIA" && i.situacao === "ATIVO").length,
        temSugestoes: Boolean(p.sugestoesIA) || p.itens.some((i) => i.situacao === "SUGERIDO"),
        ultimaConversa,
      };
    }),
    pagina,
    totalPaginas,
    total,
  });
});

// Os planos que existem no cadastro (para o filtro). Antes da "/:id".
rotasPacientes.get("/planos", async (_req, res) => {
  const linhas = await prisma.$queryRaw`
    SELECT MIN(trim("plano")) AS "plano" FROM "Paciente"
     WHERE trim(coalesce("plano", '')) <> '' GROUP BY lower(trim("plano")) ORDER BY 1`;
  res.json(linhas.map((l) => l.plano));
});

// ---------- Ficha ----------
// Um item da ficha clínica no formato da página
function itemParaPagina(i) {
  return {
    id: i.id,
    tipo: i.tipo,
    situacao: i.situacao,
    nome: i.nome,
    dose: i.dose,
    comoUsar: i.comoUsar,
    observacao: i.observacao,
    trechoIA: i.trechoIA, // a frase da conversa em que a IA se baseou (só nas sugestões)
    atendimentoId: i.atendimentoId,
    criadoPor: i.criadoPor?.nome ?? null,
    criadoEm: i.criadoEm,
    suspensoPor: i.suspensoPor?.nome ?? null,
    suspensoEm: i.suspensoEm,
  };
}

rotasPacientes.get("/:id", async (req, res) => {
  const paciente = await buscarPaciente(Number(req.params.id), {
    itens: {
      where: { situacao: { not: "IGNORADO" } }, // as recusadas só servem para a IA não repetir
      include: { criadoPor: { select: { nome: true } }, suspensoPor: { select: { nome: true } } },
      orderBy: [{ situacao: "asc" }, { nome: "asc" }],
    },
    profissionais: { include: { profissional: true }, orderBy: { desde: "asc" } },
  });
  if (!paciente) return res.status(404).json({ erro: "Paciente não encontrado." });
  await registrar(req.atendente.id, "abriu_paciente", { detalhe: `paciente ${paciente.id}` }); // LGPD: quem viu

  const contatoIds = paciente.vinculos.map((v) => v.contatoId);
  const conversas = await prisma.atendimento.findMany({
    where: conversasDoPaciente(paciente.id, contatoIds),
    include: { atendente: { select: { nome: true } }, setor: { select: { nome: true } }, contato: true },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
    take: 100,
  });

  res.json({
    podeEditar: await podeEditarPaciente(req, paciente),
    paciente: {
      id: paciente.id,
      nome: paciente.nome,
      cpf: paciente.cpf,
      numeroCarteirinha: paciente.numeroCarteirinha,
      plano: paciente.plano,
      dataNascimento: dataParaTexto(paciente.dataNascimento),
      endereco: paciente.endereco,
      observacoes: paciente.observacoes,
      ...controleParaPagina(paciente, CAMPOS_PACIENTE),
    },
    contatos: paciente.vinculos.map((v) => ({
      id: v.contato.id,
      nome: v.contato.nome,
      nomePerfil: v.contato.nomePerfil,
      telefone: v.contato.telefone,
      perfil: v.contato.tipo,
      foto: fotoDoContato(v.contato),
      parentesco: v.parentesco,
    })),
    itens: paciente.itens.map(itemParaPagina),
    // Médicos, enfermeiros... que acompanham, com o papel de cada um com ESTE paciente
    profissionais: paciente.profissionais.map((l) => ({
      ...profissionalParaPagina(l.profissional),
      papel: l.papel,
      desde: l.desde,
    })),
    conversas: conversas.map((a) => ({
      id: a.id,
      status: a.status,
      urgente: a.urgente,
      criadoEm: a.criadoEm,
      fechadoEm: a.fechadoEm,
      setor: a.setor.nome,
      atendente: a.atendente?.nome ?? null,
      triagem: a.triagem,
      resumoIA: a.resumoIA,
      // Com quem foi (o paciente pode ter vários contatos: a filha, o médico...)
      contato: a.contato.nome || a.contato.nomePerfil || a.contato.telefone,
      podeAbrir: req.atendente.setores.includes(a.setorId),
    })),
  });
});

// ---------- Cadastrar à mão ----------
// Opcional: contatoId + parentesco para já ligar a quem fala por ele.
rotasPacientes.post("/", async (req, res) => {
  const corpo = req.body ?? {};
  const { campos, erro } = lerPaciente(corpo, { exigirNome: true });
  if (erro) return res.status(400).json({ erro });
  const observacoes = texto(corpo.observacoes, 3000);
  const contatoId = Number(corpo.contatoId) || null;
  if (contatoId && !(await prisma.contato.findUnique({ where: { id: contatoId } }))) {
    return res.status(400).json({ erro: "Contato não encontrado." });
  }
  try {
    const paciente = await prisma.$transaction(async (tx) => {
      // Cadastrado pela equipe: tudo já nasce conferido
      const novo = await tx.paciente.create({ data: { ...campos, observacoes: observacoes ?? null, conferidos: Object.keys(campos) } });
      if (contatoId) {
        await tx.vinculo.create({ data: { contatoId, pacienteId: novo.id, parentesco: texto(corpo.parentesco, 60) ?? null } });
      }
      return novo;
    });
    await registrar(req.atendente.id, "cadastrou_paciente", { detalhe: `paciente ${paciente.id}` });
    res.status(201).json({ id: paciente.id });
  } catch (e) {
    if (cpfRepetido(e)) return res.status(409).json({ erro: ERRO_CPF_REPETIDO });
    throw e;
  }
});

// ---------- Dados do paciente ----------
rotasPacientes.patch("/:id", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const corpo = req.body ?? {};
  const { campos, erro } = lerPaciente(corpo, { exigirNome: false });
  if (erro) return res.status(400).json({ erro });
  const observacoes = texto(corpo.observacoes, 3000);
  const mudou = [...Object.keys(campos), ...(observacoes !== undefined ? ["observacoes"] : [])];
  if (!mudou.length) return res.status(400).json({ erro: "Nada para salvar." });
  try {
    // Editado à mão = conferido (a IA não troca mais) — a mesma regra dos Contatos
    await prisma.paciente.update({
      where: { id: paciente.id },
      data: { ...campos, ...(observacoes !== undefined && { observacoes }), ...controleAoEditar(paciente, Object.keys(campos)) },
    });
  } catch (e) {
    if (cpfRepetido(e)) return res.status(409).json({ erro: ERRO_CPF_REPETIDO });
    throw e;
  }
  await registrar(req.atendente.id, "editou_paciente", { detalhe: `paciente ${paciente.id}: ${listaDeCampos(mudou)}` });
  res.json({ ok: true });
});

rotasPacientes.post("/:id/conferir", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  await conferir(req, res, { tabela: "paciente", registro: paciente, campos: CAMPOS_PACIENTE, acao: "conferiu_dados", detalhe: `paciente ${paciente.id}` });
});

rotasPacientes.post("/:id/sugestoes/:campo", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  await decidirSugestao(req, res, { tabela: "paciente", registro: paciente, campos: CAMPOS_PACIENTE, detalhe: `paciente ${paciente.id}` });
});

// ---------- Contatos ligados (quem fala por ele) ----------
rotasPacientes.post("/:id/contatos", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const contatoId = Number(req.body?.contatoId);
  const contato = Number.isInteger(contatoId) && contatoId > 0 ? await prisma.contato.findUnique({ where: { id: contatoId } }) : null;
  if (!contato) return res.status(400).json({ erro: "Contato não encontrado." });
  if (paciente.vinculos.some((v) => v.contatoId === contatoId)) return res.status(409).json({ erro: "Este contato já está ligado." });
  await prisma.vinculo.create({ data: { contatoId, pacienteId: paciente.id, parentesco: texto(req.body?.parentesco, 60) ?? null } });
  await registrar(req.atendente.id, "ligou_contato_paciente", { detalhe: `paciente ${paciente.id}, contato ${contatoId}` });
  res.status(201).json({ ok: true });
});

rotasPacientes.patch("/:id/contatos/:contatoId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const contatoId = Number(req.params.contatoId);
  if (!paciente.vinculos.some((v) => v.contatoId === contatoId)) return res.status(404).json({ erro: "Contato não ligado." });
  const parentesco = texto(req.body?.parentesco, 60);
  if (parentesco === undefined) return res.status(400).json({ erro: "Nada para salvar." });
  await prisma.vinculo.update({
    where: { contatoId_pacienteId: { contatoId, pacienteId: paciente.id } },
    data: { parentesco },
  });
  await registrar(req.atendente.id, "editou_paciente", { detalhe: `paciente ${paciente.id}, contato ${contatoId}: parentesco` });
  res.json({ ok: true });
});

rotasPacientes.delete("/:id/contatos/:contatoId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const contatoId = Number(req.params.contatoId);
  const apagados = await prisma.vinculo.deleteMany({ where: { contatoId, pacienteId: paciente.id } });
  if (!apagados.count) return res.status(404).json({ erro: "Contato não ligado." });
  await registrar(req.atendente.id, "desligou_contato_paciente", { detalhe: `paciente ${paciente.id}, contato ${contatoId}` });
  res.json({ ok: true });
});

// ---------- Profissionais que acompanham o paciente ----------
// Escolhe um que já está cadastrado (profissionalId) ou cadastra na hora (novo).
rotasPacientes.post("/:id/profissionais", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const corpo = req.body ?? {};
  const papel = texto(corpo.papel, 120) ?? null;
  let profissionalId = Number(corpo.profissionalId);
  if (corpo.novo) {
    const { campos, erro } = lerProfissional(corpo.novo, { exigir: true });
    if (erro) return res.status(400).json({ erro });
    const criado = await prisma.profissional.create({ data: campos });
    await registrar(req.atendente.id, "cadastrou_profissional", { detalhe: `profissional ${criado.id}` });
    profissionalId = criado.id;
  } else {
    const existe = Number.isInteger(profissionalId) && profissionalId > 0
      ? await prisma.profissional.findUnique({ where: { id: profissionalId }, select: { id: true } })
      : null;
    if (!existe) return res.status(400).json({ erro: "Profissional não encontrado." });
    const jaLigado = await prisma.pacienteProfissional.findUnique({
      where: { pacienteId_profissionalId: { pacienteId: paciente.id, profissionalId } },
    });
    if (jaLigado) return res.status(409).json({ erro: "Este profissional já acompanha o paciente." });
  }
  await prisma.pacienteProfissional.create({ data: { pacienteId: paciente.id, profissionalId, papel } });
  await registrar(req.atendente.id, "ligou_profissional_paciente", { detalhe: `paciente ${paciente.id}, profissional ${profissionalId}` });
  res.status(201).json({ ok: true, profissionalId });
});

rotasPacientes.patch("/:id/profissionais/:profissionalId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const papel = texto(req.body?.papel, 120);
  if (papel === undefined) return res.status(400).json({ erro: "Nada para salvar." });
  const atualizados = await prisma.pacienteProfissional.updateMany({
    where: { pacienteId: paciente.id, profissionalId: Number(req.params.profissionalId) },
    data: { papel },
  });
  if (!atualizados.count) return res.status(404).json({ erro: "Este profissional não acompanha o paciente." });
  await registrar(req.atendente.id, "editou_paciente", { detalhe: `paciente ${paciente.id}, profissional ${req.params.profissionalId}: papel` });
  res.json({ ok: true });
});

// Tira da ficha (o cadastro do profissional continua, para os outros pacientes dele)
rotasPacientes.delete("/:id/profissionais/:profissionalId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const apagados = await prisma.pacienteProfissional.deleteMany({
    where: { pacienteId: paciente.id, profissionalId: Number(req.params.profissionalId) },
  });
  if (!apagados.count) return res.status(404).json({ erro: "Este profissional não acompanha o paciente." });
  await registrar(req.atendente.id, "desligou_profissional_paciente", { detalhe: `paciente ${paciente.id}, profissional ${req.params.profissionalId}` });
  res.json({ ok: true });
});

// ---------- Ficha clínica: remédios, alergias, cuidados ----------
// Lê os campos de um item. Só entram os que vieram (para o PATCH). Devolve { campos } ou { erro }.
function lerItem(corpo, { exigirNome }) {
  const campos = {};
  const nome = texto(corpo.nome, 120);
  if (nome !== undefined) campos.nome = nome;
  if ((exigirNome || nome !== undefined) && !nome) return { erro: "Escreva o nome." };
  for (const [chave, maximo] of [["dose", 80], ["comoUsar", 200], ["observacao", 500]]) {
    const valor = texto(corpo[chave], maximo);
    if (valor !== undefined) campos[chave] = valor;
  }
  return { campos };
}

// O item deste paciente (senão 404)
async function itemDoPaciente(req, res, paciente) {
  const item = await prisma.pacienteItem.findFirst({ where: { id: Number(req.params.itemId), pacienteId: paciente.id } });
  if (!item) res.status(404).json({ erro: "Item não encontrado." });
  return item;
}

const NOME_TIPO = { REMEDIO: "remédio", ALERGIA: "alergia", CUIDADO: "cuidado" };
const detalheItem = (paciente, item, extra = "") =>
  `paciente ${paciente.id}, ${NOME_TIPO[item.tipo]} ${item.id}${extra}`; // nunca o nome do remédio (LGPD)

rotasPacientes.post("/:id/itens", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const corpo = req.body ?? {};
  if (!TIPOS.includes(corpo.tipo)) return res.status(400).json({ erro: "Tipo inválido." });
  const { campos, erro } = lerItem(corpo, { exigirNome: true });
  if (erro) return res.status(400).json({ erro });
  const item = await prisma.pacienteItem.create({
    data: { ...campos, tipo: corpo.tipo, situacao: "ATIVO", pacienteId: paciente.id, criadoPorId: req.atendente.id },
  });
  await registrar(req.atendente.id, "adicionou_item_paciente", { detalhe: detalheItem(paciente, item) });
  res.status(201).json({ id: item.id });
});

rotasPacientes.patch("/:id/itens/:itemId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const item = await itemDoPaciente(req, res, paciente);
  if (!item) return;
  if (item.situacao === "SUGERIDO" || item.situacao === "IGNORADO") {
    return res.status(400).json({ erro: "Sugestão da IA: use Adicionar ou Ignorar." });
  }
  const { campos, erro } = lerItem(req.body ?? {}, { exigirNome: false });
  if (erro) return res.status(400).json({ erro });
  if (!Object.keys(campos).length) return res.status(400).json({ erro: "Nada para salvar." });
  await prisma.pacienteItem.update({ where: { id: item.id }, data: campos });
  await registrar(req.atendente.id, "editou_item_paciente", { detalhe: detalheItem(paciente, item, `: ${listaDeCampos(Object.keys(campos))}`) });
  res.json({ ok: true });
});

// Suspender / reativar: muda a situação e guarda quem e quando
async function mudarSituacao(req, res, { de, para, acao }) {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const item = await itemDoPaciente(req, res, paciente);
  if (!item) return;
  if (item.situacao !== de) return res.status(400).json({ erro: "Este item não pode mudar assim." });
  const suspenso = para === "SUSPENSO";
  await prisma.pacienteItem.update({
    where: { id: item.id },
    data: { situacao: para, suspensoEm: suspenso ? new Date() : null, suspensoPorId: suspenso ? req.atendente.id : null },
  });
  await registrar(req.atendente.id, acao, { detalhe: detalheItem(paciente, item) });
  res.json({ ok: true });
}

rotasPacientes.post("/:id/itens/:itemId/suspender", (req, res) =>
  mudarSituacao(req, res, { de: "ATIVO", para: "SUSPENSO", acao: "suspendeu_item_paciente" }));
rotasPacientes.post("/:id/itens/:itemId/reativar", (req, res) =>
  mudarSituacao(req, res, { de: "SUSPENSO", para: "ATIVO", acao: "reativou_item_paciente" }));

// Sugestão da IA → Adicionar (a atendente pode corrigir nome/dose antes) ou Ignorar
rotasPacientes.post("/:id/itens/:itemId/aceitar", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const item = await itemDoPaciente(req, res, paciente);
  if (!item) return;
  if (item.situacao !== "SUGERIDO") return res.status(400).json({ erro: "Esta sugestão já foi decidida." });
  const { campos, erro } = lerItem(req.body ?? {}, { exigirNome: false });
  if (erro) return res.status(400).json({ erro });
  // Quem aceitou vira "quem adicionou": a partir daqui o item vale como se a equipe tivesse escrito
  await prisma.pacienteItem.update({
    where: { id: item.id },
    data: { ...campos, situacao: "ATIVO", criadoPorId: req.atendente.id, criadoEm: new Date() },
  });
  await registrar(req.atendente.id, "aceitou_sugestao_item", { detalhe: detalheItem(paciente, item) });
  res.json({ ok: true });
});

rotasPacientes.post("/:id/itens/:itemId/ignorar", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const item = await itemDoPaciente(req, res, paciente);
  if (!item) return;
  if (item.situacao !== "SUGERIDO") return res.status(400).json({ erro: "Esta sugestão já foi decidida." });
  await prisma.pacienteItem.update({ where: { id: item.id }, data: { situacao: "IGNORADO" } });
  await registrar(req.atendente.id, "ignorou_sugestao_item", { detalhe: detalheItem(paciente, item) });
  res.json({ ok: true });
});

// Apagar: só para o que foi escrito por ENGANO. Remédio que parou se SUSPENDE (fica o histórico).
rotasPacientes.delete("/:id/itens/:itemId", async (req, res) => {
  const paciente = await pacienteEditavel(req, res);
  if (!paciente) return;
  const item = await itemDoPaciente(req, res, paciente);
  if (!item) return;
  if (item.situacao === "SUGERIDO" || item.situacao === "IGNORADO") {
    return res.status(400).json({ erro: "Sugestão da IA: use Adicionar ou Ignorar." });
  }
  await prisma.pacienteItem.delete({ where: { id: item.id } });
  await registrar(req.atendente.id, "apagou_item_paciente", { detalhe: detalheItem(paciente, item) });
  res.json({ ok: true });
});
