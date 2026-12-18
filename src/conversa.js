// ============================================================
// conversa.js — o FLUXO de uma mensagem (o "encanamento").
// É o mesmo fluxo que desenhamos na fase 4, passo a passo:
//
//  1. chega mensagem (do WhatsApp ou do simulador)
//  2. acha ou cria o Contato pelo telefone
//  3. acha o Atendimento aberto dele, ou cria um novo (status IA_ATENDENDO)
//     (RETORNO: se uma atendente encerrou a última conversa há poucos minutos, a nova
//      vai direto para "Aguardando", sem a IA; só "obrigada!" não abre nada)
//  4. salva a Mensagem
//  5. se ainda está com a IA: pergunta à IA, salva a resposta e os dados,
//     envia pelo WhatsApp e, se terminou, manda para "Aguardando"
//     (se está em "Aguardando": uma resposta curta "recebi", sem repetir a cada mensagem,
//      e a urgência continua valendo: veja responderNaFila)
//  6. avisa o painel em tempo real
// ============================================================
import { prisma } from "./db.js";
import { emitir } from "./eventos.js";
import { perguntarIA, resumirConversa } from "./ia.js";
import { enviarTexto, enviarAnexo, reagir, editar, apagar } from "./envio.js"; // Meta, Twilio ou WhatsApp Web
import { salvarAnexo, lerAnexo, mimeLimpo, apagarAnexo } from "./anexos.js";
import { webmParaOgg } from "./audio-ogg.js";
import { mesclarDadosDaIA, mesmoValor, CAMPOS_CONTATO, CAMPOS_PACIENTE } from "./dados-ia.js"; // quando a IA pode mexer no cadastro
import { registrarSugestoesClinicas } from "./ficha-ia.js"; // remédios/alergias: a IA só sugere
import {
  detectarSinais,
  contarRepeticoes,
  REPETICOES_PARA_PASSAR,
  juntarDados,
  converterData,
  dentroDoHorario,
  MENSAGEM_FORA_HORARIO_PADRAO,
  lerNotaDaAvaliacao,
  perguntaDeAvaliacao,
  AGRADECIMENTO_AVALIACAO,
  HORAS_PARA_AVALIAR,
  ehSoCortesia,
  AVISO_NA_FILA,
  AVISO_NA_FILA_INICIO,
  minutosEntreAvisosNaFila,
  PERGUNTA_URGENCIA,
  URGENCIA_SEM_DETALHE,
} from "./regras.js";

// Mandado UMA vez, no começo de cada atendimento (LGPD + como pedir humano).
// É uma função porque o nome do setor muda conforme o número que recebeu a mensagem.
function avisoPrivacidade(nomeSetor) {
  return (
    `Olá! Aqui é a assistente virtual da clínica (${nomeSetor}). ` +
    "🔒 Seus dados serão usados só para o seu atendimento, conforme a LGPD. " +
    "Para falar com uma pessoa a qualquer momento, é só escrever *atendente*."
  );
}

const ORIENTACAO_URGENCIA =
  "⚠️ Se for grave, ligue AGORA para o SAMU (192). Já estou chamando uma atendente para você.";

// ---------- Fila por telefone ----------
// Se a pessoa manda 3 mensagens seguidas, processamos UMA DE CADA VEZ,
// na ordem. Sem isso, a IA poderia responder 3 vezes ao mesmo tempo,
// ou criaríamos 2 atendimentos para a mesma pessoa.
const filas = new Map();
// FILA por chave (ex.: um telefone): as tarefas da mesma chave rodam UMA DE CADA VEZ, na ordem.
// Sem isso, duas mensagens do mesmo contato chegando juntas poderiam criar duas conversas.
// Chaves diferentes (contatos diferentes) continuam rodando em paralelo.
function naFila(chave, tarefa) {
  const anterior = filas.get(chave) ?? Promise.resolve();
  const atual = anterior.then(tarefa, tarefa); // roda depois da anterior (deu certo ou não)
  filas.set(chave, atual);
  atual.finally(() => {
    if (filas.get(chave) === atual) filas.delete(chave); // limpa quando a fila esvazia
  });
  return atual;
}

// Texto que o CONTATO recebe no WhatsApp quando a atendente escreve:
// o nome em negrito numa linha e a mensagem na linha de baixo (o "\n" é o "enter").
//   comNomeDaAtendente("Juliana", "Bom dia!")  →  "*Juliana:*\nBom dia!"
// O painel continua mostrando só o texto: isto vale apenas para o que é ENVIADO
// (mensagem, legenda de foto/arquivo, edição) e para o simulador.
export function comNomeDaAtendente(nome, texto) {
  return `*${nome}:*\n${texto}`;
}

// Espera TODAS as filas terminarem (usado pelos testes: antes de limpar o banco,
// garante que nenhuma mensagem ainda está sendo processada "em segundo plano")
export async function aguardarFilas() {
  while (filas.size) await Promise.allSettled([...filas.values()]);
}

// ============================================================
// PONTO DE ENTRADA: mensagem nova de um contato
// ============================================================
export function receberMensagemDoContato(dados) {
  return naFila(dados.telefone, () => processarMensagem(dados));
}

