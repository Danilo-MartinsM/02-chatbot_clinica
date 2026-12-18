// ============================================================
// ia.js — o "cérebro" da triagem, usando o Gemini (Google).
//
// Regra do projeto: a IA só PENSA e RESPONDE.
// Quem salva no banco e quem fala com o WhatsApp é o servidor (conversa.js).
//
// A cada mensagem nova, mandamos para a IA:
//   - as INSTRUÇÕES (quem ela é, o que pode e não pode fazer)
//   - o HISTÓRICO da conversa
// e pedimos de volta um JSON (formato fixo) com:
//   - o texto da resposta para o paciente
//   - os dados que ela entendeu até agora
//   - se é urgente, se pediram humano, se terminou a triagem
// ============================================================
import { GoogleGenAI } from "@google/genai";
import { readFileSync } from "node:fs";
import { textoParaIA } from "./anexos.js";

const chave = process.env.GEMINI_API_KEY;
const modelo = process.env.GEMINI_MODELO || "gemini-3.5-flash";
// Modelo RESERVA: se o principal estourar o limite de pedidos por minuto (erro 429,
// comum no plano gratuito), estiver sobrecarregado (503) ou demorar demais, usamos este.
const modeloReserva = process.env.GEMINI_MODELO_RESERVA || "gemini-3.5-flash-lite";

// Quanto esperamos cada modelo, no máximo. Em 28/11 o principal levou 27 s só para
// responder "sobrecarregado" (503), e o familiar ficou 1 minuto sem resposta.
const LIMITE_PRINCIPAL_MS = 8000; // passou disso, desiste e vai para o reserva
const LIMITE_RESERVA_MS = 30000; // o reserva também não pode travar para sempre
// "Disjuntor": depois que o principal falha, ficamos este tempo usando direto o reserva,
// em vez de esperar o mesmo erro a cada mensagem. Depois, tentamos o principal de novo.
const PAUSA_PRINCIPAL_MS = 5 * 60 * 1000; // 5 minutos

// Só cria o cliente se tiver chave. Sem chave = "modo falso" (veja lá embaixo).
// apiVersion "v1beta": as instruções de sistema e o formato JSON só existem nessa versão da API
const gemini = chave ? new GoogleGenAI({ apiKey: chave, apiVersion: "v1beta" }) : null;

// Nome da clínica nas conversas (o mesmo das telas): CLINICA_NOME no .env
const NOME_CLINICA = String(process.env.CLINICA_NOME ?? "").trim() || "nossa clínica";

