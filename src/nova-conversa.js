// ============================================================
// nova-conversa.js — as REGRAS para a equipe INICIAR uma conversa pelo painel (18/12).
//
// Antes, toda conversa começava com o contato escrevendo. Agora a atendente pode clicar em
// "Nova conversa", digitar o número (ou achar pelo nome) e mandar a primeira mensagem, por
// exemplo para falar com um médico ou com o responsável de um paciente.
//
// Cuidados, porque mandar mensagem para quem NÃO escreveu é o que mais bloqueia número:
//   1. LIMITE POR HORA: cada número da clínica inicia no máximo N conversas por hora
//      (NOVAS_CONVERSAS_POR_HORA no .env, padrão 10). Responder quem escreveu não conta.
//   2. API OFICIAL (Meta/Twilio): só deixa mandar texto livre até 24 h depois da última
//      mensagem do contato. Fora disso, a Meta exige um "modelo de mensagem" aprovado
//      (ainda não temos): avisamos antes, em vez de a mensagem falhar depois.
//   3. BAILEYS: só números da lista WHATSAPP_TESTE_NUMEROS (a proteção que já existia) e
//      só se o número TEM WhatsApp (mandar para número inexistente é sinal de robô).
//
// As funções que só "decidem" ficam aqui, sem banco, para os testes ficarem simples.
// Quem cria a conversa é o conversa.js (iniciarConversaPelaEquipe).
// ============================================================

export const LIMITE_POR_HORA_PADRAO = 10;
export const HORAS_DA_JANELA = 24; // a "janela de 24 h" da API oficial

// Número digitado → só dígitos com DDI. Devolve null se não parece um telefone.
//   "(85) 99999-0000"     → "5585999990000"  (sem DDI: é do Brasil, põe o 55)
//   "+55 85 99999-0000"   → "5585999990000"
//   "085 99999-0000"      → "5585999990000"  (o 0 da operadora/DDD sai)
export function normalizarTelefone(texto) {
  let numero = String(texto ?? "").replace(/\D/g, "");
  if (String(texto ?? "").trim().startsWith("+")) {
    return /^\d{10,15}$/.test(numero) ? numero : null; // com "+", o DDI já veio
  }
  numero = numero.replace(/^0+/, "");
  if (numero.length === 10 || numero.length === 11) numero = `55${numero}`; // DDD + número
  return /^\d{12,15}$/.test(numero) ? numero : null;
}

// Quantas conversas novas por hora (do .env; vazio ou inválido = padrão)
export function limitePorHora(env = process.env) {
  const n = Number(env.NOVAS_CONVERSAS_POR_HORA);
  return env.NOVAS_CONVERSAS_POR_HORA && Number.isInteger(n) && n > 0 ? n : LIMITE_POR_HORA_PADRAO;
}

// API oficial: ainda dá para mandar texto livre? (o contato escreveu nas últimas 24 h)
//   ultimaDoContato: Date da última mensagem DELE para este número (ou null: nunca escreveu)
export function dentroDaJanela(ultimaDoContato, agora = Date.now()) {
  if (!ultimaDoContato) return false;
  return agora - new Date(ultimaDoContato).getTime() < HORAS_DA_JANELA * 60 * 60 * 1000;
}

// O que dizer quando NÃO pode iniciar. Devolve null quando pode.
//   provedor: "meta" | "twilio" | "web";  envioLigado: o WhatsApp está configurado?
//   ultimaDoContato: Date ou null (API oficial)
//   numero: { conectado, permitido, temWhatsapp } (Baileys, de conferirNumeroWeb)
export function motivoParaNaoIniciar({ provedor, envioLigado, ultimaDoContato, numero }) {
  if (!envioLigado) return null; // WhatsApp desligado (desenvolvimento): nada sai, então pode
  if (provedor === "web") {
    if (!numero?.conectado) return "O WhatsApp deste setor não está conectado (menu WhatsApp).";
    if (!numero.permitido) {
      return "Este número não está na lista de números liberados (WHATSAPP_TESTE_NUMEROS no .env). Peça ao administrador para incluir.";
    }
    if (numero.temWhatsapp === false) return "Este número não tem WhatsApp. Confira o DDD e o nono dígito.";
    return null; // temWhatsapp null = não deu para conferir agora: deixa tentar
  }
  // Meta e Twilio: a regra das 24 h
  if (dentroDaJanela(ultimaDoContato)) return null;
  return (
    "Pela API oficial do WhatsApp, só dá para iniciar conversa com quem escreveu para este número nas últimas 24 horas. " +
    "Para os outros, a Meta exige um modelo de mensagem aprovado (ainda não configurado no sistema)."
  );
}
