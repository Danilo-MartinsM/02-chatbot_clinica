// ============================================================
// rotas/setores.js — cadastro de SETORES (só admin).
// Cada setor = um número de WhatsApp da clínica (Central, Enfermagem, Financeiro...).
//
//   GET   /api/admin/setores       → lista, com quantas atendentes ativas cada um tem
//   POST  /api/admin/setores       → cria   { nome, telefoneWhatsapp, whatsappPhoneNumberId }
//   PATCH /api/admin/setores/:id   → altera os mesmos campos (só os que vierem)
//                                     + pedirAvaliacao (true/false): nota de 1 a 5 ao encerrar
//                                     + minutosRetorno (0 a 120): retorno sem IA logo depois de encerrar
//
// Não existe "apagar setor": as conversas antigas apontam para ele (mesma ideia
// de desativar atendente em vez de apagar).
// O server.js (app.js) coloca exigirLogin + exigirAdmin antes de todas.
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { registrar } from "../registro.js";
import { conferirIds } from "./id-valido.js";

export const rotasSetoresAdmin = Router();
conferirIds(rotasSetoresAdmin, "id"); // id que não é número → 404 (veja id-valido.js)

// Retorno sem IA: no máximo 2 horas (depois disso, é um assunto novo e a IA faz a triagem)
const MAX_MINUTOS_RETORNO = 120;

// Tira tudo que não é número: "+55 (11) 98888-7777" → "5511988887777"
const soDigitos = (texto) => String(texto ?? "").replace(/\D/g, "");

// Confere e limpa os campos que vieram no corpo. Devolve { dados } ou { erro }.
// "parcial" = PATCH: só confere o que veio (o que não veio continua como está).
async function validar(corpo, { parcial = false, idAtual = null } = {}) {
  const dados = {};
  // "Os OUTROS setores" (no PATCH, o próprio setor não conta como repetido).
  // Atenção: NOT: { id: undefined } no Prisma vira "NOT (tudo)" e não acharia nada!
  const outros = idAtual ? { NOT: { id: idAtual } } : {};

  if (!parcial || corpo.nome !== undefined) {
    const nome = String(corpo.nome ?? "").trim();
    if (nome.length < 2 || nome.length > 60) return { erro: "Nome do setor: de 2 a 60 caracteres." };
    // Dois setores com o mesmo nome confundiriam o menu de transferir
    const repetido = await prisma.setor.findFirst({
      where: { nome: { equals: nome, mode: "insensitive" }, ...outros },
    });
    if (repetido) return { erro: "Já existe um setor com esse nome.", status: 409 };
    dados.nome = nome;
  }

  if (!parcial || corpo.telefoneWhatsapp !== undefined) {
    const telefone = soDigitos(corpo.telefoneWhatsapp);
    // Com DDI e DDD: 55 + 11 + 9 dígitos = 13 (aceitamos de 10 a 15)
    if (telefone.length < 10 || telefone.length > 15) {
      return { erro: "Número do WhatsApp: com DDI e DDD, ex.: 55 11 98888-7777." };
    }
    dados.telefoneWhatsapp = telefone;
  }

  if (corpo.whatsappPhoneNumberId !== undefined) {
    // Opcional: vazio = ainda não ligado na Meta
    const idMeta = soDigitos(corpo.whatsappPhoneNumberId);
    dados.whatsappPhoneNumberId = idMeta || null;
  }

  // Avaliação de 1 a 5 depois do atendimento (liga/desliga). Só aceita true ou false.
  if (corpo.pedirAvaliacao !== undefined) {
    if (typeof corpo.pedirAvaliacao !== "boolean") return { erro: "Avaliação: ligada ou desligada." };
    dados.pedirAvaliacao = corpo.pedirAvaliacao;
  }

  // Retorno: até quantos minutos depois do encerramento a mensagem nova vai direto para a fila
  // (sem a IA). 0 = desligado. Number.isInteger barra "10", 2.5, NaN...
  if (corpo.minutosRetorno !== undefined) {
    const minutos = corpo.minutosRetorno;
    if (!Number.isInteger(minutos) || minutos < 0 || minutos > MAX_MINUTOS_RETORNO) {
      return { erro: `Retorno: de 0 (desligado) a ${MAX_MINUTOS_RETORNO} minutos.` };
    }
    dados.minutosRetorno = minutos;
  }

  // Número e ID da Meta são únicos: cada número pertence a UM setor
  const conflito = await prisma.setor.findFirst({
    where: {
      ...outros,
      OR: [
        ...(dados.telefoneWhatsapp ? [{ telefoneWhatsapp: dados.telefoneWhatsapp }] : []),
        ...(dados.whatsappPhoneNumberId ? [{ whatsappPhoneNumberId: dados.whatsappPhoneNumberId }] : []),
      ],
    },
  });
  if (conflito && (dados.telefoneWhatsapp || dados.whatsappPhoneNumberId)) {
    return { erro: `Esse número (ou ID da Meta) já é do setor ${conflito.nome}.`, status: 409 };
  }

  return { dados };
}

// GET /api/admin/setores — todos os setores, com quantas atendentes ativas cada um tem
rotasSetoresAdmin.get("/setores", async (_req, res) => {
  const setores = await prisma.setor.findMany({
    orderBy: { id: "asc" },
    // _count = "conte as atendentes ativas de cada setor" sem trazer a lista inteira
    // (as que têm o setor como principal + as que também atendem nele)
    include: { _count: { select: { atendentes: { where: { ativo: true } }, atendentesExtras: { where: { ativo: true } } } } },
  });
  res.json(
    setores.map((s) => ({
      id: s.id,
      nome: s.nome,
      telefoneWhatsapp: s.telefoneWhatsapp,
      whatsappPhoneNumberId: s.whatsappPhoneNumberId,
      pedirAvaliacao: s.pedirAvaliacao,
      minutosRetorno: s.minutosRetorno,
      atendentesAtivas: s._count.atendentes + s._count.atendentesExtras,
    }))
  );
});

// POST /api/admin/setores — cria um setor (nome, número do WhatsApp, ID da Meta)
rotasSetoresAdmin.post("/setores", async (req, res) => {
  const { dados, erro, status } = await validar(req.body ?? {});
  if (erro) return res.status(status ?? 400).json({ erro });

  const setor = await prisma.setor.create({ data: dados });
  await registrar(req.atendente.id, "criou_setor", { detalhe: setor.nome });
  res.status(201).json(setor);
});

// PATCH /api/admin/setores/:id — muda os dados do setor (o número não pode repetir em outro)
rotasSetoresAdmin.patch("/setores/:id", async (req, res) => {
  const id = Number(req.params.id);
  const atual = await prisma.setor.findUnique({ where: { id: Number.isInteger(id) ? id : -1 } });
  if (!atual) return res.status(404).json({ erro: "Setor não encontrado." });

  const { dados, erro, status } = await validar(req.body ?? {}, { parcial: true, idAtual: id });
  if (erro) return res.status(status ?? 400).json({ erro });

  const setor = await prisma.setor.update({ where: { id }, data: dados });
  await registrar(req.atendente.id, "alterou_setor", {
    detalhe: `${atual.nome}: ${Object.keys(dados).join(", ") || "nada"}`,
  });
  res.json(setor);
});