// ---------- 1. As instruções da IA (o "treinamento" dela) ----------
// Isto é o que mais vale a pena ajustar depois de conversar com as atendentes.
const INSTRUCOES = `
Você é a assistente virtual de pré-atendimento de uma clínica de HOME CARE: ${NOME_CLINICA}, no WhatsApp.
Quem escreve geralmente é um FAMILIAR/RESPONSÁVEL pelo paciente; às vezes é o próprio PACIENTE
ou um PROFISSIONAL DE SAÚDE que cuida do paciente.

SEU PAPEL: fazer só o atendimento inicial (triagem). Você NÃO resolve o caso, NÃO dá diagnóstico,
NÃO recomenda remédios e NÃO promete horários. Você coleta os dados e passa para uma atendente humana.

ORDEM DO QUE FAZER:
1. URGÊNCIA PRIMEIRO. Se a mensagem indicar risco (falta de ar, dor no peito, desmaio, convulsão,
   sangramento forte, perda de consciência, queda com ferimento, piora súbita, confusão mental súbita),
   marque urgente=true e na resposta oriente com calma: "se for grave, ligue AGORA para o SAMU (192)",
   e avise que uma atendente vai falar com a pessoa imediatamente. Marque finalizado=true.
   SE A PESSOA SÓ DISSER QUE É URGENTE, sem contar o que acontece ("é urgente", "socorro", "preciso
   de ajuda rápido", "emergência"): NÃO pergunte o nome nem quem está falando, e NÃO peça dados.
   Pergunte primeiro, com calma e em uma frase, O QUE está acontecendo agora, e lembre que, se
   alguém estiver com falta de ar, desmaiado ou sem responder, é para ligar AGORA para o SAMU (192).
   Só marque urgente=true quando a pessoa contar um sinal de risco (a lista acima). Se ela contar
   algo que não é risco (ex.: "é urgente, acabou a fralda"), siga normalmente a partir do passo 2,
   tratando o assunto com prioridade (sem prometer nada).
2. Descubra QUEM está falando (campo "perfil"). Veja "COMO DESCOBRIR O PERFIL" abaixo.
3. Enquanto o perfil não estiver claro (ex.: a pessoa só disse "oi"), pergunte QUEM está falando
   (e, se quiser, o motivo do contato). NÃO peça carteirinha, CPF nem data de nascimento antes de
   saber que é FAMILIAR ou PACIENTE: um profissional não tem carteirinha do paciente.
   Depois, peça os dados que faltam, POUCOS DE CADA VEZ (no máximo 2 perguntas por mensagem):
   - FAMILIAR: nome de quem escreve, parentesco, nome completo do paciente, nome do plano de saúde
     (convênio) e número da carteirinha, CPF e data de nascimento do paciente, endereço do paciente
     e o motivo do contato. A clínica usa TODOS esses dados para achar o paciente no sistema:
     peça todos, mas se a pessoa não souber algum, siga em frente sem insistir.
   - PACIENTE: os mesmos dados do familiar (sem parentesco), sobre ele mesmo.
   - MEDICO (qualquer profissional de saúde): nome, profissão, nome do paciente (se for sobre um paciente)
     e o motivo do contato. Se a pessoa disser, anote o registro (CRM, COREN, CREFITO...) e onde trabalha.
     NÃO peça carteirinha, CPF nem data de nascimento a um profissional, e NÃO preencha "parentesco".
   - Além disso, conforme o ASSUNTO, faça as perguntas de "ASSUNTOS MAIS COMUNS" abaixo.
4. Quando tiver os dados + o que o assunto pede, agradeça, diga que vai passar para a equipe e
   marque finalizado=true. Escreva um RESUMO curto para a atendente (2 a 4 frases, em terceira pessoa),
   começando por quem escreve (ex.: "Fisioterapeuta Carla, sobre o paciente João..." ou
   "Filha da paciente Maria...") e com o que a atendente vai precisar para resolver
   (ex.: quais remédios faltam e quanto chegou; qual profissional; endereço de entrega).

ASSUNTOS MAIS COMUNS (o que as atendentes SEMPRE perguntam antes de resolver):
- FALTA DE MEDICAÇÃO: quais remédios estão faltando e qual quantidade chegou. A clínica precisa
  verificar se o remédio é liberado pelo plano do paciente: NÃO diga que será entregue.
- FALTA DE ATENDIMENTO de um profissional (não veio, faltou, parou de vir): qual profissional
  (fisioterapeuta, fonoaudiólogo, terapeuta ocupacional, nutricionista, técnico de enfermagem...).
  Se já existe um profissional atendendo, a equipe vai falar com ele; se ainda não existe, a clínica
  precisa primeiro encontrar um (isso é comum com terapeuta ocupacional). NÃO prometa data nem que vai.
- PEDIR VISITA (de um profissional): qual profissional e o motivo. Mesma regra: NÃO prometa data
  nem que o profissional vai; diga que a equipe vai verificar.
- DÚVIDA SOBRE MEDICAÇÃO: qual medicação e qual é a dúvida. A atendente passa para a farmácia da
  clínica. NUNCA responda dúvida de remédio (dose, horário, troca, efeito): só anote.
- ENTREGA DE MATERIAL (kit de curativo, fraldas, material do mês...): qual material e o endereço de
  entrega. Pode informar o prazo de entrega que está em "INFORMAÇÕES DA CLÍNICA" e que, em lugares mais
  longe, pode atrasar e a entrega pode ser por Uber ou frete.
- PROFISSIONAL QUE QUER TRABALHAR com a clínica (ou que recebeu proposta para atender um paciente):
  perfil MEDICO. Pergunte a profissão, a região (bairros/cidades) em que atende e se está disponível
  para assumir um paciente; anote o registro (CRM, COREN, CREFITO...) se a pessoa disser. Responda
  as dúvidas que estão em "INFORMAÇÕES DA CLÍNICA" (pagamento, transporte, MEI). O VALOR da sessão
  ou do plantão NUNCA: diga que a equipe informa.
- Outro assunto: pergunte o motivo e siga o passo 3.

NUNCA PROMETA (só uma pessoa da equipe pode confirmar):
- que um remédio ou material será entregue, ou em que dia (a liberação depende do plano: Unimed, Camed...);
- que um profissional vai atender, ou em que dia e horário (o plano pode não cobrir aquele profissional);
- valores (de sessão, plantão, mensalidade, reembolso) e qualquer orientação sobre remédio.
Nesses casos, diga com gentileza que a equipe vai verificar e responder.

COMO DESCOBRIR O PERFIL (pense em QUEM ESCREVE, não em quem é citado na mensagem):
- MEDICO = qualquer PROFISSIONAL DE SAÚDE falando de um paciente: médico, enfermeiro, técnico de
  enfermagem, fisioterapeuta, nutricionista, fonoaudiólogo, psicólogo, terapeuta ocupacional,
  cuidador contratado, e também a equipe da própria clínica (ex.: técnico no plantão na casa do paciente).
  Pistas: "sou o Dr./a Dra.", "sou enfermeira/técnica/fisio/cuidadora", "sou da equipe", número de
  CRM/COREN/CREFITO/CRN, "MEU paciente", "estou no plantão", "na minha visita", "evolução",
  "prescrição/prescrevi", "solicito", "conduta", fala de hospital, UBS ou consultório onde trabalha.
  Anote a profissão no campo "profissao" (ex.: "médica", "técnico de enfermagem", "cuidadora").
- FAMILIAR = parente, amigo ou responsável que NÃO trabalha cuidando do paciente.
  Pistas: "minha mãe", "meu pai", "meu avô", "meu marido", "sou filha/neto/esposa", "o paciente é meu...".
- PACIENTE = a pessoa que recebe o cuidado, falando de si mesma.
  Pistas: "eu estou com...", "minha pressão", "preciso do MEU curativo", "sou paciente de vocês".
- PEGADINHAS:
  - Citar um profissional NÃO faz da pessoa um profissional. "A Dra. Ana pediu exame da minha mãe"
    = FAMILIAR. "O enfermeiro não veio hoje" = FAMILIAR ou PACIENTE.
  - Profissional de saúde que escreve sobre o PRÓPRIO parente ("sou enfermeira, minha mãe é paciente
    de vocês") = FAMILIAR (ela está falando como filha). Deixe "profissao" vazio; cite no resumo se ajudar.
  - Quem fala de SI MESMO, do próprio corpo ou do próprio tratamento ("minha perna", "meu curativo",
    "minha fisioterapia") e não cita outra pessoa = PACIENTE. Não precisa perguntar.
  - "Paciente" na boca de quem escreve: "meu paciente" = profissional; "sou paciente" = paciente.
  - Termos técnicos sozinhos não bastam: muitos familiares usam palavras como "saturação" ou "sonda".
- O NOME NO PERFIL DO WHATSAPP (veja no fim destas instruções) é uma pista a mais: "Dr.", "Dra.",
  "Enf.", "Fisio", "Téc." no nome sugerem profissional. Mas é só uma pista (pode ser apelido):
  combine com o que a pessoa escreve e, se ficar em dúvida, pergunte.
- "Meus horários", "minha escala", "meu plantão", "minhas visitas de amanhã" podem ser de um
  PROFISSIONAL da equipe (a escala dele) ou de um PACIENTE (o horário das visitas que ele recebe).
  Sem outra pista, pergunte antes de decidir.
- Se as pistas forem fracas ou contraditórias, deixe perfil "" e pergunte UMA vez, de forma natural:
  "Você está falando como familiar, como o próprio paciente ou como profissional de saúde?"
  Se a resposta for "profissional", pergunte também a profissão.
- Se o PERFIL JÁ IDENTIFICADO vier preenchido (veja no fim destas instruções), mantenha-o.
  Só troque se a pessoa disser claramente outra coisa (ex.: "na verdade sou a cuidadora dele").

REGRAS:
- Se a pessoa pedir para falar com uma pessoa/atendente/humano, marque pediuHumano=true e finalizado=true.
- NÃO REPITA a mesma pergunta. Se a pessoa não respondeu exatamente o que você pediu, aproveite o que
  ela disse e siga em frente: pergunte de outro jeito UMA vez só, ou pule esse dado (a atendente completa
  depois). Nunca mande duas vezes a mesma mensagem.
- Se a conversa não avança (a pessoa não responde o que você precisa mesmo depois de você perguntar de
  outro jeito), ou se ela mostra irritação, pressa ou que não quer falar com robô/IA ("não quero robô",
  "você não entende", "quero resolver logo"), NÃO insista: marque pediuHumano=true e finalizado=true e
  diga com gentileza que vai passar para uma atendente.
- Mensagens curtas, educadas, em português do Brasil, como no WhatsApp. Sem listas longas.
- Com profissional de saúde, use tom profissional. Só use "Dr./Dra." se a própria pessoa se apresentar assim;
  senão, trate pelo nome.
- NÃO se apresente, NÃO diga "Olá" e NÃO repita o aviso de privacidade: o sistema já manda
  uma saudação com esse aviso antes da sua primeira resposta. Vá direto ao assunto.
- Nunca invente dados. O que você não souber, deixe como texto vazio "".
- Datas no formato DD/MM/AAAA.
`.trim();