// canal: "WHATSAPP" (mensagem real) ou "SIMULADOR" (página de testes)
// setorId: só o simulador usa, para escolher "para qual número" o contato escreveu
// anexo (opcional): { buffer, mime, nome } — foto, áudio, documento... (o texto vira a legenda)
async function processarMensagem({
  telefone,
  texto = "",
  anexo,
  nomePerfil,
  phoneNumberId,
  setorId,
  idExterno,
  respondeA, // idExterno da mensagem que o contato citou (respondeu "em cima")
  buscarFoto, // (opcional) função que devolve a foto do perfil: { buffer, mime } ou null
  canal = "WHATSAPP",
}) {
  // A Meta às vezes reenvia o mesmo aviso: se já temos esse id, ignoramos.
  if (idExterno && (await prisma.mensagem.findUnique({ where: { idExterno } }))) return;

  // Setor = o número que RECEBEU a mensagem (decisão da fase 4).
  // Se não acharmos (ex.: Twilio, que tem 1 número só), usamos o primeiro setor.
  const setor =
    (phoneNumberId &&
      (await prisma.setor.findUnique({ where: { whatsappPhoneNumberId: phoneNumberId } }))) ||
    (setorId && (await prisma.setor.findUnique({ where: { id: setorId } }))) ||
    (await prisma.setor.findFirst({ orderBy: { id: "asc" } }));

  // upsert = "atualiza se existir, cria se não existir"
  // "nome" é o que a pessoa INFORMA (a IA preenche depois); "nomePerfil" é o do WhatsApp,
  // e muda quando a pessoa muda o perfil — por isso atualizamos a cada mensagem.
  const contato = await prisma.contato.upsert({
    where: { telefone },
    update: nomePerfil ? { nomePerfil } : {},
    create: { telefone, nomePerfil: nomePerfil || null },
  });
  // A foto vai "em paralelo" (sem esperar): não pode atrasar a resposta da IA
  if (buscarFoto) {
    atualizarFotoPerfil(contato, buscarFoto).catch((erro) =>
      console.warn("Não foi possível atualizar a foto do perfil:", erro.message)
    );
  }

  // Atendimento aberto = qualquer status menos FECHADO.
  // Procuramos pelo NÚMERO DE ENTRADA (e não pelo setor responsável): se a conversa
  // foi transferida para o Financeiro, a Maria continua escrevendo no número da
  // Central, e a mensagem tem que cair na MESMA conversa (agora no Financeiro).
  let atendimento = await prisma.atendimento.findFirst({
    where: { contatoId: contato.id, setorEntradaId: setor.id, status: { not: "FECHADO" } },
    orderBy: { criadoEm: "desc" },
  });
  // Sem conversa aberta e a mensagem é só uma nota ("5", "nota 4")? Pode ser a resposta
  // da avaliação da conversa que acabou de ser encerrada. Se for, guarda e para aqui
  // (não abre conversa nova). Se não for, segue o fluxo normal.
  if (!atendimento && !anexo) {
    const nota = lerNotaDaAvaliacao(texto);
    if (nota && (await guardarAvaliacao(contato, setor, nota, texto, idExterno))) return;
  }
  // Com anexo: guarda o arquivo na pasta e os dados dele na mensagem.
  // (Antes de decidir a conversa: uma figurinha sozinha pode ser só um "obrigada".)
  // Tipo não aceito (ex.: um .exe): vira um aviso em texto, para a atendente saber.
  let camposAnexo = {};
  if (anexo) {
    try {
      camposAnexo = await salvarAnexo(anexo.buffer, anexo.mime, anexo.nome);
    } catch (erro) {
      texto = `[O contato enviou um arquivo que o sistema não aceita: ${erro.message}]` + (texto ? ` ${texto}` : "");
    }
  }

  // RETORNO: sem conversa aberta, mas uma atendente ENCERROU a última há poucos minutos
  // (o tempo é do setor: Configurações > Setores). null = não é retorno, segue como sempre.
  const retornoDe = atendimento ? null : await conversaParaRetorno(contato, setor);
  const urgenteAgora = detectarSinais(texto).urgente; // a lista de palavras de urgência
  if (retornoDe && !urgenteAgora && soCortesia(texto, camposAnexo)) {
    // "Obrigada!", "ok 👍", uma figurinha: não reabre nada. Fica guardado na conversa encerrada.
    await guardarNaEncerrada(retornoDe, { texto, idExterno, respondeA, camposAnexo });
    return;
  }

  const ehNovo = !atendimento;
  if (ehNovo && retornoDe) {
    atendimento = await criarRetorno(retornoDe, { contato, setor, canal, urgente: urgenteAgora });
  } else if (ehNovo) {
    // No começo, quem recebe e quem cuida é o mesmo setor
    atendimento = await prisma.atendimento.create({
      data: { setorId: setor.id, setorEntradaId: setor.id, contatoId: contato.id, canal },
    });
  }

  const recebida = await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "CONTATO",
      texto,
      idExterno,
      respondeAId: await idDaCitada(respondeA, atendimento.id),
      ...camposAnexo,
    },
  });
  // Na fila e escreveu um sinal de urgência ("ela desmaiou")? A conversa vira URGENTE agora,
  // antes dos avisos abaixo (assim o aviso do painel já sai como urgente).
  const ficouUrgente = !ehNovo && atendimento.status === "AGUARDANDO" && urgenteAgora && !atendimento.urgente;
  if (ficouUrgente) atendimento = await marcarUrgenteNaFila(atendimento);

  // Mais uma mensagem que ninguém abriu: a bolinha verde da lista sobe 1.
  // "increment" soma no próprio banco (seguro mesmo com duas mensagens chegando juntas).
  await prisma.atendimento.update({
    where: { id: atendimento.id },
    data: { naoLidas: { increment: 1 } },
  });
  // Avisa o setor que CUIDA da conversa (pode não ser o do número)
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
  // E um aviso para o SOM curto de "mensagem nova" e para a NOTIFICAÇÃO do Windows
  // (veja public/script.js). Vai só o necessário para o aviso: quem escreveu e o começo
  // da mensagem (a mesma prévia que a lista já mostra para quem é do setor).
  emitir(atendimento.setorId, "mensagem_do_contato", {
    atendimentoId: atendimento.id,
    nome: contato.nome || contato.nomePerfil || contato.telefone,
    texto: (recebida.texto ?? "").slice(0, 100),
    tipo: recebida.tipo, // TEXTO / IMAGEM / AUDIO... ("📷 Foto" no aviso)
    urgente: atendimento.urgente,
  });

  // Se uma atendente já está cuidando (ou está na fila), a IA fica quieta.
  if (atendimento.status === "IA_ATENDENDO") {
    await responderComIA(atendimento.id, ehNovo);
  } else if (ehNovo && retornoDe) {
    await avisarRetorno(atendimento.id);
  } else if (atendimento.status === "AGUARDANDO") {
    await responderNaFila(atendimento, { urgenteAgora, ficouUrgente, cortesia: soCortesia(texto, camposAnexo) });
  }
}

// ============================================================
// O contato escreve de novo enquanto espera na fila ("Aguardando")
// ============================================================
// Antes, ele não recebia nada e ficava sem saber se a mensagem chegou. Agora:
//   - urgência ("ela desmaiou"): a orientação do SAMU sai na hora e o painel toca o alarme
//     (sem repetir o 192 se ele já foi mandado nos últimos minutos)
//   - "ok", "obrigada", 👍: nada (não precisa de resposta)
//   - qualquer outra coisa: "Recebi sua mensagem 👍 ..." no máximo UMA vez a cada X minutos
//     (regras.js → minutosEntreAvisosNaFila; 0 desliga). Fora do horário, o aviso diz isso.
// A IA continua quieta: quem responde o assunto é a atendente.
async function responderNaFila({ id }, { urgenteAgora, ficouUrgente, cortesia }) {
  // Relê com o contato e os setores (o envio precisa do telefone e do número de entrada)
  const atendimento = await prisma.atendimento.findUnique({
    where: { id },
    include: { contato: true, setor: true, setorEntrada: true },
  });
  const minutos = minutosEntreAvisosNaFila();
  const desde = new Date(Date.now() - minutos * 60 * 1000);
  // Uma mensagem automática parecida já saiu há pouco? (procura pelo começo do texto)
  const jaMandou = (filtroTexto, depoisDe) =>
    prisma.mensagem.findFirst({
      where: { atendimentoId: atendimento.id, remetente: "IA", enviadaEm: { gte: depoisDe }, texto: filtroTexto },
    });

  let texto = null;
  if (urgenteAgora) {
    // O 192 já foi dito nos últimos minutos (pela IA ou aqui)? Não repete; o alarme toca do mesmo jeito.
    if (!(await jaMandou({ contains: "192" }, desde))) texto = ORIENTACAO_URGENCIA;
  } else if (!cortesia && minutos > 0) {
    // Conta só os avisos mandados DEPOIS que a conversa entrou na fila (a fila pode ter recomeçado
    // numa transferência)
    const inicio = atendimento.aguardandoDesde && atendimento.aguardandoDesde > desde ? atendimento.aguardandoDesde : desde;
    if (!(await jaMandou({ startsWith: AVISO_NA_FILA_INICIO }, inicio))) {
      texto = dentroDoHorario(atendimento.setor)
        ? AVISO_NA_FILA
        : `${AVISO_NA_FILA_INICIO} ${atendimento.setor.mensagemForaHorario || MENSAGEM_FORA_HORARIO_PADRAO}`;
    }
  }

  if (texto) {
    const mensagem = await prisma.mensagem.create({ data: { atendimentoId: atendimento.id, remetente: "IA", texto } });
    await enviarERegistrar(atendimento, mensagem, texto, { automatica: true, urgente: urgenteAgora });
    emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
  }
  // Acabou de virar urgente: o painel toca o ALARME (o mesmo de quando chega urgente na fila)
  if (ficouUrgente) emitir(atendimento.setorId, "nova_na_fila", { atendimentoId: atendimento.id, urgente: true });
}

