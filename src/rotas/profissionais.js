// ============================================================
// rotas/profissionais.js — cadastro dos PROFISSIONAIS DE SAÚDE (médicos, enfermeiros,
// fisioterapeutas...) que acompanham os pacientes.
//
//   GET   /api/profissionais?busca=ana    → lista (nome, função, especialidade, registro),
//                                           com quantos pacientes cada um acompanha
//   GET   /api/profissionais/funcoes      → as funções já usadas (para sugerir ao digitar)
//   POST  /api/profissionais              → cadastra  { nome, funcao, especialidade, registro, telefone, observacoes }
//   PATCH /api/profissionais/:id          → corrige os dados
//
// Ligar um profissional a um paciente fica em rotas/pacientes.js (/:id/profissionais).
// Hoje é usado pela ficha do paciente; a página própria dos profissionais (com quem cada
// um atende) vem depois e já pode usar estas rotas.
// Quem pode: qualquer pessoa da equipe logada (são dados de trabalho, não do paciente).
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { conferirIds } from "./id-valido.js";
import { texto } from "./contatos.js";

export const rotasProfissionais = Router();
conferirIds(rotasProfissionais, "id");

// Funções mais comuns no home care: aparecem como sugestão no campo (dá para escrever outra)
export const FUNCOES_COMUNS = [
  "Médico(a)", "Enfermeiro(a)", "Técnico(a) de enfermagem", "Fisioterapeuta", "Fonoaudiólogo(a)",
  "Nutricionista", "Psicólogo(a)", "Terapeuta ocupacional", "Assistente social", "Cuidador(a)",
];

// Lê os campos do corpo. Só entram os que vieram (PATCH parcial). Devolve { campos } ou { erro }.
export function lerProfissional(corpo, { exigir }) {
  const campos = {};
  for (const [chave, maximo] of [
    ["nome", 120], ["funcao", 60], ["especialidade", 80], ["registro", 40], ["telefone", 30], ["observacoes", 1000],
  ]) {
    const valor = texto(corpo?.[chave], maximo);
    if (valor !== undefined) campos[chave] = valor;
  }
  if ((exigir || "nome" in campos) && !campos.nome) return { erro: "Escreva o nome do profissional." };
  if ((exigir || "funcao" in campos) && !campos.funcao) return { erro: "Escreva a função (médico, enfermeira...)." };
  return { campos };
}

// O que a página recebe de cada profissional
export function profissionalParaPagina(p) {
  return {
    id: p.id,
    nome: p.nome,
    funcao: p.funcao,
    especialidade: p.especialidade,
    registro: p.registro,
    telefone: p.telefone,
    observacoes: p.observacoes,
  };
}

rotasProfissionais.get("/", async (req, res) => {
  const busca = String(req.query.busca ?? "").trim().slice(0, 80);
  const onde = busca
    ? {
        OR: ["nome", "funcao", "especialidade", "registro", "telefone"].map((campo) => ({
          [campo]: { contains: busca, mode: "insensitive" },
        })),
      }
    : {};
  const profissionais = await prisma.profissional.findMany({
    where: onde,
    include: { _count: { select: { pacientes: true } } },
    orderBy: { nome: "asc" },
    take: 50,
  });
  res.json(profissionais.map((p) => ({ ...profissionalParaPagina(p), pacientes: p._count.pacientes })));
});

rotasProfissionais.get("/funcoes", async (_req, res) => {
  const usadas = await prisma.profissional.findMany({ distinct: ["funcao"], select: { funcao: true } });
  // As comuns primeiro, depois as que a equipe escreveu diferente
  const todas = [...FUNCOES_COMUNS];
  for (const { funcao } of usadas) if (!todas.includes(funcao)) todas.push(funcao);
  res.json(todas);
});

rotasProfissionais.post("/", async (req, res) => {
  const { campos, erro } = lerProfissional(req.body, { exigir: true });
  if (erro) return res.status(400).json({ erro });
  const profissional = await prisma.profissional.create({ data: campos });
  await registrar(req.atendente.id, "cadastrou_profissional", { detalhe: `profissional ${profissional.id}` });
  res.status(201).json(profissionalParaPagina(profissional));
});

rotasProfissionais.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const { campos, erro } = lerProfissional(req.body, { exigir: false });
  if (erro) return res.status(400).json({ erro });
  if (!Object.keys(campos).length) return res.status(400).json({ erro: "Nada para salvar." });
  const existe = await prisma.profissional.findUnique({ where: { id }, select: { id: true } });
  if (!existe) return res.status(404).json({ erro: "Profissional não encontrado." });
  const profissional = await prisma.profissional.update({ where: { id }, data: campos });
  await registrar(req.atendente.id, "editou_profissional", {
    detalhe: `profissional ${id}: ${Object.keys(campos).join(", ")}`, // só os nomes dos campos
  });
  res.json(profissionalParaPagina(profissional));
});