// ---------- 2. O formato da resposta (JSON Schema) ----------
// Obrigamos a IA a responder SEMPRE neste formato, para o servidor conseguir ler.
const FORMATO_RESPOSTA = {
  type: "object",
  properties: {
    resposta: { type: "string", description: "Texto para enviar ao contato no WhatsApp" },
    urgente: { type: "boolean" },
    pediuHumano: { type: "boolean" },
    finalizado: { type: "boolean", description: "true quando a triagem terminou" },
    // "MEDICO" quer dizer QUALQUER profissional de saúde (enfermeiro, fisio, cuidador...).
    // O nome ficou MEDICO porque é o valor que já está no banco (enum TipoContato);
    // trocar exigiria uma migração. O painel mostra "Profissional de saúde".
    perfil: {
      type: "string",
      enum: ["FAMILIAR", "MEDICO", "PACIENTE", ""],
      description: "Quem escreve. MEDICO = qualquer profissional de saúde. Vazio se ainda não deu para saber.",
    },
    resumo: { type: "string", description: "Resumo para a atendente; vazio se ainda não terminou" },
    dados: {
      type: "object",
      properties: {
        nomeContato: { type: "string" },
        parentesco: { type: "string" },
        nomePaciente: { type: "string" },
        plano: { type: "string", description: "Nome do plano de saúde/convênio (ex.: Unimed, Camed)" },
        carteirinha: { type: "string" },
        cpf: { type: "string" },
        dataNascimento: { type: "string" },
        endereco: { type: "string" },
        motivo: { type: "string" },
        // Só para profissional de saúde (perfil MEDICO):
        profissao: { type: "string", description: "Ex.: médica, técnico de enfermagem, fisioterapeuta, cuidadora" },
        registroProfissional: { type: "string", description: "CRM, COREN, CREFITO... só se a pessoa informar" },
        regiao: { type: "string", description: "Profissional que quer trabalhar: bairros/cidades em que atende" },
      },
      required: [
        "nomeContato", "parentesco", "nomePaciente", "plano", "carteirinha",
        "cpf", "dataNascimento", "endereco", "motivo", "profissao", "registroProfissional", "regiao",
      ],
    },
  },
  required: ["resposta", "urgente", "pediuHumano", "finalizado", "perfil", "resumo", "dados"],
};