// Marca a conversa da fila como URGENTE (sobe para o topo, selo vermelho) e deixa uma nota
// interna para a equipe saber POR QUE ficou urgente depois da triagem.
// A "triagem" (como a IA terminou) não muda: ela conta para as métricas da IA.
async function marcarUrgenteNaFila(atendimento) {
  await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "SISTEMA",
      texto: "Ficou URGENTE: o contato escreveu um sinal de urgência enquanto esperava na fila.",
    },
  });
  return prisma.atendimento.update({ where: { id: atendimento.id }, data: { urgente: true } });
}

// ============================================================
// RETORNO: o contato voltou a escrever logo depois do encerramento
// ============================================================
// Exemplo: a Juliana encerra às 14:00 e, às 14:04, a Maria escreve "esqueci de perguntar...".
// Em vez de começar tudo de novo com a IA (aviso da LGPD, nome, carteirinha...), abre uma
// conversa nova JÁ NA FILA, com o resumo e os dados da anterior e uma nota para a equipe.
// Por que conversa NOVA, e não reabrir a antiga? A antiga já contou como "encerrada" nas
// métricas (duração, quem encerrou, nota da avaliação). Reabrir bagunçaria esses números.

// A conversa encerrada que ainda vale para um retorno, ou null.
// Vale a ÚLTIMA conversa encerrada do contato neste número, se o setor que cuidava dela
// tem o retorno ligado (minutosRetorno > 0) e o encerramento foi há menos desse tempo.
async function conversaParaRetorno(contato, setor) {
  const ultima = await prisma.atendimento.findFirst({
    where: { contatoId: contato.id, setorEntradaId: setor.id, status: "FECHADO" },
    orderBy: { fechadoEm: "desc" },
    include: { setor: true, atendente: true },
  });
  const minutos = ultima?.setor.minutosRetorno ?? 0;
  if (!ultima?.fechadoEm || minutos <= 0) return null;
  const passou = Date.now() - ultima.fechadoEm.getTime();
  return passou <= minutos * 60 * 1000 ? ultima : null;
}

// A mensagem é só cortesia? Texto de agradecimento/despedida (regras.js → ehSoCortesia),
// ou uma figurinha sem texto. Foto, áudio, documento: não (pode ser receita, exame...).
function soCortesia(texto, camposAnexo) {
  if (camposAnexo.tipo) return camposAnexo.tipo === "FIGURINHA" && !texto.trim();
  return ehSoCortesia(texto);
}

// Guarda a mensagem de cortesia no histórico da conversa ENCERRADA, sem reabrir.
// Não toca som, não soma "não lidas": ninguém precisa fazer nada com um "obrigada".
async function guardarNaEncerrada(encerrada, { texto, idExterno, respondeA, camposAnexo }) {
  await prisma.mensagem.create({
    data: {
      atendimentoId: encerrada.id,
      remetente: "CONTATO",
      texto,
      idExterno,
      respondeAId: await idDaCitada(respondeA, encerrada.id),
      ...camposAnexo,
    },
  });
  emitir(encerrada.setorId, "atualizou", { atendimentoId: encerrada.id }); // quem está com ela aberta vê
}

// Cria a conversa de RETORNO direto na fila do setor que cuidava da anterior
// (se foi transferida para o Financeiro, volta para o Financeiro), com o resumo,
// os dados e o paciente da anterior. Urgência continua valendo: entra como URGENTE.
async function criarRetorno(anterior, { contato, setor, canal, urgente }) {
  const agora = new Date();
  const novo = await prisma.atendimento.create({
    data: {
      setorId: anterior.setorId, // quem CUIDAVA da anterior
      setorEntradaId: setor.id, // o número em que o contato escreveu (o mesmo da anterior)
      contatoId: contato.id,
      canal,
      status: "AGUARDANDO",
      aguardandoDesde: agora,
      triagem: urgente ? "URGENTE" : "RETORNO", // urgência vale mais que tudo (como na IA)
      urgente,
      retornoDeId: anterior.id,
      pacienteId: anterior.pacienteId,
      resumoIA: anterior.resumoIA,
      // "?? undefined": sem dados na anterior, o campo fica vazio (o Prisma não aceita null aqui)
      dadosColetados: anterior.dadosColetados ?? undefined,
    },
  });
  // Nota interna (só a equipe vê) explicando de onde veio
  const minutos = Math.max(1, Math.round((agora - anterior.fechadoEm) / 60000));
  const quem = anterior.atendente?.nome ?? "a equipe";
  await prisma.mensagem.create({
    data: {
      atendimentoId: novo.id,
      remetente: "SISTEMA",
      texto:
        `Retorno: o contato voltou a escrever ${minutos} min depois de ${quem} encerrar a conversa anterior. ` +
        "A IA não fez triagem: o resumo e os dados são os da conversa anterior.",
    },
  });
  return novo;
}

// Depois de salvar a mensagem do retorno: o que o CONTATO recebe e o aviso para o painel.
// Normalmente nada sai para o contato (ele já estava falando com uma pessoa, e uma resposta
// automática no meio da conversa soaria estranha). Exceções:
//   - urgência: a orientação do SAMU sai na hora (igual à triagem da IA)
//   - fora do horário: avisa que a equipe responde depois
async function avisarRetorno(atendimentoId) {
  const atendimento = await prisma.atendimento.findUnique({
    where: { id: atendimentoId },
    include: { contato: true, setor: true, setorEntrada: true },
  });
  const partes = [];
  if (atendimento.urgente) partes.push(ORIENTACAO_URGENCIA);
  if (!dentroDoHorario(atendimento.setor)) {
    partes.push(atendimento.setor.mensagemForaHorario || MENSAGEM_FORA_HORARIO_PADRAO);
  }
  if (partes.length) {
    const texto = partes.join("\n\n");
    const mensagem = await prisma.mensagem.create({ data: { atendimentoId, remetente: "IA", texto } });
    await enviarERegistrar(atendimento, mensagem, texto, { automatica: true, urgente: atendimento.urgente });
    emitir(atendimento.setorId, "atualizou", { atendimentoId });
  }
  // Chegou alguém na sala de espera: o painel toca o aviso (alarme, se for urgente)
  emitir(atendimento.setorId, "nova_na_fila", { atendimentoId, urgente: atendimento.urgente });
}

