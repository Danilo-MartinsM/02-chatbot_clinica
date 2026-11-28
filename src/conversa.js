// ============================================================
// conversa.js — o FLUXO de uma mensagem (o "encanamento").
// É o mesmo fluxo que desenhamos na fase 4, passo a passo:
//
//  1. chega mensagem (do WhatsApp ou do simulador)
//  2. acha ou cria o Contato pelo telefone
//  3. acha o Atendimento aberto dele, ou cria um novo (status IA_ATENDENDO)
//  4. salva a Mensagem
//  5. se ainda está com a IA: pergunta à IA, salva a resposta e os dados,
//     envia pelo WhatsApp e, se terminou, manda para "Aguardando"
//  6. avisa o painel em tempo real
// ============================================================
import { prisma } from "./db.js";
import { emitir } from "./eventos.js";
import { perguntarIA } from "./ia.js";
import { enviarTexto } from "./envio.js"; // Meta ou Twilio, conforme o .env

// Mandado UMA vez, no começo de cada atendimento (LGPD + como pedir humano)
const AVISO_PRIVACIDADE =
  "Olá! Aqui é a assistente virtual da Central de Atendimento. " +
  "🔒 Seus dados serão usados só para o seu atendimento, conforme a LGPD. " +
  "Para falar com uma pessoa a qualquer momento, é só escrever *atendente*.";

const ORIENTACAO_URGENCIA =
  "⚠️ Se for grave, ligue AGORA para o SAMU (192). Já estou chamando uma atendente para você.";

// ---------- Fila por telefone ----------
// Se a pessoa manda 3 mensagens seguidas, processamos UMA DE CADA VEZ,
// na ordem. Sem isso, a IA poderia responder 3 vezes ao mesmo tempo,
// ou criaríamos 2 atendimentos para a mesma pessoa.
const filas = new Map();
function naFila(chave, tarefa) {
  const anterior = filas.get(chave) ?? Promise.resolve();
  const atual = anterior.then(tarefa, tarefa); // roda depois da anterior (deu certo ou não)
  filas.set(chave, atual);
  atual.finally(() => {
    if (filas.get(chave) === atual) filas.delete(chave); // limpa quando a fila esvazia
  });
  return atual;
}

// ============================================================
// PONTO DE ENTRADA: mensagem nova de um contato
// ============================================================
export function receberMensagemDoContato(dados) {
  return naFila(dados.telefone, () => processarMensagem(dados));
}

// canal: "WHATSAPP" (mensagem real) ou "SIMULADOR" (página de testes)
async function processarMensagem({
  telefone,
  texto,
  nomePerfil,
  phoneNumberId,
  idExterno,
  canal = "WHATSAPP",
}) {
  // A Meta às vezes reenvia o mesmo aviso: se já temos esse id, ignoramos.
  if (idExterno && (await prisma.mensagem.findUnique({ where: { idExterno } }))) return;

  // Setor = o número que RECEBEU a mensagem (decisão da fase 4).
  // Se não acharmos (ex.: simulador), usamos o primeiro setor.
  const setor =
    (phoneNumberId &&
      (await prisma.setor.findUnique({ where: { whatsappPhoneNumberId: phoneNumberId } }))) ||
    (await prisma.setor.findFirst({ orderBy: { id: "asc" } }));

  // upsert = "atualiza se existir, cria se não existir"
  const contato = await prisma.contato.upsert({
    where: { telefone },
    update: {},
    create: { telefone, nome: nomePerfil || null },
  });

  // Atendimento aberto = qualquer status menos FECHADO
  let atendimento = await prisma.atendimento.findFirst({
    where: { contatoId: contato.id, setorId: setor.id, status: { not: "FECHADO" } },
    orderBy: { criadoEm: "desc" },
  });
  const ehNovo = !atendimento;
  if (ehNovo) {
    atendimento = await prisma.atendimento.create({
      data: { setorId: setor.id, contatoId: contato.id, canal },
    });
  }

  await prisma.mensagem.create({
    data: { atendimentoId: atendimento.id, remetente: "CONTATO", texto, idExterno },
  });
  emitir(setor.id, "atualizou", { atendimentoId: atendimento.id });

  // Se uma atendente já está cuidando (ou está na fila), a IA fica quieta.
  if (atendimento.status === "IA_ATENDENDO") {
    await responderComIA(atendimento.id, ehNovo);
  }
}