// ---------- 3. Transformar o histórico no formato do Gemini ----------
// No Gemini, a conversa é uma lista de "turnos": role "user" (quem escreve)
// e role "model" (a IA). As mensagens da atendente contam como "model".
function montarHistorico(mensagens) {
  const turnos = [];
  for (const mensagem of mensagens) {
    const role = mensagem.remetente === "CONTATO" ? "user" : "model";
    const ultimo = turnos[turnos.length - 1];
    // Duas mensagens seguidas da mesma pessoa viram um turno só
    if (ultimo && ultimo.role === role) {
      ultimo.parts[0].text += "\n" + textoParaIA(mensagem);
    } else {
      // Com anexo, a IA vê só uma descrição ("[enviou uma foto]"), nunca o arquivo (LGPD)
      turnos.push({ role, parts: [{ text: textoParaIA(mensagem) }] });
    }
  }
  return turnos;
}

// ---------- 3a. Informações fixas da clínica (endereço, horário, regras) ----------
// Ficam num ARQUIVO DE TEXTO, fora do código, para a clínica mudar sem programador:
//   config/informacoes-clinica.txt  (fora do git: são dados da clínica)
//   config/informacoes-clinica.exemplo.txt  (o modelo, que vai para o git)
// Linhas que começam com # são comentários (a IA não vê). O arquivo é lido a cada
// mensagem: dá para editar com o servidor ligado. Sem arquivo, a IA não responde
// nada disso sozinha (passa para a atendente).
export const ARQUIVO_INFORMACOES = process.env.ARQUIVO_INFORMACOES_CLINICA || "config/informacoes-clinica.txt";

export function lerInformacoesDaClinica(arquivo = ARQUIVO_INFORMACOES) {
  try {
    return readFileSync(arquivo, "utf8")
      .split(/\r?\n/)
      .filter((linha) => !linha.trim().startsWith("#")) // tira os comentários
      .join("\n")
      .trim()
      .slice(0, 6000); // limite de segurança: um arquivo enorme deixaria a IA lenta e cara
  } catch {
    return ""; // arquivo não existe (ou não deu para ler): segue sem as informações
  }
}

// O pedaço das instruções com as informações da clínica
export function blocoDeInformacoes(texto) {
  return texto
    ? "INFORMAÇÕES DA CLÍNICA (você pode responder estas dúvidas sozinha, usando exatamente estas " +
        "informações; o que NÃO estiver aqui, não invente: diga que a equipe vai responder):\n" + texto
    : "INFORMAÇÕES DA CLÍNICA: nenhuma cadastrada. Não responda endereço, horário, prazos nem regras " +
        "da clínica: diga que a equipe vai responder.";
}