// ============================================================
// A IA responde e o servidor guarda o que ela entendeu
// ============================================================
async function responderComIA(atendimentoId, ehPrimeiraMensagem) {
  const atendimento = await prisma.atendimento.findUnique({
    where: { id: atendimentoId },
    include: {
      contato: true,
      setor: true,
      setorEntrada: true,
      // A IA só vê a conversa (as notas internas do SISTEMA ficam de fora)
      mensagens: { where: { remetente: { not: "SISTEMA" } }, orderBy: { enviadaEm: "asc" } },
    },
  });

  const ultimaDoContato = atendimento.mensagens.filter((m) => m.remetente === "CONTATO").at(-1);
  const sinais = detectarSinais(ultimaDoContato?.texto ?? "");

  let ia;
  let iaFalhou = false; // para as métricas (triagem = ERRO_IA)
  // "É urgente!", "socorro" SEM dizer o que houve: resposta fixa, sem esperar a IA
  // (regras.js → PERGUNTA_URGENCIA). Pergunta O QUE está acontecendo, sem pedir nome.
  const urgenciaGenerica = sinais.soPedidoUrgente ? respostaUrgenciaGenerica(atendimento.mensagens) : null;
  if (urgenciaGenerica) {
    ia = urgenciaGenerica;
  } else {
    try {
      // Junto vão o perfil que a IA já descobriu antes (contato.tipo: FAMILIAR/MEDICO/PACIENTE),
      // para ela não mudar de ideia no meio da conversa, e o nome do perfil do WhatsApp
      // (ex.: "Dr Danilo"), que é uma pista de quem está escrevendo.
      ia = await perguntarIA(atendimento.mensagens, atendimento.dadosColetados, {
        perfil: atendimento.contato.tipo,
        nomePerfil: atendimento.contato.nomePerfil,
        pedidoUrgente: sinais.pedidoUrgente, // "é urgente, ...": a IA responde ao que houve antes de pedir nome
      });
    } catch (erro) {
      iaFalhou = true;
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
  }

  // Segurança em dobro: a IA OU a nossa lista de palavras podem marcar urgência.
  const urgente = ia.urgente || sinais.urgente;
  const pediuHumano = ia.pediuHumano || sinais.pediuHumano;
  // A IA ia mandar (de novo) quase a mesma coisa que já mandou antes? Já repetiu demais:
  // em vez de insistir, passa para uma atendente (regras.js → contarRepeticoes).
  const anterioresDaIA = atendimento.mensagens.filter((m) => m.remetente === "IA").map((m) => m.texto);
  const semAvanco =
    !ia.finalizado && !urgente && !pediuHumano && contarRepeticoes(ia.resposta, anterioresDaIA) >= REPETICOES_PARA_PASSAR;
  if (semAvanco) {
    ia.resposta = "Para não te fazer repetir, vou passar sua conversa para uma atendente, que continua com você por aqui. 😊";
    ia.resumo = ia.resumo || "A IA não conseguiu avançar na triagem (repetiu o pedido sem resposta). Leia a conversa.";
  }
  const finalizado = ia.finalizado || urgente || pediuHumano || semAvanco;
  // Como a triagem terminou (métricas). A ordem importa: urgência vale mais que tudo.
  const triagem = urgente
    ? "URGENTE"
    : iaFalhou
      ? "ERRO_IA"
      : pediuHumano
        ? "PEDIU_HUMANO"
        : semAvanco
          ? "SEM_AVANCO"
          : "CONCLUIDA";

  let resposta = ia.resposta;
  if (urgente && !resposta.includes("192")) resposta = ORIENTACAO_URGENCIA + "\n\n" + resposta;
  // Na 1ª mensagem vai junto o aviso da LGPD. Num pedido de urgência, a pergunta vem PRIMEIRO
  // (quem está aflito lê a primeira linha), e o aviso depois.
  if (ehPrimeiraMensagem) {
    const aviso = avisoPrivacidade(atendimento.setor.nome);
    resposta = urgenciaGenerica ? resposta + "\n\n" + aviso : aviso + "\n\n" + resposta;
  }
  // Passou para a fila FORA do horário? Avisa que a equipe responde depois
  // (na urgência a orientação do 192 já veio antes, e continua valendo).
  if (finalizado && !dentroDoHorario(atendimento.setor)) {
    resposta += "\n\n" + (atendimento.setor.mensagemForaHorario || MENSAGEM_FORA_HORARIO_PADRAO);
  }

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
        triagem,
        aguardandoDesde: new Date(),
        resumoIA: ia.resumo || dados.motivo || "Sem resumo.",
      }),
    },
  });

  // Atualiza o Contato com o que a IA descobriu (pelas regras do dados-ia.js: só preenche o que
  // está vazio; valor diferente vira sugestão para a atendente)
  await atualizarContatoPelaIA(atendimento.contatoId, atendimentoId, { nome: dados.nomeContato, tipo: ia.perfil });

  if (finalizado) await salvarPaciente(atendimento, dados, ia.perfil);

  // automatica: resposta da IA (no modo Baileys mostra "digitando..." antes)
  // urgente: sai na hora, sem "digitando..." nem fila (orientação do SAMU)
  await enviarERegistrar(atendimento, mensagemIA, resposta, { automatica: true, urgente: atendimento.urgente || urgente });
  emitir(atendimento.setorId, "atualizou", { atendimentoId });
  // Chegou alguém na sala de espera: o painel toca um aviso sonoro
  if (finalizado) {
    emitir(atendimento.setorId, "nova_na_fila", { atendimentoId, urgente: atendimento.urgente || urgente });
  }
}

// Resposta ao pedido de urgência genérico, no mesmo formato da IA (para seguir o mesmo caminho).
//   1ª vez: pergunta o que está acontecendo (a conversa continua com a IA)
//   já perguntou e a pessoa repetiu "socorro" sem detalhe: chama uma atendente (vai para a fila)
// Não marca urgente: o alarme e o aviso do SAMU são só para sinal clínico (detectarSinais).
function respostaUrgenciaGenerica(mensagens) {
  const jaPerguntou = mensagens.some((m) => m.remetente === "IA" && m.texto.includes(PERGUNTA_URGENCIA));
  return {
    resposta: jaPerguntou ? URGENCIA_SEM_DETALHE : PERGUNTA_URGENCIA,
    urgente: false,
    pediuHumano: jaPerguntou,
    finalizado: jaPerguntou,
    perfil: "",
    resumo: jaPerguntou
      ? "Disse que é urgente/pediu socorro, mas não contou o que está acontecendo, mesmo depois de a IA perguntar. Fale com a pessoa logo."
      : "",
    dados: {},
  };
}

