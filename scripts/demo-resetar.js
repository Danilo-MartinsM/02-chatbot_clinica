// ============================================================
// demo-resetar.js — ZERA o banco de DESENVOLVIMENTO para uma demonstração.
//
// O que APAGA: conversas, mensagens, reações, etiquetas aplicadas, contatos,
//   pacientes (e os vínculos), registros de acesso, os arquivos de mídia das
//   conversas (pasta uploads/) e TODAS as contas menos a "danilo".
// O que FICA: os setores e a configuração deles (número, ID da Meta, horário,
//   mensagem fora do horário, respostas rápidas, etiquetas criadas) e a conta
//   "danilo" com a senha atual. Os logins do WhatsApp de teste (.whatsapp-sessoes) não são tocados.
//
// Rodar:  node --env-file=.env scripts/demo-resetar.js --sim
//   (sem o --sim ele só mostra o que faria; é de propósito, para ninguém apagar sem querer)
// Normalmente você nem roda este sozinho: "npm run demo" roda este e depois o demo-popular.js.
//
// SEGURANÇA: só roda no banco local do "npm run dev" (localhost:5433, banco "clinica").
// Recusa o banco de testes (clinica_teste) e qualquer servidor de fora (produção).
// ============================================================
import { readdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { prisma } from "../src/db.js";
import { PASTA_ANEXOS } from "../src/anexos.js";

// A conta que sobrevive (o admin da clínica)
export const CONTA_QUE_FICA = "danilo";

// Confere se o banco é mesmo o de desenvolvimento. Devolve o motivo da recusa, ou null.
export function motivoParaRecusar(urlDoBanco, ambiente) {
  if (ambiente === "production") return "NODE_ENV=production: isto nunca roda em produção.";
  if (!urlDoBanco) return "Falta a DATABASE_URL (rode com --env-file=.env).";
  let url;
  try {
    url = new URL(urlDoBanco);
  } catch {
    return "A DATABASE_URL não é um endereço válido.";
  }
  const nomeDoBanco = url.pathname.replace(/^\//, "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) return `O banco não é local (${url.hostname}).`;
  if (url.port !== "5433") return `A porta não é a do banco de desenvolvimento (5433), é ${url.port || "a padrão"}.`;
  if (nomeDoBanco !== "clinica") return `O banco não é o de desenvolvimento ("clinica"), é "${nomeDoBanco}".`;
  return null;
}

// Só executa quando chamado direto (o demo-popular.js importa as funções acima)
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const recusa = motivoParaRecusar(process.env.DATABASE_URL, process.env.NODE_ENV);
  if (recusa) {
    console.error(`Recusado: ${recusa}`);
    process.exit(1);
  }
  await zerar({ deVerdade: process.argv.includes("--sim") });
  await prisma.$disconnect();
}

// Apaga tudo o que está listado no topo do arquivo. Com deVerdade=false só CONTA o que apagaria.
export async function zerar({ deVerdade }) {
  const dono = await prisma.atendente.findUnique({ where: { usuario: CONTA_QUE_FICA } });
  if (!dono) throw new Error(`A conta "${CONTA_QUE_FICA}" não existe: não vou apagar as outras.`);

  const contas = await prisma.atendente.findMany({ where: { usuario: { not: CONTA_QUE_FICA } } });
  const arquivos = await readdir(PASTA_ANEXOS).catch(() => []); // pasta pode nem existir
  const resumo = {
    conversas: await prisma.atendimento.count(),
    mensagens: await prisma.mensagem.count(),
    contatos: await prisma.contato.count(),
    registros: await prisma.registroAcesso.count(),
    contasApagadas: contas.map((c) => c.usuario),
    arquivosDeMidia: arquivos.length,
  };

  if (!deVerdade) {
    console.log("Isto seria apagado (rode com --sim para apagar de verdade):", resumo);
    return resumo;
  }

  // TRUNCATE esvazia as tabelas de uma vez e "RESTART IDENTITY" volta a numeração para 1
  // (a demonstração começa na conversa nº 1). Só tabelas de DADOS: setores e contas ficam.
  await prisma.$executeRawUnsafe(
    `TRUNCATE "Reacao", "AtendimentoEtiqueta", "Mensagem", "Atendimento", "Vinculo",
              "Paciente", "Contato", "RegistroAcesso" RESTART IDENTITY`
  );
  // As outras contas (as conversas e os registros delas já foram embora acima)
  await prisma.atendente.deleteMany({ where: { usuario: { not: CONTA_QUE_FICA } } });
  // Fotos e arquivos das conversas antigas: podem ter dados de saúde de verdade
  for (const arquivo of arquivos) await unlink(join(PASTA_ANEXOS, arquivo)).catch(() => {});

  console.log("Apagado:", resumo);
  return resumo;
}