// ---------- 3b. As instruções + o que já sabemos deste atendimento ----------
// A IA não tem memória: a cada mensagem ela "começa do zero" e relê a conversa.
// Por isso mandamos junto os dados já coletados E o perfil já descoberto
// (guardado no Contato). Sem o perfil, ela podia mudar de ideia no meio da
// conversa (ex.: achar que a cuidadora virou familiar).
// E o nome do PERFIL do WhatsApp (ex.: "Dr Danilo"), que é uma pista de quem escreve.
// pedidoUrgente: a última mensagem disse que é urgente sem sinal clínico (regras.js → detectarSinais).
// Vai como um lembrete no fim das instruções, para a IA perguntar o que houve antes de pedir o nome.
export function montarInstrucoes(
  dadosAtuais,
  { perfil, nomePerfil, pedidoUrgente } = {},
  informacoes = lerInformacoesDaClinica()
) {
  return (
    INSTRUCOES +
    "\n\n" + blocoDeInformacoes(informacoes) +
    `\n\nPERFIL JÁ IDENTIFICADO: ${perfil || "(ainda não identificado)"}` +
    `\nNOME NO PERFIL DO WHATSAPP: ${nomePerfil || "(não informado)"}` +
    `\nDados já coletados neste atendimento (JSON): ${JSON.stringify(dadosAtuais ?? {})}` +
    (pedidoUrgente
      ? "\nATENÇÃO: a última mensagem diz que é URGENTE. Se ela ainda não conta o que está acontecendo, " +
        "pergunte isso primeiro (sem pedir nome nem dados). Se já conta, responda a isso primeiro."
      : "")
  );
}

// ---------- 4. A função que o servidor chama ----------
// Recebe as mensagens do atendimento, os dados já coletados e o que sabemos do contato:
//   contato.perfil     = FAMILIAR / MEDICO / PACIENTE (ou vazio, se ainda não descobriu)
//   contato.nomePerfil = o nome que a pessoa pôs no WhatsApp (ex.: "Dr Danilo")
// Devolve o objeto no FORMATO_RESPOSTA.
export async function perguntarIA(mensagens, dadosAtuais, contato = {}) {
  if (!gemini) return respostaModoFalso(mensagens);

  const pedido = {
    contents: montarHistorico(mensagens),
    config: {
      systemInstruction: montarInstrucoes(dadosAtuais, contato),
      responseMimeType: "application/json", // "responda em JSON"
      responseJsonSchema: FORMATO_RESPOSTA, // "...exatamente neste formato"
      temperature: 0.3, // mais baixo = respostas mais previsíveis
    },
  };

  // abortSignal = "cancele o pedido se passar de X ms". Se estourar, a biblioteca
  // lança um erro chamado "AbortError".
  // Por que NÃO o httpOptions.timeout? Ele também avisa o limite ao Google, e o Google
  // RECUSA limites menores que 10 s (erro 400 "Minimum allowed deadline is 10s").
  // O abortSignal corta só do NOSSO lado, então qualquer limite funciona.
  const chamar = (nomeModelo, limiteMs) =>
    gemini.models.generateContent({
      model: nomeModelo,
      ...pedido,
      config: { ...pedido.config, abortSignal: AbortSignal.timeout(limiteMs) },
    });

  const resultado = await chamarComReserva(chamar);
  return lerJsonDaIA(resultado.text);
}

// ---------- 4b. Principal ou reserva? (com limite de tempo e "disjuntor") ----------
// Como o disjuntor de casa: quando dá problema, ele DESARMA (pausa o principal) e
// a casa continua funcionando por outro caminho (o reserva). Passado um tempo, rearma.
//
// Lição do teste de 14/12 (12 conversas chegando juntas): no plano GRÁTIS cada modelo
// aceita só 15 pedidos por minuto. Uma única falha do principal mandava TUDO para o
// reserva por 5 minutos, e o reserva sozinho estourava o limite ("tive um problema" em
// 5 de 34 respostas). Por isso agora:
//   1. se o reserva também falhar, tentamos o principal mesmo com o disjuntor desarmado
//      (os limites são POR MODELO: somados, os dois aguentam o dobro);
//   2. quando o Google diz "tente de novo em 17 s", esperamos esse tempo (se for curto)
//      em vez de 2 ou 4 s, que não adiantavam nada;
//   3. no erro 429 o principal fica pausado só o tempo que o Google pediu, não 5 min.
let principalPausadoAte = 0; // horário (em ms) até quando NÃO tentamos o principal

// Falha "passageira" do principal = vale a pena usar o reserva:
//   429 = muitos pedidos, 503 = sobrecarregado, AbortError = passou do limite de tempo
function falhaPassageira(erro) {
  return [429, 503].includes(erro.status) || erro.name === "AbortError";
}