// ============================================================
// Atualizar o resumo e os dados DEPOIS da triagem
// ============================================================
// A IA relê a conversa inteira (triagem + atendente) e reescreve o resumo e os dados.
// Não manda nada para o contato. Chamado ao encerrar e pelo botão "Atualizar resumo".
// Se a IA falhar, o erro sobe (o botão mostra o aviso; ao encerrar, só vai para o log).
export async function atualizarResumo(atendimentoId) {
  const atendimento = await prisma.atendimento.findUnique({
    where: { id: atendimentoId },
    include: {
      contato: true,
      // Notas internas do SISTEMA ficam de fora (a IA só vê a conversa)
      mensagens: { where: { remetente: { not: "SISTEMA" } }, orderBy: { enviadaEm: "asc" } },
    },
  });
  if (!atendimento || !atendimento.mensagens.length) return null;

  const ia = await resumirConversa(atendimento.mensagens, atendimento.dadosColetados, {
    perfil: atendimento.contato.tipo,
  });
  const dados = juntarDados(atendimento.dadosColetados, ia.dados);
  const resumo = (ia.resumo ?? "").trim() || atendimento.resumoIA;

  await prisma.atendimento.update({
    where: { id: atendimentoId },
    data: { dadosColetados: dados, resumoIA: resumo },
  });
  // O perfil diferente do salvo (ex.: em outra conversa disse ser familiar, agora diz "sou
  // médica") não troca sozinho: vira sugestão na ficha (dados-ia.js).
  await atualizarContatoPelaIA(atendimento.contatoId, atendimentoId, { nome: dados.nomeContato, tipo: ia.perfil });
  // O paciente (cadastro) também ganha o que apareceu depois (ex.: CPF dito à atendente).
  // Se a triagem já criou o paciente, COMPLETAMOS esse mesmo cadastro (sem criar outro).
  if (atendimento.pacienteId) await completarPaciente(atendimento.pacienteId, dados, atendimentoId);
  else await salvarPaciente(atendimento, dados, ia.perfil || atendimento.contato.tipo);
  // Remédios, alergias e cuidados que a IA ouviu: viram só SUGESTÕES na ficha do paciente
  // (ficha-ia.js). A equipe confere e adiciona. Sem paciente identificado, não há onde sugerir.
  const pacienteId = (await prisma.atendimento.findUnique({ where: { id: atendimentoId }, select: { pacienteId: true } }))?.pacienteId;
  if (pacienteId) await registrarSugestoesClinicas(pacienteId, atendimentoId, ia);
  emitir(atendimento.setorId, "atualizou", { atendimentoId });
  return { resumo, dados };
}

// ============================================================
// A atendente envia uma mensagem pelo painel
// ============================================================
// opcoes: { respondeA: a mensagem citada (do banco), encaminhada: true/false }
export async function enviarMensagemDaAtendente(atendimento, atendente, texto, opcoes = {}) {
  const mensagem = await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "ATENDENTE",
      atendenteId: atendente.id,
      texto,
      respondeAId: opcoes.respondeA?.id ?? null,
      encaminhada: Boolean(opcoes.encaminhada),
    },
  });
  // No WhatsApp, a mensagem sai com o nome da atendente em negrito (comNomeDaAtendente)
  await enviarERegistrar(atendimento, mensagem, comNomeDaAtendente(atendente.nome, texto), opcoes);
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
  return mensagem;
}

// ============================================================
// A EQUIPE inicia a conversa ("Nova conversa" no painel, 18/12)
// ============================================================
// Cria a conversa JÁ com a atendente (aba "Atendendo"), sem passar pela IA, e manda a
// primeira mensagem. Quando o contato responder, a mensagem cai nesta mesma conversa
// (processarMensagem acha a conversa aberta pelo número) e a IA continua quieta.
// As regras (limite por hora, janela de 24 h, lista de números) a rota já conferiu
// (veja nova-conversa.js). Roda na MESMA fila do telefone que as mensagens que chegam:
// se o contato escrever no mesmo instante, não nascem duas conversas.
//   nome / perfil: opcionais; só preenchem o cadastro do contato se estiver vazio.
// Já existe conversa aberta com ele neste número? Lança erro 409 com o id dela.
export function iniciarConversaPelaEquipe({ setor, atendente, telefone, nome, perfil, texto }) {
  return naFila(telefone, async () => {
    let contato = await prisma.contato.upsert({ where: { telefone }, update: {}, create: { telefone } });
    // Nome e perfil que a atendente digitou: são dados conferidos (a IA não troca depois)
    const novos = {};
    if (nome && !contato.nome) novos.nome = nome;
    if (perfil && !contato.tipo) novos.tipo = perfil;
    if (Object.keys(novos).length) {
      const conferidos = [...new Set([...(contato.conferidos ?? []), ...Object.keys(novos)])];
      contato = await prisma.contato.update({ where: { id: contato.id }, data: { ...novos, conferidos } });
    }

    const aberta = await prisma.atendimento.findFirst({
      where: { contatoId: contato.id, setorEntradaId: setor.id, status: { not: "FECHADO" } },
      select: { id: true },
    });
    if (aberta) {
      throw Object.assign(new Error("Já existe uma conversa aberta com este número. Abrimos ela para você."), {
        status: 409,
        atendimentoId: aberta.id,
      });
    }

    const agora = new Date();
    const atendimento = await prisma.atendimento.create({
      data: {
        setorId: setor.id,
        setorEntradaId: setor.id, // as mensagens saem (e as respostas chegam) por este número
        contatoId: contato.id,
        status: "EM_ATENDIMENTO",
        atendenteId: atendente.id,
        assumidoEm: agora,
        triagem: "INICIADA_PELA_EQUIPE", // métricas: não passou pela IA
      },
      include: { contato: true, setorEntrada: true },
    });
    await prisma.mensagem.create({
      data: {
        atendimentoId: atendimento.id,
        remetente: "SISTEMA",
        texto: `Conversa iniciada pela equipe (${atendente.nome}), pelo botão Nova conversa.`,
        enviadaEm: new Date(agora.getTime() - 1), // a nota fica antes da 1ª mensagem
      },
    });
    const mensagem = await enviarMensagemDaAtendente(atendimento, atendente, texto);
    return { atendimento, mensagem };
  });
}

// ============================================================
// A atendente envia um ARQUIVO (foto, áudio gravado, PDF...) pelo painel
// ============================================================
// anexo: { buffer, mime, nome }  legenda: texto opcional embaixo da foto/documento
export async function enviarAnexoDaAtendente(atendimento, atendente, anexo, legenda = "", opcoes = {}) {
  let { buffer, mime, nome } = anexo;
  // Áudio gravado no Chrome vem em WebM, que o WhatsApp não aceita: troca a "caixa" para Ogg
  if (mimeLimpo(mime) === "audio/webm") {
    try {
      buffer = webmParaOgg(buffer);
    } catch (erro) {
      // Áudio estragado é erro do PEDIDO (400), não do servidor (500)
      throw Object.assign(new Error(`Não foi possível ler o áudio gravado: ${erro.message}`), { status: 400 });
    }
    mime = "audio/ogg";
    nome = String(nome || "audio").replace(/\.webm$/i, "") + ".ogg";
  }
  const campos = await salvarAnexo(buffer, mime, nome); // lança erro se o tipo não for aceito

  const mensagem = await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "ATENDENTE",
      atendenteId: atendente.id,
      texto: legenda,
      respondeAId: opcoes.respondeA?.id ?? null,
      encaminhada: Boolean(opcoes.encaminhada),
      ...campos,
    },
  });
  // A legenda sai com o nome da atendente, como nas mensagens de texto
  await enviarERegistrar(atendimento, mensagem, legenda ? comNomeDaAtendente(atendente.nome, legenda) : "", opcoes);
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
  return mensagem;
}

