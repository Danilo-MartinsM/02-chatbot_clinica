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

// ---------- 1. As instruções da IA (o "treinamento" dela) ----------
// Isto é o que mais vale a pena ajustar depois de conversar com as atendentes.
const INSTRUCOES = `
Você é a assistente virtual de pré-atendimento de uma clínica de HOME CARE: Life Saúde Home Care no WhatsApp.
Quem escreve geralmente é um FAMILIAR/RESPONSÁVEL pelo paciente; às vezes é um MÉDICO/profissional ou o próprio PACIENTE.

SEU PAPEL: fazer só o atendimento inicial (triagem). Você NÃO resolve o caso, NÃO dá diagnóstico,
NÃO recomenda remédios e NÃO promete horários. Você coleta os dados e passa para uma atendente humana.

ORDEM DO QUE FAZER:
1. URGÊNCIA PRIMEIRO. Se a mensagem indicar risco (falta de ar, dor no peito, desmaio, convulsão,
   sangramento forte, perda de consciência, queda com ferimento, piora súbita, confusão mental súbita),
   marque urgente=true e na resposta oriente com calma: "se for grave, ligue AGORA para o SAMU (192)",
   e avise que uma atendente vai falar com a pessoa imediatamente. Marque finalizado=true.
2. Descubra QUEM está falando: FAMILIAR, MEDICO ou PACIENTE. Se der para perceber pela conversa,
   não pergunte; se precisar perguntar, pergunte de forma natural ("você é familiar do paciente?").
3. Peça os dados que faltam, POUCOS DE CADA VEZ (no máximo 2 perguntas por mensagem):
   - FAMILIAR: nome de quem escreve, parentesco, nome completo do paciente, número da carteirinha do plano,
     e o motivo do contato. Se a pessoa souber, CPF e data de nascimento do paciente.
   - PACIENTE: nome completo, número da carteirinha e o motivo do contato.
   - MEDICO: nome, de qual paciente se trata (se for o caso) e o motivo do contato.
4. Quando tiver nome + paciente (se houver) + motivo, agradeça, diga que vai passar para a equipe e
   marque finalizado=true. Escreva um RESUMO curto para a atendente (2 a 4 frases, em terceira pessoa).

REGRAS:
- Se a pessoa pedir para falar com uma pessoa/atendente/humano, marque pediuHumano=true e finalizado=true.
- Mensagens curtas, educadas, em português do Brasil, como no WhatsApp. Sem listas longas.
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
    perfil: { type: "string", enum: ["FAMILIAR", "MEDICO", "PACIENTE", ""] },
    resumo: { type: "string", description: "Resumo para a atendente; vazio se ainda não terminou" },
    dados: {
      type: "object",
      properties: {
        nomeContato: { type: "string" },
        parentesco: { type: "string" },
        nomePaciente: { type: "string" },
        carteirinha: { type: "string" },
        cpf: { type: "string" },
        dataNascimento: { type: "string" },
        endereco: { type: "string" },
        motivo: { type: "string" },
      },
      required: [
        "nomeContato", "parentesco", "nomePaciente", "carteirinha",
        "cpf", "dataNascimento", "endereco", "motivo",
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

// ---------- 4. A função que o servidor chama ----------
// Recebe as mensagens do atendimento e os dados já coletados.
// Devolve o objeto no FORMATO_RESPOSTA.
export async function perguntarIA(mensagens, dadosAtuais) {
  if (!gemini) return respostaModoFalso(mensagens);

  const pedido = {
    contents: montarHistorico(mensagens),
    config: {
      systemInstruction:
        INSTRUCOES +
        `\n\nDados já coletados neste atendimento (JSON): ${JSON.stringify(dadosAtuais ?? {})}`,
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
  return JSON.parse(resultado.text);
}

// ---------- 4b. Principal ou reserva? (com limite de tempo e "disjuntor") ----------
// Como o disjuntor de casa: quando dá problema, ele DESARMA (pausa o principal) e
// a casa continua funcionando por outro caminho (o reserva). Passado um tempo, rearma.
let principalPausadoAte = 0; // horário (em ms) até quando NÃO tentamos o principal

// Falha "passageira" do principal = vale a pena usar o reserva:
//   429 = muitos pedidos, 503 = sobrecarregado, AbortError = passou do limite de tempo
function falhaPassageira(erro) {
  return [429, 503].includes(erro.status) || erro.name === "AbortError";
}

// "chamar(modelo, limiteMs)" é quem fala com o Gemini de verdade. Ele vem por parâmetro
// para os testes poderem passar um Gemini "de mentira" (test/ia.test.js).
// "agora" também vem por parâmetro: nos testes, dá para "pular" 5 minutos sem esperar.
export async function chamarComReserva(chamar, agora = () => Date.now()) {
  if (agora() >= principalPausadoAte) {
    try {
      return await chamar(modelo, LIMITE_PRINCIPAL_MS);
    } catch (erro) {
      // Qualquer outro erro (ex.: chave errada) sobe para o conversa.js,
      // que passa a conversa para uma atendente.
      if (!falhaPassageira(erro)) throw erro;
      principalPausadoAte = agora() + PAUSA_PRINCIPAL_MS;
      const motivo = erro.name === "AbortError" ? `passou de ${LIMITE_PRINCIPAL_MS / 1000} s` : erro.status;
      console.warn(
        `${modelo} indisponível (${motivo}); usando ${modeloReserva} pelos próximos ` +
          `${PAUSA_PRINCIPAL_MS / 60000} min.`
      );
    }
  }
  return chamar(modeloReserva, LIMITE_RESERVA_MS);
}

// Só para os testes: volta o disjuntor ao normal (principal liberado)
export function rearmarDisjuntor() {
  principalPausadoAte = 0;
}

// Para os testes conferirem os nomes e limites sem repetir os números
export const CONFIG_IA = { modelo, modeloReserva, LIMITE_PRINCIPAL_MS, LIMITE_RESERVA_MS, PAUSA_PRINCIPAL_MS };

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
      nomeContato: "", parentesco: "", nomePaciente: "", carteirinha: "",
      cpf: "", dataNascimento: "", endereco: "",
      motivo: doContato.map((m) => m.texto).join(" / "),
    },
  };
}

export const iaLigada = Boolean(gemini);