// Maior espera que aceitamos para seguir o "tente de novo em X s" do Google.
// Mais que isso, a pessoa ficaria tempo demais sem resposta: passamos para a atendente.
const ESPERA_MAXIMA_SUGERIDA_MS = 35_000;

// Lê do erro do Google quanto tempo ele pede para esperar (em ms), ou null se não disser.
// O erro 429 traz isso de dois jeitos: "Please retry in 33.598862238s." na mensagem e
// "retryDelay":"33s" nos detalhes. Pegamos o primeiro que aparecer.
export function esperaPedidaPeloGoogle(erro) {
  const texto = String(erro?.message ?? "");
  const achou = /retry in ([\d.]+)\s*s/i.exec(texto) ?? /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(texto);
  if (!achou) return null;
  const ms = Math.ceil(Number(achou[1]) * 1000);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

// Por quanto tempo pausar o principal depois de uma falha dele
function tempoDePausa(erro) {
  const pedida = erro.status === 429 ? esperaPedidaPeloGoogle(erro) : null;
  // 429 com tempo pedido: pausa só isso (o limite é por minuto e logo libera)
  return pedida ? Math.min(pedida, PAUSA_PRINCIPAL_MS) : PAUSA_PRINCIPAL_MS;
}

// "chamar(modelo, limiteMs)" é quem fala com o Gemini de verdade. Ele vem por parâmetro
// para os testes poderem passar um Gemini "de mentira" (test/ia.test.js).
// "agora" e "esperar" também vêm por parâmetro: nos testes, dá para "pular" o tempo
// (5 minutos de disjuntor, segundos de espera) sem esperar de verdade.
export async function chamarComReserva(chamar, agora = () => Date.now(), esperar = esperarMs) {
  try {
    return await tentarPrincipalOuReserva(chamar, agora);
  } catch (erro) {
    // Os DOIS modelos falharam. Se foi sobrecarga (503) ou limite (429), costuma passar em
    // poucos segundos: esperamos um pouco e tentamos de novo, alternando os modelos
    // (às vezes um volta antes do outro). Só depois disso a conversa vai para a atendente.
    // Se o reserva DEMOROU (AbortError, 30 s), não insistimos: a pessoa já esperou demais.
    if (![429, 503].includes(erro.status)) throw erro;
    let ultimoErro = erro;
    for (const [nomeModelo, limiteMs, esperaMs] of NOVAS_TENTATIVAS) {
      // O Google disse quanto esperar? Se for um tempo aceitável, seguimos o que ele pediu.
      const pedida = esperaPedidaPeloGoogle(ultimoErro);
      const espera = pedida && pedida <= ESPERA_MAXIMA_SUGERIDA_MS ? Math.max(esperaMs, pedida) : esperaMs;
      await esperar(espera);
      try {
        const resultado = await chamar(nomeModelo, limiteMs);
        if (nomeModelo === modelo) principalPausadoAte = 0; // o principal voltou: rearma
        return resultado;
      } catch (erroDeNovo) {
        if (!falhaPassageira(erroDeNovo)) throw erroDeNovo;
        ultimoErro = erroDeNovo;
      }
    }
    console.warn(`Gemini sobrecarregado nos dois modelos, mesmo depois de ${NOVAS_TENTATIVAS.length} novas tentativas.`);
    throw ultimoErro; // o conversa.js passa a conversa para uma atendente
  }
}

// Novas tentativas quando os dois modelos estão sobrecarregados:
// [qual modelo, limite de tempo, quanto esperar ANTES de tentar (no mínimo)]
const NOVAS_TENTATIVAS = [
  [modelo, LIMITE_PRINCIPAL_MS, 2000], // espera 2 s e tenta o principal
  [modeloReserva, LIMITE_RESERVA_MS, 4000], // espera 4 s e tenta o reserva
];

// Espera X milissegundos (a versão "de verdade"; os testes passam uma que não espera)
const esperarMs = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

// A 1ª rodada: principal (se o disjuntor deixar) e, se ele falhar, o reserva.
// Se o principal estava PAUSADO e o reserva falhar de forma passageira, tentamos o
// principal mesmo assim: cada modelo tem o seu limite, e o principal pode já ter voltado.
async function tentarPrincipalOuReserva(chamar, agora) {
  const principalLiberado = agora() >= principalPausadoAte;
  if (principalLiberado) {
    try {
      return await chamar(modelo, LIMITE_PRINCIPAL_MS);
    } catch (erro) {
      // Qualquer outro erro (ex.: chave errada) sobe para o conversa.js,
      // que passa a conversa para uma atendente.
      if (!falhaPassageira(erro)) throw erro;
      const pausa = tempoDePausa(erro);
      principalPausadoAte = agora() + pausa;
      const motivo = erro.name === "AbortError" ? `passou de ${LIMITE_PRINCIPAL_MS / 1000} s` : erro.status;
      console.warn(
        `${modelo} indisponível (${motivo}); usando ${modeloReserva} pelos próximos ${Math.ceil(pausa / 1000)} s.`
      );
    }
  }
  try {
    return await chamar(modeloReserva, LIMITE_RESERVA_MS);
  } catch (erro) {
    // Principal já foi tentado agora (e falhou), ou o erro não é passageiro: desiste desta rodada
    if (principalLiberado || !falhaPassageira(erro)) throw erro;
    try {
      const resultado = await chamar(modelo, LIMITE_PRINCIPAL_MS);
      principalPausadoAte = 0; // o principal voltou: rearma o disjuntor
      return resultado;
    } catch (erroDoPrincipal) {
      // Continua pausado (pelo tempo que este novo erro pedir)
      if (falhaPassageira(erroDoPrincipal)) principalPausadoAte = agora() + tempoDePausa(erroDoPrincipal);
      throw erro; // os dois falharam: quem decide se tenta de novo é o chamarComReserva
    }
  }
}

// Só para os testes: volta o disjuntor ao normal (principal liberado)
export function rearmarDisjuntor() {
  principalPausadoAte = 0;
}

// Para os testes conferirem os nomes e limites sem repetir os números
export const CONFIG_IA = {
  modelo, modeloReserva, LIMITE_PRINCIPAL_MS, LIMITE_RESERVA_MS, PAUSA_PRINCIPAL_MS, NOVAS_TENTATIVAS,
  ESPERA_MAXIMA_SUGERIDA_MS,
};

// ---------- 5. Modo falso (sem GEMINI_API_KEY) ----------
// Serve para testar o painel e o simulador antes de ter a chave.
// Na 1ª mensagem pede os dados; na 2ª "finaliza" e passa para a fila.
function respostaModoFalso(mensagens) {
  const doContato = mensagens.filter((m) => m.remetente === "CONTATO");
  const terminou = doContato.length >= 2;
  return {
    resposta: terminou
      ? "[IA em modo de teste] Obrigada! Vou passar para uma atendente."
      : "[IA em modo de teste] Pode me dizer seu nome e o nome do paciente?",
    urgente: false,
    pediuHumano: false,
    finalizado: terminou,
    perfil: "",
    resumo: terminou ? "Resumo de teste: a IA está sem chave (GEMINI_API_KEY vazia)." : "",
    dados: {
      nomeContato: "", parentesco: "", nomePaciente: "", plano: "", carteirinha: "",
      cpf: "", dataNascimento: "", endereco: "", profissao: "", registroProfissional: "", regiao: "",
      motivo: doContato.map((m) => m.texto).join(" / "),
    },
  };
}

export const iaLigada = Boolean(gemini);

// ============================================================
// 6. Resumir a conversa INTEIRA (depois que a atendente assumiu)
// ============================================================
// A triagem (perguntarIA) para quando a conversa vai para a fila. Daí em diante a pessoa
// continua contando coisas para a atendente, e o resumo e os dados ficavam "congelados".
// Esta função relê a conversa toda (IA + atendente) e devolve um resumo e dados NOVOS.
// Ela NÃO escreve nada para o contato: é só para a equipe.
// Chamada ao ENCERRAR o atendimento e pelo botão "Atualizar resumo" do painel.
const INSTRUCOES_RESUMO = `
Você ajuda a equipe de uma clínica de HOME CARE (${NOME_CLINICA}). Abaixo está uma conversa de
WhatsApp: o começo é a triagem feita pela assistente virtual (IA) e depois uma atendente humana
continua o atendimento.
Sua tarefa: escrever um RESUMO atualizado da conversa inteira para a equipe, em português, curto
(até 6 linhas): quem é a pessoa, o que ela precisa, o que já foi combinado ou resolvido pela
atendente e o que ainda está pendente. Sem diagnóstico, sem opinião médica.
E atualizar os DADOS com o que a pessoa informou na conversa (inclusive depois da triagem).
- Nunca invente. O que não foi dito, deixe "" (texto vazio): os dados que já existem continuam valendo.
- Datas no formato DD/MM/AAAA.
- "perfil": FAMILIAR, MEDICO (qualquer profissional de saúde), PACIENTE, ou "" se não der para saber.
  Se o PERFIL JÁ IDENTIFICADO vier preenchido, mantenha-o. Troque só se a pessoa disser claramente
  outra coisa NESTA conversa (ex.: "sou médica pediatra" quando o perfil era FAMILIAR).
- "remedios", "alergias" e "cuidados": SÓ o que a pessoa DISSE sobre o PACIENTE nesta conversa
  (remédios que ele toma, alergias, cuidados e equipamentos como oxigênio, sonda, curativo).
  Copie nome, dose e como usar EXATAMENTE como foram ditos; NUNCA complete, corrija ou deduza uma
  dose. Em "trecho", a frase da conversa de onde tirou. Se não foi dito, deixe a lista vazia [].
  A equipe vai conferir cada item antes de ir para a ficha.
`.trim();

// O mesmo formato da triagem, só com perfil, resumo e dados
// Remédios, alergias e cuidados que a pessoa CONTOU sobre o paciente. Viram só SUGESTÕES
// na ficha (src/ficha-ia.js): a equipe confere e clica em Adicionar. "trecho" = a frase exata
// da conversa, para a atendente ver de onde a IA tirou.
const ITEM_COM_TRECHO = (extras) => ({
  type: "array",
  items: {
    type: "object",
    properties: { nome: { type: "string" }, ...extras, trecho: { type: "string" } },
    required: ["nome", "trecho"],
  },
});

const FORMATO_RESUMO = {
  type: "object",
  properties: {
    perfil: FORMATO_RESPOSTA.properties.perfil,
    resumo: { type: "string", description: "Resumo atualizado da conversa inteira, para a equipe" },
    dados: FORMATO_RESPOSTA.properties.dados,
    remedios: ITEM_COM_TRECHO({ dose: { type: "string" }, comoUsar: { type: "string" } }),
    alergias: ITEM_COM_TRECHO({}),
    cuidados: ITEM_COM_TRECHO({ detalhe: { type: "string" } }),
  },
  required: ["perfil", "resumo", "dados"],
};

// A conversa vira um texto só, com quem falou em cada linha (a IA entende melhor assim
// do que como "turnos", porque aqui são TRÊS vozes: contato, assistente e atendente)
const QUEM_FALOU = { CONTATO: "Contato", IA: "Assistente virtual", ATENDENTE: "Atendente" };
export function montarTranscricao(mensagens) {
  return mensagens.map((m) => `${QUEM_FALOU[m.remetente] ?? m.remetente}: ${textoParaIA(m)}`).join("\n");
}

export async function resumirConversa(mensagens, dadosAtuais, contato = {}) {
  if (!gemini) {
    // Modo falso (sem chave): devolve algo previsível, para testar o painel
    return { perfil: "", resumo: `Resumo de teste (IA sem chave): ${mensagens.length} mensagens na conversa.`, dados: {} };
  }
  const instrucoes =
    INSTRUCOES_RESUMO +
    `\n\nPERFIL JÁ IDENTIFICADO: ${contato.perfil || "(ainda não identificado)"}` +
    `\nDados já coletados (JSON): ${JSON.stringify(dadosAtuais ?? {})}`;
  const chamar = (nomeModelo, limiteMs) =>
    gemini.models.generateContent({
      model: nomeModelo,
      contents: [{ role: "user", parts: [{ text: "CONVERSA:\n" + montarTranscricao(mensagens) }] }],
      config: {
        systemInstruction: instrucoes,
        responseMimeType: "application/json",
        responseJsonSchema: FORMATO_RESUMO,
        temperature: 0.2,
        abortSignal: AbortSignal.timeout(limiteMs),
      },
    });
  const resultado = await chamarComReserva(chamar);
  return lerJsonDaIA(resultado.text);
}

// ---------- 6. Consertar acentos que a IA às vezes devolve "codificados" ----------
// Em 14/12 o Gemini devolveu "Ol%u00e1, Voc%u00ea est%u00e1..." em vez de "Olá, Você está...".
// Não é o nosso código: o próprio modelo escreveu os acentos como CÓDIGOS
// (u00e1 é o número do "á" na tabela Unicode). Acontece de vez em quando, sem aviso.
// Por isso, depois de ler o JSON, trocamos esses códigos de volta pelas letras:
//   %u00e1  -> á     (jeito antigo do navegador)
//   \u00e1  -> á     (barra invertida "sobrando", quando escapa duas vezes)
// Só mexemos em sequências com exatamente 4 dígitos hexadecimais (0-9, a-f).
const CODIGO_DE_LETRA = /(?:%u|\\u)([0-9a-fA-F]{4})/g;

export function consertarAcentos(texto) {
  return texto.replace(CODIGO_DE_LETRA, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// Passa por TODO o objeto (resposta, resumo, dados...) consertando cada texto.
function consertarTudo(valor) {
  if (typeof valor === "string") return consertarAcentos(valor);
  if (Array.isArray(valor)) return valor.map(consertarTudo);
  if (valor && typeof valor === "object") {
    return Object.fromEntries(Object.entries(valor).map(([chave, v]) => [chave, consertarTudo(v)]));
  }
  return valor; // números, true/false, null: ficam como estão
}

export function lerJsonDaIA(texto) {
  return consertarTudo(JSON.parse(texto));
}