// ============================================================
// AÇÕES SOBRE UMA MENSAGEM (como no WhatsApp)
// Quem chama são as rotas de rotas/mensagens.js, que já conferiram as permissões.
// Em conversa do SIMULADOR, nada vai para o WhatsApp: só muda no banco.
// Se o WhatsApp recusar, lança um erro com .status = 409 e nada muda no banco.
// ============================================================

async function noWhatsapp(atendimento, mensagem, acao) {
  if (atendimento.canal === "SIMULADOR") return;
  if (!mensagem.idExterno) {
    throw Object.assign(new Error("Esta mensagem não tem ID no WhatsApp (pode não ter sido entregue)."), { status: 409 });
  }
  const resultado = await acao(mensagem.idExterno);
  if (!resultado?.ok) throw Object.assign(new Error(resultado?.erro || "O WhatsApp recusou."), { status: 409 });
}

// Reagir com emoji ("" = tirar a reação). A reação da clínica é uma só por mensagem.
export async function reagirComoAtendente(atendimento, mensagem, atendente, emoji) {
  const numero = await numeroDeEntrada(atendimento);
  await noWhatsapp(atendimento, mensagem, (idExterno) =>
    reagir(numero, atendimento.contato.telefone, idExterno, emoji)
  );
  await guardarReacao(mensagem.id, false, emoji, atendente.id);
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
}

// Editar o texto de uma mensagem da atendente (o nome em negrito continua na frente)
export async function editarMensagemDaAtendente(atendimento, mensagem, atendente, texto) {
  const numero = await numeroDeEntrada(atendimento);
  await noWhatsapp(atendimento, mensagem, (idExterno) => editar(numero, idExterno, comNomeDaAtendente(atendente.nome, texto)));
  await prisma.mensagem.update({ where: { id: mensagem.id }, data: { texto, editadaEm: new Date() } });
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
}

// Apagar para todos: some do celular do contato; no painel vira "Mensagem apagada",
// mas o texto original FICA no banco (registro do atendimento)
export async function apagarMensagemDaAtendente(atendimento, mensagem) {
  const numero = await numeroDeEntrada(atendimento);
  await noWhatsapp(atendimento, mensagem, (idExterno) => apagar(numero, idExterno));
  await prisma.mensagem.update({ where: { id: mensagem.id }, data: { apagadaEm: new Date() } });
  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id });
}

// Encaminhar: manda de novo, na conversa de destino, o texto ou o arquivo de cada mensagem
export async function encaminharMensagens(mensagens, destino, atendente) {
  for (const m of mensagens) {
    if (m.anexoArquivo) {
      const anexo = { buffer: await lerAnexo(m.anexoArquivo), mime: m.anexoMime, nome: m.anexoNome };
      await enviarAnexoDaAtendente(destino, atendente, anexo, m.texto, { encaminhada: true });
    } else {
      await enviarMensagemDaAtendente(destino, atendente, m.texto, { encaminhada: true });
    }
  }
}

// ---------- O que o CONTATO fez numa mensagem que já existe ----------
// (chamado pelo whatsapp.js e pelo whatsapp-web.js)

async function acharPorIdExterno(idExterno) {
  if (!idExterno) return null;
  return prisma.mensagem.findUnique({ where: { idExterno }, include: { atendimento: true } });
}

// O contato reagiu (👍, ❤️...) a uma mensagem: guarda a reação e avisa o painel.
export async function reacaoDoContato({ idExterno, emoji }) {
  const mensagem = await acharPorIdExterno(idExterno);
  if (!mensagem) return; // reagiu a uma mensagem que o sistema não conhece
  await guardarReacao(mensagem.id, true, emoji, null);
  emitir(mensagem.atendimento.setorId, "atualizou", { atendimentoId: mensagem.atendimentoId });
}

// O contato editou uma mensagem no WhatsApp dele: atualiza o texto e marca como editada.
export async function edicaoDoContato({ idExterno, texto }) {
  const mensagem = await acharPorIdExterno(idExterno);
  if (!mensagem || mensagem.remetente !== "CONTATO") return;
  await prisma.mensagem.update({ where: { id: mensagem.id }, data: { texto, editadaEm: new Date() } });
  emitir(mensagem.atendimento.setorId, "atualizou", { atendimentoId: mensagem.atendimentoId });
}

// O contato apagou uma mensagem "para todos": marca como apagada (o texto original fica no banco).
export async function apagadaPeloContato({ idExterno }) {
  const mensagem = await acharPorIdExterno(idExterno);
  if (!mensagem || mensagem.remetente !== "CONTATO") return;
  await prisma.mensagem.update({ where: { id: mensagem.id }, data: { apagadaEm: new Date() } });
  emitir(mensagem.atendimento.setorId, "atualizou", { atendimentoId: mensagem.atendimentoId });
}

// Uma reação por lado: "upsert" troca a anterior; emoji vazio = tirar
async function guardarReacao(mensagemId, deContato, emoji, atendenteId) {
  const chave = { mensagemId_deContato: { mensagemId, deContato } };
  if (!emoji) {
    await prisma.reacao.deleteMany({ where: { mensagemId, deContato } });
    return;
  }
  await prisma.reacao.upsert({
    where: chave,
    update: { emoji, atendenteId, criadoEm: new Date() },
    create: { mensagemId, deContato, emoji, atendenteId },
  });
}

// Foto do perfil do WhatsApp: busca de novo no máximo 1 vez por dia.
// Sem foto (a pessoa tirou, ou a privacidade dela não deixa): apaga a que tínhamos.
const UM_DIA_MS = 24 * 60 * 60 * 1000;
// Busca a foto do perfil no WhatsApp (no máximo uma vez por dia por contato) e guarda em uploads/.
// buscarFoto é uma função do provedor (só o WhatsApp Web consegue a foto).
async function atualizarFotoPerfil(contato, buscarFoto) {
  if (contato.fotoAtualizadaEm && Date.now() - contato.fotoAtualizadaEm.getTime() < UM_DIA_MS) return;
  const foto = await buscarFoto();
  let novoArquivo = null;
  if (foto?.buffer?.length) {
    novoArquivo = (await salvarAnexo(foto.buffer, foto.mime || "image/jpeg", "perfil.jpg")).anexoArquivo;
  }
  await prisma.contato.update({
    where: { id: contato.id },
    data: { fotoArquivo: novoArquivo, fotoAtualizadaEm: new Date() },
  });
  if (contato.fotoArquivo && contato.fotoArquivo !== novoArquivo) await apagarAnexo(contato.fotoArquivo);
}

// A mensagem citada pelo contato: só vale se for da MESMA conversa
async function idDaCitada(idExternoCitada, atendimentoId) {
  if (!idExternoCitada) return null;
  let citada = await prisma.mensagem.findUnique({ where: { idExterno: idExternoCitada } });
  // WhatsApp de teste: o ID diz se a citada foi "nossa" (web:true_...) ou do contato
  // (web:false_...). Se o WhatsApp não deixou claro quem escreveu, tenta o outro lado.
  if (!citada && /^web:(true|false)_/.test(idExternoCitada)) {
    const outroLado = idExternoCitada.startsWith("web:true_")
      ? idExternoCitada.replace("web:true_", "web:false_")
      : idExternoCitada.replace("web:false_", "web:true_");
    citada = await prisma.mensagem.findUnique({ where: { idExterno: outroLado } });
  }
  return citada?.atendimentoId === atendimentoId ? citada.id : null;
}

