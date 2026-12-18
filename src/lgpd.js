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

// Vínculo que diz que o contato É o paciente (gravado assim pelo conversa.js).
// Mesmo texto de ligacaoSemParentesco("PACIENTE"), em src/conversa.js.
const O_PROPRIO_PACIENTE = "o próprio paciente";

// ⚠ TEXTO PARA A CLÍNICA REVISAR com quem cuida da parte jurídica antes de usar de verdade.
// O art. 19 da LGPD pede uma "declaração clara e completa": não basta mandar os dados,
// é preciso dizer PARA QUE são usados, DE ONDE vieram e COM QUEM são compartilhados.
function sobreOsDados() {
  const dias = Number(process.env.DIAS_GUARDA);
  return {
    finalidade:
      "Organizar e prestar o seu atendimento pelo WhatsApp: entender o pedido, encaminhar para a equipe certa e responder.",
    origem:
      "Informados por você nas conversas pelo WhatsApp. O nome e a foto do perfil vêm do próprio WhatsApp.",
    compartilhamento: [
      "WhatsApp (Meta): é por onde as mensagens são enviadas e recebidas.",
      "Google (assistente virtual Gemini): o texto da conversa é enviado durante a triagem automática, " +
        "para entender o seu pedido. Fotos, áudios e documentos não são enviados para a assistente.",
    ],
    guarda:
      dias >= 1
        ? `As conversas encerradas são apagadas automaticamente depois de ${dias} dias.`
        : "Pelo tempo necessário ao atendimento e às obrigações legais da clínica.",
    direitos:
      "Você pode pedir a correção ou a eliminação destes dados escrevendo para o mesmo número.",
  };
}

// Junta o que o sistema guarda sobre um contato, para entregar ao TITULAR (a própria pessoa).
// Cuidados (LGPD):
//   - Dados cadastrais de um paciente que é OUTRA pessoa (ex.: a mãe de quem escreve) NÃO entram:
//     o cadastro do paciente é compartilhado e pode ter sido preenchido por outro familiar.
//     O que ESTE contato informou sobre o paciente aparece nos atendimentos ("dadosColetados"),
//     que a IA anotou só a partir das conversas dele.
//   - Notas internas (remetente SISTEMA, ex.: "Fulana transferiu de X para Y") não entram.
//   - Mensagens apagadas ou editadas entram, com a marcação (o texto continua guardado).
export async function exportarDadosDoContato(contatoId) {
  const contato = await prisma.contato.findUnique({
    where: { id: contatoId },
    include: {
      // A ficha clínica (remédios, alergias, cuidados) entra só quando o titular é o próprio paciente.
      // Sugestões da IA que a equipe não aceitou não são dado do paciente: ficam de fora.
      vinculos: { include: { paciente: { include: {
        itens: { where: { situacao: { in: ["ATIVO", "SUSPENSO"] } } },
        profissionais: { include: { profissional: true } },
      } } } },
      atendimentos: {
        orderBy: { criadoEm: "asc" },
        include: {
          mensagens: {
            where: { remetente: { not: "SISTEMA" } }, // nota interna da equipe, não é dado do contato
            orderBy: { enviadaEm: "asc" },
          },
        },
      },
    },
  });
  if (!contato) return null;

  // É o próprio paciente? Então o cadastro do paciente é sobre ELE e entra inteiro.
  const ehOProprio = (v) =>
    v.parentesco === O_PROPRIO_PACIENTE || (contato.tipo === "PACIENTE" && contato.vinculos.length === 1);

  return {
    geradoEm: new Date().toISOString(),
    contato: {
      nome: contato.nome,
      nomePerfil: contato.nomePerfil, // o nome do perfil do WhatsApp também é um dado guardado
      telefone: contato.telefone,
      perfil: contato.tipo, // FAMILIAR, MEDICO ou PACIENTE (a IA classifica)
      desde: contato.criadoEm,
      temFotoPerfil: Boolean(contato.fotoArquivo), // a foto em si é um arquivo (pode ser entregue junto)
    },
    pacientes: contato.vinculos.map((v) =>
      ehOProprio(v)
        ? {
            voceMesmo: true,
            parentesco: v.parentesco,
            nome: v.paciente.nome,
            cpf: v.paciente.cpf,
            carteirinha: v.paciente.numeroCarteirinha,
            endereco: v.paciente.endereco,
            dataNascimento: v.paciente.dataNascimento,
            plano: v.paciente.plano,
            observacoes: v.paciente.observacoes,
            fichaClinica: v.paciente.itens.map((i) => ({
              tipo: i.tipo, nome: i.nome, dose: i.dose, comoUsar: i.comoUsar, observacao: i.observacao,
              situacao: i.situacao, desde: i.criadoEm, suspensoEm: i.suspensoEm,
            })),
            // Quem acompanha o titular (nome, função e o papel com ele)
            profissionais: v.paciente.profissionais.map((l) => ({
              nome: l.profissional.nome, funcao: l.profissional.funcao,
              especialidade: l.profissional.especialidade, papel: l.papel,
            })),
          }
        : // Outra pessoa: só a LIGAÇÃO (que é um dado sobre o contato), sem o cadastro dela
          { voceMesmo: false, parentesco: v.parentesco, nome: v.paciente.nome }
    ),
    atendimentos: contato.atendimentos.map((a) => ({
      inicio: a.criadoEm,
      fim: a.fechadoEm,
      resumo: a.resumoIA,
      dadosColetados: a.dadosColetados,
      mensagens: a.mensagens.map((m) => ({
        de: m.remetente,
        quando: m.enviadaEm,
        texto: m.texto,
        // Foto, áudio, PDF...: avisamos que existe e qual é (o arquivo fica numa pasta do servidor)
        anexo: m.anexoArquivo ? { tipo: m.tipo, nome: m.anexoNome } : null,
        editadaEm: m.editadaEm,
        apagadaEm: m.apagadaEm,
      })),
    })),
    sobreOsDados: sobreOsDados(),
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
    await registrar(null, "limpeza_automatica", {
      detalhe: `${resultado.atendimentos} atendimento(s) e ${resultado.contatos} contato(s) com mais de ${dias} dias`,
    });
  }
  return resultado;
}

// Liga a limpeza automática se DIAS_GUARDA estiver no .env (roda ao ligar e a cada 6 h)
export function agendarLimpeza() {
  const dias = Number(process.env.DIAS_GUARDA);
  if (!dias || dias < 1) return false;
  // Roda a limpeza agora e depois a cada 6 horas. Um erro só é mostrado no terminal (não derruba o servidor).
  const rodar = () =>
    limparAntigos(dias).catch((erro) => console.error("Erro na limpeza automática:", erro.message));
  rodar();
  setInterval(rodar, 6 * 60 * 60 * 1000).unref(); // unref: não impede o servidor de desligar
  return true;
}
