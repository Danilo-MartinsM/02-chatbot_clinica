// ============================================================
// config.js — confere as configurações (.env) ANTES de ligar o servidor.
//
// Melhor o servidor se recusar a ligar com uma mensagem clara do que
// funcionar "meio quebrado" ou inseguro sem ninguém perceber.
//   - ERRO  → o servidor não liga (process.exit)
//   - AVISO → liga, mas mostra no terminal o que está faltando
// Em produção (NODE_ENV=production) as regras são mais rígidas.
// ============================================================

// O simulador (public/simulador.html) é só para testes: em produção fica desligado,
// a não ser que SIMULADOR="1". Usado pelo app.js (liga a rota) e pelo /api/eu (o menu mostra o item).
export function simuladorEstaLigado(env = process.env) {
  return env.SIMULADOR === "1" || (env.NODE_ENV !== "production" && env.SIMULADOR !== "0");
}

export function conferirConfiguracao(env = process.env) {
  const erros = [];
  const avisos = [];
  const producao = env.NODE_ENV === "production";
  const provedor = (env.WHATSAPP_PROVEDOR || "meta").toLowerCase();

  if (!env.DATABASE_URL) erros.push("Falta DATABASE_URL (endereço do banco).");

  if (!env.JWT_SEGREDO) {
    erros.push("Falta JWT_SEGREDO (segredo do cookie de login).");
  } else if (producao && (env.JWT_SEGREDO.length < 32 || env.JWT_SEGREDO.includes("troque"))) {
    erros.push("JWT_SEGREDO fraco: use um texto aleatório com pelo menos 32 caracteres.");
  }

  if (!["meta", "twilio", "web"].includes(provedor)) {
    erros.push(`WHATSAPP_PROVEDOR inválido ("${provedor}"): use "meta", "twilio" ou "web".`);
  }

  if (provedor === "web") {
    // No servidor, só com a "chave de ensaio" ligada de propósito (WHATSAPP_WEB_SERVIDOR=1).
    // Sem ela, continua proibido: é uma integração NÃO oficial (risco de banir o número).
    if (producao && env.WHATSAPP_WEB_SERVIDOR !== "1") {
      erros.push("WhatsApp Web experimental: no servidor, só com WHATSAPP_WEB_SERVIDOR=\"1\" (ensaio com chip de teste).");
    } else if (producao) {
      avisos.push("WhatsApp Web (QR Code) ligado no servidor: só para ENSAIO, com chip de teste e dados inventados.");
    }
    const numeros = (env.WHATSAPP_TESTE_NUMEROS || "").split(",").map((n) => n.trim());
    if (!numeros.length || numeros.some((n) => !/^\d{10,15}$/.test(n))) erros.push("Preencha WHATSAPP_TESTE_NUMEROS com números de teste (DDI e DDD, separados por vírgula).");
    // Opcional desde que os números são conectados pelo painel: só diz de qual setor é o
    // login salvo antigo (de quando existia um WhatsApp só)
    if (env.WHATSAPP_TESTE_SETOR_ID && !/^[1-9]\d*$/.test(env.WHATSAPP_TESTE_SETOR_ID)) erros.push("WHATSAPP_TESTE_SETOR_ID deve ser o ID de um setor (ou ficar vazio).");
  }

  // WhatsApp pela Meta ligado SEM a chave secreta = qualquer um poderia mandar
  // avisos falsos para o webhook. Em produção isso é proibido.
  if (provedor === "meta" && env.WHATSAPP_TOKEN && !env.WHATSAPP_APP_SECRET) {
    (producao ? erros : avisos).push(
      "WHATSAPP_APP_SECRET vazio: o webhook da Meta aceitaria avisos sem assinatura."
    );
  }
  if (provedor === "meta" && env.WHATSAPP_TOKEN && !env.WHATSAPP_VERIFY_TOKEN) {
    avisos.push("WHATSAPP_VERIFY_TOKEN vazio: não vai dar para cadastrar o webhook na Meta.");
  }
  if (provedor === "twilio" && env.TWILIO_ACCOUNT_SID && !env.TWILIO_URL_PUBLICA) {
    avisos.push("TWILIO_URL_PUBLICA vazio: sem os avisos de entregue/lida.");
  }

  if (!env.GEMINI_API_KEY) {
    (producao ? erros : avisos).push("GEMINI_API_KEY vazia: a IA fica em modo falso.");
  }

  if (producao && env.SIMULADOR === "1") {
    avisos.push("SIMULADOR=1 em produção: o simulador fica ligado (só para testes).");
  }

  return { erros, avisos };
}

// Chamado pelo server.js: mostra tudo e, se tiver erro, não deixa ligar
export function exigirConfiguracaoValida() {
  const { erros, avisos } = conferirConfiguracao();
  for (const aviso of avisos) console.warn(`⚠ Configuração: ${aviso}`);
  if (erros.length) {
    for (const erro of erros) console.error(`✖ Configuração: ${erro}`);
    console.error("O servidor não foi ligado. Corrija o arquivo .env (veja o .env.example).");
    process.exit(1);
  }
}
