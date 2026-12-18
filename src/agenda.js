// ============================================================
// agenda.js — a AGENDA do celular de cada setor (18/12).
//
// No modo Baileys, o WhatsApp manda para o "aparelho conectado" os contatos salvos no
// celular da clínica (baileys-cliente.js → contatosDaAgenda). Guardamos nome + número
// na tabela ContatoAgenda, e a "Nova conversa" do painel procura ali pelo nome.
//
// Não vira Contato (não aparece na página Contatos, a IA não lê): é só um "caderninho"
// para achar o número. A API oficial da Meta não manda a agenda: lá a busca usa só
// os contatos que já conversaram com a clínica.
// ============================================================
import { prisma } from "./db.js";

const POR_VEZ = 200; // na 1ª conexão chegam centenas de contatos: gravamos em lotes

// contatos: [{ telefone: "5585...", nome: "Dra. Ana" }] → grava (ou atualiza o nome)
export async function guardarAgenda(setorId, contatos) {
  // Sem repetidos no mesmo lote (o último nome vale) e só números com cara de telefone
  const porTelefone = new Map();
  for (const { telefone, nome } of contatos ?? []) {
    const numero = String(telefone ?? "").replace(/\D/g, "");
    const limpo = String(nome ?? "").trim().slice(0, 120);
    if (/^\d{10,15}$/.test(numero) && limpo) porTelefone.set(numero, limpo);
  }
  const lista = [...porTelefone];
  for (let i = 0; i < lista.length; i += POR_VEZ) {
    await prisma.$transaction(
      lista.slice(i, i + POR_VEZ).map(([telefone, nome]) =>
        prisma.contatoAgenda.upsert({
          where: { setorId_telefone: { setorId, telefone } },
          update: { nome },
          create: { setorId, telefone, nome },
        })
      )
    );
  }
  return lista.length;
}
