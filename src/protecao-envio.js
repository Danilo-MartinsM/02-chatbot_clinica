// ============================================================
// protecao-envio.js — cuidados para o WhatsApp NÃO bloquear o número (só no modo Baileys).
//
// A Baileys é uma biblioteca NÃO OFICIAL. O WhatsApp desconfia de números que se comportam
// como robô: respostas instantâneas, sem "digitando...", e muitas mensagens em pouco tempo.
// Este arquivo deixa o envio mais parecido com o de uma pessoa:
//
//   1. LIMITE POR MINUTO: cada número manda no máximo N mensagens a cada 60 segundos.
//      Passou disso, a mensagem espera a vez (não se perde: só sai um pouco depois).
//   2. "DIGITANDO...": antes de uma resposta AUTOMÁTICA (da IA), o contato vê "digitando..."
//      por um tempo que cresce com o tamanho do texto (como alguém escrevendo de verdade).
//      Mensagens da atendente não esperam: ela já digitou no painel.
//   3. URGÊNCIA NÃO ESPERA: mensagem de urgência (orientação do SAMU 192) pula o "digitando..."
//      e não fica presa no limite por minuto.
//   4. ORDEM: mensagens para o MESMO contato saem sempre na ordem em que foram pedidas.
//
// Nada aqui fala com o WhatsApp: o baileys-cliente.js chama estas funções antes de enviar.
// O relógio (agora) e a espera (esperar) vêm por parâmetro para os testes não precisarem
// esperar segundos de verdade.
// ============================================================

// Valores padrão (dá para trocar no .env, veja lerConfigProtecao abaixo)
export const PADRAO = {
  maxPorMinuto: 20, // mensagens por minuto, por número conectado
  digitandoMinimoMs: 1200, // "digitando..." mais curto (respostas pequenas)
  digitandoPorLetraMs: 30, // quanto cada letra acrescenta
  digitandoMaximoMs: 6000, // nunca mais que isso (o contato não pode ficar esperando)
};

const UM_MINUTO = 60_000;
const esperarDeVerdade = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Quanto tempo mostrar "digitando..." antes de mandar este texto.
//   automatica: true = resposta da IA (simula digitação); false = atendente (0, ela já digitou)
//   urgente: true = 0 (urgência sai na hora)
//   aleatorio: número de 0 a 1 (Math.random). Variar um pouco (±15%) parece mais humano.
export function tempoDigitando(texto, { automatica = false, urgente = false, aleatorio = Math.random } = {}, config = PADRAO) {
  if (urgente || !automatica) return 0;
  const letras = String(texto ?? "").length;
  const base = config.digitandoMinimoMs + letras * config.digitandoPorLetraMs;
  const variacao = 0.85 + aleatorio() * 0.3; // entre 85% e 115%
  return Math.round(Math.min(config.digitandoMaximoMs, base * variacao));
}

// Lê os valores do .env (vazio ou inválido = usa o padrão)
//   WHATSAPP_WEB_MAX_POR_MINUTO   → limite de mensagens por minuto (ex.: 20)
//   WHATSAPP_WEB_DIGITANDO_MAX_MS → teto do "digitando..." em milissegundos (ex.: 6000; 0 desliga)
export function lerConfigProtecao(env = process.env) {
  const numero = (valor, padrao) => {
    const n = Number(valor);
    return valor !== undefined && valor !== "" && Number.isFinite(n) && n >= 0 ? n : padrao;
  };
  const max = numero(env.WHATSAPP_WEB_MAX_POR_MINUTO, PADRAO.maxPorMinuto);
  const teto = numero(env.WHATSAPP_WEB_DIGITANDO_MAX_MS, PADRAO.digitandoMaximoMs);
  return {
    ...PADRAO,
    maxPorMinuto: max >= 1 ? Math.floor(max) : PADRAO.maxPorMinuto, // 0 não faz sentido: usa o padrão
    digitandoMaximoMs: teto,
    digitandoMinimoMs: Math.min(PADRAO.digitandoMinimoMs, teto), // teto 0 = sem "digitando..."
  };
}

// ============================================================
// criarProtetor: o "porteiro" de UM número conectado.
//
// Uso (no baileys-cliente.js):
//   await protetor.enviar(jid, { texto, automatica, urgente }, {
//     digitando: (estado) => sock.sendPresenceUpdate(estado, jid),  // "composing" / "paused"
//     mandar: () => sock.sendMessage(...),                            // o envio de verdade
//   })
// Devolve o que "mandar" devolver.
// ============================================================
export function criarProtetor({ config = PADRAO, agora = Date.now, esperar = esperarDeVerdade, aleatorio = Math.random } = {}) {
  const envios = []; // horários dos envios do último minuto
  const filas = new Map(); // contato → promessa do último envio pedido para ele (mantém a ordem)

  // Espera até poder mandar mais uma sem passar do limite por minuto, e "reserva" a vaga.
  // Urgência não espera (mas conta, para as próximas respeitarem o limite).
  async function reservarVaga(urgente) {
    for (;;) {
      const t = agora();
      while (envios.length && t - envios[0] >= UM_MINUTO) envios.shift(); // tira o que já passou de 1 min
      if (urgente || envios.length < config.maxPorMinuto) {
        envios.push(t);
        return;
      }
      // Cheio: espera a mais antiga "vencer" e confere de novo (outra pode ter pego a vaga)
      await esperar(envios[0] + UM_MINUTO - t);
    }
  }

  async function executar({ texto, automatica, urgente, audio }, { digitando, mandar }) {
    await reservarVaga(urgente);
    const ms = tempoDigitando(texto, { automatica, urgente, aleatorio }, config);
    if (ms > 0) {
      // "digitando..." (ou "gravando áudio..."). Se o aviso falhar, manda assim mesmo.
      await Promise.resolve(digitando?.(audio ? "recording" : "composing")).catch(() => {});
      await esperar(ms);
      await Promise.resolve(digitando?.("paused")).catch(() => {});
    }
    return mandar();
  }

  // Coloca o envio na fila do contato: só começa quando o anterior PARA ELE terminou.
  // Contatos diferentes não esperam um pelo outro (só dividem o limite por minuto).
  function enviar(contato, detalhes, acoes) {
    const anterior = filas.get(contato) ?? Promise.resolve();
    const atual = anterior.catch(() => {}).then(() => executar(detalhes, acoes));
    filas.set(contato, atual);
    // Fila vazia de novo: libera a memória
    atual.catch(() => {}).finally(() => { if (filas.get(contato) === atual) filas.delete(contato); });
    return atual;
  }

  return { enviar, enviosNoUltimoMinuto: () => envios.filter((t) => agora() - t < UM_MINUTO).length };
}