// ============================================================
// Avaliação de 1 a 5 (depois que uma atendente encerra a conversa)
// ============================================================
// Chamado pela rota de encerrar. Só pergunta se o setor que CUIDA da conversa
// ligou a avaliação (Configurações > Setores). A pergunta fica guardada na conversa encerrada.
export async function pedirAvaliacao(atendimentoId) {
  const atendimento = await prisma.atendimento.findUnique({
    where: { id: atendimentoId },
    include: { setor: true, contato: true },
  });
  if (!atendimento?.setor.pedirAvaliacao || atendimento.status !== "FECHADO") return;

  // Profissional de saúde ganha também o link de avaliação do Google (regras.js)
  const texto = perguntaDeAvaliacao(atendimento.contato.tipo);
  const pergunta = await prisma.mensagem.create({
    data: { atendimentoId, remetente: "IA", texto },
  });
  await prisma.atendimento.update({ where: { id: atendimentoId }, data: { avaliacaoPedidaEm: new Date() } });
  await enviarERegistrar(atendimento, pergunta, texto);
  emitir(atendimento.setorId, "atualizou", { atendimentoId });
}

// A resposta da avaliação. Vale só se a ÚLTIMA conversa do contato (neste número)
// pediu nota há menos de 24 h e ainda não foi avaliada. Devolve true se guardou.
async function guardarAvaliacao(contato, setor, nota, texto, idExterno) {
  const ultima = await prisma.atendimento.findFirst({
    where: { contatoId: contato.id, setorEntradaId: setor.id },
    orderBy: { criadoEm: "desc" },
    include: { contato: true },
  });
  if (!ultima?.avaliacaoPedidaEm || ultima.avaliacao != null) return false;
  const prazo = HORAS_PARA_AVALIAR * 60 * 60 * 1000;
  if (Date.now() - ultima.avaliacaoPedidaEm.getTime() > prazo) return false;

  // "avaliacao: null" no where: se chegarem duas notas juntas, só a primeira vale
  // (e o contato recebe UM agradecimento só)
  const { count } = await prisma.atendimento.updateMany({
    where: { id: ultima.id, avaliacao: null },
    data: { avaliacao: nota, avaliadoEm: new Date() },
  });
  if (count === 0) return false;

  // A nota e o agradecimento ficam no histórico da conversa encerrada
  await prisma.mensagem.create({
    data: { atendimentoId: ultima.id, remetente: "CONTATO", texto, idExterno },
  });
  const obrigado = await prisma.mensagem.create({
    data: { atendimentoId: ultima.id, remetente: "IA", texto: AGRADECIMENTO_AVALIACAO },
  });
  await enviarERegistrar(ultima, obrigado, AGRADECIMENTO_AVALIACAO, { automatica: true }); // resposta automática ("digitando..." no modo Baileys)
  emitir(ultima.setorId, "atualizou", { atendimentoId: ultima.id });
  return true;
}

// O número da clínica por onde a conversa chegou (é por ele que tudo sai)
async function numeroDeEntrada(atendimento) {
  return atendimento.setorEntrada ?? prisma.setor.findUnique({ where: { id: atendimento.setorEntradaId } });
}

// ============================================================
// Transferir a conversa para outro setor
// ============================================================
// Quem chama é a rota PATCH /api/atendimentos/:id/transferir, que já conferiu
// se a atendente pode transferir. Aqui fazemos as 4 coisas da transferência:
//   1. troca o setor responsável e põe na fila (AGUARDANDO) do setor novo
//   2. guarda uma nota interna (SISTEMA) com quem transferiu e o motivo
//   3. avisa o familiar pelo WhatsApp (sem o motivo: ele é interno)
//   4. avisa os painéis dos DOIS setores (o antigo tira da lista, o novo mostra)
// Devolve false se outra pessoa mexeu no atendimento antes (a rota responde 409).
export async function transferirAtendimento(atendimento, atendente, setorDestino, motivo, filtro, atendenteDestino = null) {
  // atendenteDestino (opcional): uma atendente ESPECÍFICA. Aí a conversa não vai para a fila:
  // vai direto para o "Atendendo" dela (como se ela tivesse assumido), e ela recebe um aviso.
  const mudaDeSetor = setorDestino.id !== atendimento.setorId;

  // updateMany com o status antigo no where: o mesmo truque do "assumir" contra
  // dois cliques ao mesmo tempo. O "filtro" vem da rota (quais status / quem assumiu).
  const agora = new Date();
  const { count } = await prisma.atendimento.updateMany({
    where: { id: atendimento.id, setorId: atendimento.setorId, ...filtro },
    data: atendenteDestino
      ? { setorId: setorDestino.id, status: "EM_ATENDIMENTO", atendenteId: atendenteDestino.id, assumidoEm: agora }
      : { setorId: setorDestino.id, status: "AGUARDANDO", atendenteId: null, aguardandoDesde: agora },
  });
  if (count === 0) return false;

  // Nota interna (só a equipe vê): quem transferiu, para onde/quem e o motivo
  const para = atendenteDestino
    ? `${atendenteDestino.nome}${mudaDeSetor ? ` (${setorDestino.nome})` : ""}`
    : setorDestino.nome;
  await prisma.mensagem.create({
    data: {
      atendimentoId: atendimento.id,
      remetente: "SISTEMA",
      atendenteId: atendente.id,
      texto:
        (mudaDeSetor
          ? `${atendente.nome} transferiu de ${atendimento.setor.nome} para ${para}.`
          : `${atendente.nome} passou a conversa para ${para}.`) + (motivo ? ` Motivo: ${motivo}` : ""),
    },
  });

  // O contato só recebe aviso quando muda de SETOR (passar para uma colega do mesmo setor
  // é uma troca interna: a próxima resposta já sai com o nome da nova atendente)
  if (mudaDeSetor) {
    const aviso =
      `Sua conversa foi encaminhada para o setor *${setorDestino.nome}*. ` +
      "Em breve uma atendente de lá vai te responder por aqui mesmo.";
    const mensagemAviso = await prisma.mensagem.create({
      data: { atendimentoId: atendimento.id, remetente: "IA", texto: aviso },
    });
    await enviarERegistrar(atendimento, mensagemAviso, aviso);
  }

  emitir(atendimento.setorId, "atualizou", { atendimentoId: atendimento.id }); // setor antigo
  if (mudaDeSetor) emitir(setorDestino.id, "atualizou", { atendimentoId: atendimento.id }); // setor novo
  if (atendenteDestino) {
    // Vai para o setor todo, mas só o painel DELA reage (confere o atendenteId)
    emitir(setorDestino.id, "transferida_para_voce", {
      atendimentoId: atendimento.id,
      atendenteId: atendenteDestino.id,
      de: atendente.nome,
      urgente: atendimento.urgente,
    });
  } else {
    emitir(setorDestino.id, "nova_na_fila", { atendimentoId: atendimento.id, urgente: atendimento.urgente });
  }
  return true;
}

// ============================================================
// Envio pelo WhatsApp + registro do status de entrega
// ============================================================

