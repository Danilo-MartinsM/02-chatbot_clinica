// ============================================================
// lgpd.js — direitos dos titulares e prazo de guarda (Lei 13.709/2018).
//
//   exportarDadosDoContato → "quero saber que dados vocês têm de mim" (acesso/portabilidade)
//   apagarDadosDoContato   → "quero que apaguem meus dados" (eliminação)
//   limparAntigos          → apaga sozinho as conversas encerradas há mais de N dias
//
// ⚠ Antes de ligar a limpeza automática (DIAS_GUARDA no .env), a clínica precisa
// decidir o prazo com quem cuida da parte jurídica: algumas informações de saúde
// podem ter prazos mínimos de guarda definidos por conselhos profissionais.
// ============================================================
import { prisma } from "./db.js";
import { registrar } from "./registro.js";
import { apagarAnexo } from "./anexos.js";

// Junta TUDO o que o sistema guarda sobre um contato, num objeto só
export async function exportarDadosDoContato(contatoId) {
  const contato = await prisma.contato.findUnique({
    where: { id: contatoId },
    include: {
      vinculos: { include: { paciente: true } },
      atendimentos: {
        orderBy: { criadoEm: "asc" },
        include: { mensagens: { orderBy: { enviadaEm: "asc" } } },
      },
    },
  });
  if (!contato) return null;

  return {
    geradoEm: new Date().toISOString(),
    contato: {
      nome: contato.nome,
      nomePerfil: contato.nomePerfil, // o nome do perfil do WhatsApp também é um dado guardado
      telefone: contato.telefone,
      perfil: contato.tipo,
      desde: contato.criadoEm,
    },
    pacientes: contato.vinculos.map((v) => ({
      parentesco: v.parentesco,
      nome: v.paciente.nome,
      cpf: v.paciente.cpf,
      carteirinha: v.paciente.numeroCarteirinha,
      endereco: v.paciente.endereco,
      dataNascimento: v.paciente.dataNascimento,
    })),
    atendimentos: contato.atendimentos.map((a) => ({
      inicio: a.criadoEm,
      fim: a.fechadoEm,
      resumo: a.resumoIA,
      dadosColetados: a.dadosColetados,
      mensagens: a.mensagens.map((m) => ({ de: m.remetente, quando: m.enviadaEm, texto: m.texto })),
    })),
  };
}

// Apaga mensagens, atendimentos, vínculos e o contato. Pacientes que ficarem
// sem nenhum contato e sem nenhum atendimento também são apagados.
// $transaction = tudo ou nada: se der erro no meio, nada é apagado.
export async function apagarDadosDoContato(contatoId) {
  const arquivos = []; // anexos a apagar da pasta depois que o banco confirmar
  const resultado = await prisma.$transaction(async (tx) => {
    const contato = await tx.contato.findUnique({
      where: { id: contatoId },
      include: { vinculos: true, atendimentos: { select: { id: true, pacienteId: true } } },
    });
    if (!contato) return null;
    if (contato.fotoArquivo) arquivos.push(contato.fotoArquivo); // a foto do perfil também some

    const idsAtendimentos = contato.atendimentos.map((a) => a.id);
    const idsPacientes = new Set([
      ...contato.vinculos.map((v) => v.pacienteId),
      ...contato.atendimentos.map((a) => a.pacienteId).filter(Boolean),
    ]);

    arquivos.push(...(await arquivosDasConversas(tx, idsAtendimentos)));
    const { count: mensagens } = await tx.mensagem.deleteMany({
      where: { atendimentoId: { in: idsAtendimentos } },
    });
    await tx.atendimento.deleteMany({ where: { id: { in: idsAtendimentos } } });
    await tx.vinculo.deleteMany({ where: { contatoId } });
    await tx.contato.delete({ where: { id: contatoId } });
    const pacientesApagados = await apagarPacientesSemLigacao(tx, [...idsPacientes]);

    return { atendimentos: idsAtendimentos.length, mensagens, pacientes: pacientesApagados };
  });
  await apagarArquivos(arquivos);
  return resultado;
}

// Fotos, áudios e documentos das conversas (os arquivos ficam numa pasta, fora do banco)
async function arquivosDasConversas(tx, idsAtendimentos) {
  const comAnexo = await tx.mensagem.findMany({
    where: { atendimentoId: { in: idsAtendimentos }, anexoArquivo: { not: null } },
    select: { anexoArquivo: true },
  });
  return comAnexo.map((m) => m.anexoArquivo);
}

// Os arquivos só são apagados DEPOIS que o banco confirmou (se algo der errado
// no banco, nada foi apagado e os arquivos continuam lá)
async function apagarArquivos(arquivos) {
  for (const arquivo of arquivos) await apagarAnexo(arquivo);
}

// Apaga, da lista, os pacientes que não têm mais vínculo nem atendimento
async function apagarPacientesSemLigacao(tx, idsPacientes) {
  if (!idsPacientes.length) return 0;
  const { count } = await tx.paciente.deleteMany({
    where: { id: { in: idsPacientes }, vinculos: { none: {} }, atendimentos: { none: {} } },
  });
  return count;
}

// Prazo de guarda: apaga as conversas ENCERRADAS há mais de "dias" dias.
// Contatos que ficarem sem nenhuma conversa também são apagados.
export async function limparAntigos(dias) {
  const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

  const arquivos = [];
  const resultado = await prisma.$transaction(async (tx) => {
    const antigos = await tx.atendimento.findMany({
      where: { status: "FECHADO", fechadoEm: { lt: limite } }, // lt = "menor que" (antes de)
      select: { id: true, contatoId: true, pacienteId: true },
    });
    if (!antigos.length) return { atendimentos: 0, contatos: 0 };

    const ids = antigos.map((a) => a.id);
    arquivos.push(...(await arquivosDasConversas(tx, ids)));
    await tx.mensagem.deleteMany({ where: { atendimentoId: { in: ids } } });
    await tx.atendimento.deleteMany({ where: { id: { in: ids } } });

    // Contatos que ficaram sem nenhum atendimento
    const idsContatos = [...new Set(antigos.map((a) => a.contatoId))];
    const semAtendimento = await tx.contato.findMany({
      where: { id: { in: idsContatos }, atendimentos: { none: {} } },
      include: { vinculos: true },
    });
    const idsPacientes = new Set(antigos.map((a) => a.pacienteId).filter(Boolean));
    for (const contato of semAtendimento) {
      contato.vinculos.forEach((v) => idsPacientes.add(v.pacienteId));
      await tx.vinculo.deleteMany({ where: { contatoId: contato.id } });
      await tx.contato.delete({ where: { id: contato.id } });
    }
    await apagarPacientesSemLigacao(tx, [...idsPacientes]);
    return { atendimentos: ids.length, contatos: semAtendimento.length };
  });
  await apagarArquivos(arquivos);

  if (resultado.atendimentos) {
    registrar(null, "limpeza_automatica", {
      detalhe: `${resultado.atendimentos} atendimento(s) e ${resultado.contatos} contato(s) com mais de ${dias} dias`,
    });
  }
  return resultado;
}

// Liga a limpeza automática se DIAS_GUARDA estiver no .env (roda ao ligar e a cada 6 h)
export function agendarLimpeza() {
  const dias = Number(process.env.DIAS_GUARDA);
  if (!dias || dias < 1) return false;
  const rodar = () =>
    limparAntigos(dias).catch((erro) => console.error("Erro na limpeza automática:", erro.message));
  rodar();
  setInterval(rodar, 6 * 60 * 60 * 1000).unref(); // unref: não impede o servidor de desligar
  return true;
}