// ============================================================
// A IA responde e o servidor guarda o que ela entendeu
// ============================================================
async function responderComIA(atendimentoId, ehPrimeiraMensagem) {
  const atendimento = await prisma.atendimento.findUnique({
    where: { id: atendimentoId },
    include: { contato: true, setor: true, mensagens: { orderBy: { enviadaEm: "asc" } } },
  });

  const ultimaDoContato = atendimento.mensagens.filter((m) => m.remetente === "CONTATO").at(-1);
  const sinais = detectarSinais(ultimaDoContato?.texto ?? "");

  let ia;
  try {
    ia = await perguntarIA(atendimento.mensagens, atendimento.dadosColetados);
  } catch (erro) {
    // Se a IA falhar (sem internet, chave errada...), NÃO deixamos a pessoa sem resposta:
    // passamos direto para uma atendente.
    console.error("Erro na IA:", erro.message);
    ia = {
      resposta: "Desculpe, tive um problema aqui. Vou passar sua mensagem para uma atendente.",
      urgente: false,
      pediuHumano: false,
      finalizado: true,
      perfil: "",
      resumo: "A IA teve um erro técnico. Leia a conversa.",
      dados: {},
    };
  }

  // Segurança em dobro: a IA OU a nossa lista de palavras podem marcar urgência.
  const urgente = ia.urgente || sinais.urgente;
  const pediuHumano = ia.pediuHumano || sinais.pediuHumano;
  const finalizado = ia.finalizado || urgente || pediuHumano;

  let resposta = ia.resposta;
  if (urgente && !resposta.includes("192")) resposta = ORIENTACAO_URGENCIA + "\n\n" + resposta;
  if (ehPrimeiraMensagem) resposta = AVISO_PRIVACIDADE + "\n\n" + resposta;

  const dados = juntarDados(atendimento.dadosColetados, ia.dados);

  const mensagemIA = await prisma.mensagem.create({
    data: { atendimentoId, remetente: "IA", texto: resposta },
  });

  await prisma.atendimento.update({
    where: { id: atendimentoId },
    data: {
      dadosColetados: dados,
      urgente: atendimento.urgente || urgente,
      // Terminou a triagem? Vai para a sala de espera (aba "Aguardando")
      ...(finalizado && {
        status: "AGUARDANDO",
        aguardandoDesde: new Date(),
        resumoIA: ia.resumo || dados.motivo || "Sem resumo.",
      }),
    },
  });

  // Atualiza o Contato com o que a IA descobriu (sem apagar o que já tinha)
  await prisma.contato.update({
    where: { id: atendimento.contatoId },
    data: {
      ...(dados.nomeContato && { nome: dados.nomeContato }),
      ...(ia.perfil && { tipo: ia.perfil }),
    },
  });

  if (finalizado) await salvarPaciente(atendimento, dados, ia.perfil);

  await enviarERegistrar(atendimento, mensagemIA, resposta);
  emitir(atendimento.setorId, "atualizou", { atendimentoId });
}

// ============================================================
// A atendente envia uma mensagem pelo painel
// ============================================================
export async function enviarMensagemDaAtendente(atendimento, atendente, texto) {
  const mensagem = await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "ATENDENTE",
      atendenteId: atendente.id,
      texto,
    },
  });
  // No WhatsApp, a mensagem sai com o nome da atendente em negrito
  await enviarERegistrar(atendimento, mensagem, `*${atendente.nome}:* ${texto}`);
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
  return mensagem;
}

// ============================================================
// Envio pelo WhatsApp + registro do status de entrega
// ============================================================

// Manda o texto pelo WhatsApp (se a conversa veio de lá) e guarda na mensagem
// o id da Meta e o status (ENVIADA ou FALHOU). O resto chega depois pelo webhook.
async function enviarERegistrar(atendimento, mensagem, texto) {
  if (atendimento.canal === "SIMULADOR") return; // simulador: nada sai para o WhatsApp

  const resultado = await enviarTexto(
    atendimento.setor.whatsappPhoneNumberId,
    atendimento.contato.telefone,
    texto
  );
  if (!resultado) return; // WhatsApp desligado no .env
  await prisma.mensagem.update({ where: { id: mensagem.id }, data: resultado });
}

// A ordem do caminho de uma mensagem. Os avisos da Meta podem chegar fora de ordem
// (ex.: "lida" antes de "entregue"), então nunca voltamos para um status anterior.
const ORDEM_ENTREGA = { ENVIADA: 1, ENTREGUE: 2, LIDA: 3 };
const STATUS_DA_META = { sent: "ENVIADA", delivered: "ENTREGUE", read: "LIDA", failed: "FALHOU" };