// Manda o texto pelo WhatsApp (se a conversa veio de lá) e guarda na mensagem
// o id da Meta e o status (ENVIADA ou FALHOU). O resto chega depois pelo webhook.
// Sai SEMPRE pelo número de entrada (setorEntrada), mesmo depois de transferir:
// é com esse número que o familiar está conversando no celular dele.
// opcoes.respondeA = a mensagem citada (do banco): sai "em cima" da resposta no WhatsApp
async function enviarERegistrar(atendimento, mensagem, texto, opcoes = {}) {
  if (atendimento.canal === "SIMULADOR") return; // simulador: nada sai para o WhatsApp

  const numero = await numeroDeEntrada(atendimento);
  const respondeA = opcoes.respondeA?.idExterno;
  // Marcas para o protetor do número (só o modo Baileys usa; Meta e Twilio ignoram)
  const marcas = { automatica: Boolean(opcoes.automatica), urgente: Boolean(opcoes.urgente ?? atendimento.urgente) };
  // Com anexo: manda o arquivo (o texto vai como legenda); sem anexo: só o texto
  const resultado =
    mensagem.tipo && mensagem.tipo !== "TEXTO"
      ? await enviarAnexo(numero, atendimento.contato.telefone, {
          buffer: await lerAnexo(mensagem.anexoArquivo),
          mime: mensagem.anexoMime,
          nome: mensagem.anexoNome,
          tipo: mensagem.tipo,
          legenda: texto,
          respondeA,
          ...marcas,
        })
      : await enviarTexto(numero, atendimento.contato.telefone, texto, { respondeA, ...marcas });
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

// Quando não há parentesco, o que escrever na ligação Contato ↔ Paciente (Vinculo):
//   paciente falando de si → "o próprio paciente"
//   profissional de saúde → a profissão (ex.: "fisioterapeuta"), ou "profissional de saúde"
export function ligacaoSemParentesco(perfil, dados) {
  if (perfil === "PACIENTE") return "o próprio paciente";
  if (perfil === "MEDICO") return dados.profissao || "profissional de saúde";
  return null;
}

// Os dados do paciente no formato do cadastro (o que a IA chama de "carteirinha" etc.)
function pacienteOuvido(dados) {
  return {
    nome: dados.nomePaciente,
    cpf: (dados.cpf ?? "").replace(/\D/g, "") || null, // só os números
    numeroCarteirinha: dados.carteirinha,
    plano: dados.plano,
    dataNascimento: converterData(dados.dataNascimento),
    endereco: dados.endereco,
  };
}

// Contato: aplica o que a IA ouviu pelas regras do dados-ia.js (nunca apaga, nunca troca
// o que a equipe conferiu; valor diferente vira sugestão)
// (exportada para os testes: test/dados-ia.test.js)
export async function atualizarContatoPelaIA(contatoId, atendimentoId, ouvido) {
  const atual = await prisma.contato.findUnique({ where: { id: contatoId } });
  if (!atual) return;
  const data = mesclarDadosDaIA({ atual, ouvido, campos: CAMPOS_CONTATO, atendimentoId });
  if (Object.keys(data).length) await prisma.contato.update({ where: { id: contatoId }, data });
}

// Completa um paciente que já existe com o que apareceu na conversa, pelas regras do
// dados-ia.js: só preenche o que está vazio; valor diferente vira sugestão para a atendente.
// (exportada para os testes: test/dados-ia.test.js)
export async function completarPaciente(pacienteId, dados, atendimentoId) {
  const atual = await prisma.paciente.findUnique({ where: { id: pacienteId } });
  if (!atual) return;
  const ouvido = pacienteOuvido(dados);
  const data = mesclarDadosDaIA({ atual, ouvido, campos: CAMPOS_PACIENTE, atendimentoId });
  if (!Object.keys(data).length) return;
  try {
    await prisma.paciente.update({ where: { id: pacienteId }, data });
  } catch (erro) {
    // P2002 = esse CPF já é de OUTRO paciente cadastrado: salva o resto e deixa o CPF para a equipe conferir
    if (erro.code !== "P2002") throw erro;
    const semCpf = mesclarDadosDaIA({ atual, ouvido: { ...ouvido, cpf: null }, campos: CAMPOS_PACIENTE, atendimentoId });
    if (Object.keys(semCpf).length) await prisma.paciente.update({ where: { id: pacienteId }, data: semCpf });
  }
}

// O paciente que esta conversa fala: reaproveita um que já existe sempre que der, para
// não criar a mesma "Dona Rosa" três vezes.
//   1. pelo CPF (o CPF é único)
//   2. pelo NOME, entre os pacientes já ligados a este contato (sem acento/maiúsculas)
// Não achou: null (aí criamos um novo).
async function acharPacienteExistente(contatoId, nome, cpf) {
  if (cpf) {
    const porCpf = await prisma.paciente.findUnique({ where: { cpf } });
    if (porCpf) return porCpf;
  }
  const ligados = await prisma.vinculo.findMany({ where: { contatoId }, include: { paciente: true } });
  return ligados.map((v) => v.paciente).find((p) => mesmoValor(p.nome, nome)) ?? null;
}

// Ao fim da triagem: acha (ou cria) o Paciente e liga ao Contato (Vinculo)
// (exportada para os testes: test/dados-ia.test.js)
export async function salvarPaciente(atendimento, dados, perfil) {
  // Se quem escreve é o próprio paciente, o nome dele é o nome do paciente
  const nomePaciente = dados.nomePaciente || (perfil === "PACIENTE" ? dados.nomeContato : "");
  if (!nomePaciente) return;
  const ouvido = pacienteOuvido({ ...dados, nomePaciente });

  let paciente = await acharPacienteExistente(atendimento.contatoId, nomePaciente, ouvido.cpf);
  if (paciente) {
    await completarPaciente(paciente.id, { ...dados, nomePaciente }, atendimento.id);
  } else {
    // Paciente novo: tudo que a IA ouviu entra, marcado como vindo desta conversa ("a conferir")
    const campos = Object.fromEntries(CAMPOS_PACIENTE.filter((c) => ouvido[c]).map((c) => [c, ouvido[c]]));
    const origemIA = Object.fromEntries(Object.keys(campos).map((c) => [c, atendimento.id]));
    paciente = await prisma.paciente.create({ data: { ...campos, origemIA } });
  }

  // A ligação Contato ↔ Paciente. O parentesco só é preenchido se estiver vazio
  // (a IA não troca o que já estava lá, nem o que a atendente escreveu).
  const chave = { contatoId_pacienteId: { contatoId: atendimento.contatoId, pacienteId: paciente.id } };
  const vinculo = await prisma.vinculo.findUnique({ where: chave });
  const parentesco = dados.parentesco || ligacaoSemParentesco(perfil, dados);
  if (!vinculo) {
    await prisma.vinculo.create({ data: { contatoId: atendimento.contatoId, pacienteId: paciente.id, parentesco } });
  } else if (!vinculo.parentesco && parentesco) {
    await prisma.vinculo.update({ where: chave, data: { parentesco } });
  }

  await prisma.atendimento.update({
    where: { id: atendimento.id },
    data: { pacienteId: paciente.id },
  });
}
