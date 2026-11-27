// ============================================================
// db.js — a conexão com o banco de dados.
// O PrismaClient é o "garçom" que leva pedidos ao banco:
//   prisma.contato.findUnique(...)  → busca um contato
//   prisma.mensagem.create(...)     → salva uma mensagem
// Criamos UM só e todo o resto do servidor importa este.
// ============================================================
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