// Chamado pelo webhook (whatsapp.js) quando a Meta avisa o que aconteceu com uma mensagem
export async function atualizarStatusEntrega(idExterno, statusDaMeta, erro) {
  const novo = STATUS_DA_META[statusDaMeta];
  if (!novo || !idExterno) return;

  const mensagem = await prisma.mensagem.findUnique({
    where: { idExterno },
    include: { atendimento: true },
  });
  if (!mensagem) return; // mensagem que não foi enviada pelo sistema (ex.: teste da Meta)

  const atual = mensagem.statusEntrega;
  const avancou = novo === "FALHOU" || !atual || (ORDEM_ENTREGA[novo] ?? 0) > (ORDEM_ENTREGA[atual] ?? 0);
  if (!avancou || atual === "FALHOU") return;

  await prisma.mensagem.update({
    where: { id: mensagem.id },
    data: { statusEntrega: novo, erroEntrega: novo === "FALHOU" ? erro ?? null : null },
  });
  emitir(mensagem.atendimento.setorId, "atualizou", { atendimentoId: mensagem.atendimentoId });
}

// ============================================================
// Funções de apoio
// ============================================================

// Tira acentos e deixa minúsculo: "Convulsão" → "convulsao"
function normalizar(texto) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Rede de segurança: palavras que SEMPRE disparam urgência ou "quero humano",
// mesmo que a IA não perceba.
const PALAVRAS_URGENCIA = [
  "falta de ar", "nao consegue respirar", "nao esta respirando", "dor no peito",
  "desmai", "convuls", "sangramento", "sangrando", "inconsciente", "nao acorda",
  "engasg", "avc", "infarto", "parada cardiaca",
];
const PALAVRAS_HUMANO = ["atendente", "humano", "falar com uma pessoa", "falar com alguem"];

function detectarSinais(texto) {
  const t = normalizar(texto);
  return {
    urgente: PALAVRAS_URGENCIA.some((p) => t.includes(p)),
    pediuHumano: PALAVRAS_HUMANO.some((p) => t.includes(p)),
  };
}

// Junta os dados antigos com os novos. Um campo novo VAZIO não apaga o antigo.
function juntarDados(antigos, novos) {
  const resultado = { ...(antigos ?? {}) };
  for (const [campo, valor] of Object.entries(novos ?? {})) {
    if (typeof valor === "string" && valor.trim() !== "") resultado[campo] = valor.trim();
  }
  return resultado;
}

// "14/02/1950" → objeto Date (ou null se vier num formato estranho)
function converterData(texto) {
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto ?? "");
  if (!partes) return null;
  const [, dia, mes, ano] = partes;
  const data = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  return Number.isNaN(data.getTime()) ? null : data;
}

// Ao fim da triagem: cria (ou reaproveita) o Paciente e liga ao Contato (Vinculo)
async function salvarPaciente(atendimento, dados, perfil) {
  // Se quem escreve é o próprio paciente, o nome dele é o nome do paciente
  const nomePaciente = dados.nomePaciente || (perfil === "PACIENTE" ? dados.nomeContato : "");
  if (!nomePaciente) return;

  const cpf = (dados.cpf ?? "").replace(/\D/g, "") || null; // só os números
  const campos = {
    nome: nomePaciente,
    numeroCarteirinha: dados.carteirinha || null,
    endereco: dados.endereco || null,
    dataNascimento: converterData(dados.dataNascimento),
  };

  // Com CPF dá para saber se o paciente já existe; sem CPF, criamos um novo.
  const paciente = cpf
    ? await prisma.paciente.upsert({ where: { cpf }, update: campos, create: { ...campos, cpf } })
    : await prisma.paciente.create({ data: campos });

  await prisma.vinculo.upsert({
    where: { contatoId_pacienteId: { contatoId: atendimento.contatoId, pacienteId: paciente.id } },
    update: { parentesco: dados.parentesco || undefined },
    create: {
      contatoId: atendimento.contatoId,
      pacienteId: paciente.id,
      parentesco: dados.parentesco || (perfil === "PACIENTE" ? "o próprio paciente" : null),
    },
  });

  await prisma.atendimento.update({
    where: { id: atendimento.id },
    data: { pacienteId: paciente.id },
  });
}
