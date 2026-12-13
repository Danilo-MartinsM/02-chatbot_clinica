// ============================================================
// whatsapp-web.js — WhatsApp Web (NÃO OFICIAL), só para TESTES no seu computador.
//
// Importado apenas quando WHATSAPP_PROVEDOR=web (npm run dev:whatsapp-web).
// Usa a biblioteca whatsapp-web.js (pasta experiments/whatsapp-web), que abre o
// WhatsApp Web num navegador escondido e "lê a tela" por nós.
//
// Partes deste arquivo:
//   localizarNavegador → acha o Chrome/Edge do computador
//   criarAdaptadorWeb  → UMA conexão: recebe mensagens, manda texto/arquivo, reage, edita, apaga
//   criarGerenteWeb    → VÁRIAS conexões, uma por setor (conectar pelo QR, desconectar, religar)
//   funções no fim     → o que o resto do sistema chama (envio.js e rotas/whatsapp-conexoes.js)
//
// RISCO: o WhatsApp pode banir números que usam isso. Só chip separado e dados falsos.
// O config.js recusa ligar este modo em produção.
// ============================================================
import { createRequire } from "node:module";
import { existsSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";

// Acha o Chrome/Edge do computador para o WhatsApp Web abrir "por baixo dos panos".
// Ordem: WHATSAPP_TESTE_BROWSER_PATH do .env → navegador padrão do Puppeteer → caminhos comuns do Windows/Linux/Mac.
export function localizarNavegador({ env = process.env, plataforma = process.platform, existe = existsSync, padrao } = {}) {
  const configurado = env.WHATSAPP_TESTE_BROWSER_PATH;
  if (configurado) {
    if (!existe(configurado)) throw new Error("WHATSAPP_TESTE_BROWSER_PATH não aponta para um navegador existente.");
    return configurado;
  }
  if (padrao && existe(padrao)) return padrao;
  if (plataforma === "win32") {
    const candidatos = [
      join(env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe")] : []),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      join(env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    const encontrado = candidatos.find(existe);
    if (encontrado) return encontrado;
  }
  throw new Error("Navegador não encontrado. Execute: npm run browser:whatsapp-web. Ou configure WHATSAPP_TESTE_BROWSER_PATH no arquivo local.");
}
// Opções extras do navegador escondido quando ele roda DENTRO do Docker, no servidor
// (WHATSAPP_WEB_SERVIDOR=1). No seu computador não precisa de nada disso.
//   --no-sandbox            o "cercadinho" do Chrome não funciona dentro do container (o próprio
//                           container já isola; e o Chrome roda sem ser administrador)
//   --disable-dev-shm-usage o Docker dá só 64 MB de memória compartilhada; sem isso o Chrome trava
//   --disable-gpu           servidor não tem placa de vídeo (e economiza memória)
export function argumentosNavegador(env = process.env) {
  return env.WHATSAPP_WEB_SERVIDOR === "1" ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] : [];
}

// Tempos-limite mais folgados no servidor: numa máquina fraca (ex.: VM grátis com 1 GB),
// o WhatsApp Web leva MINUTOS para carregar e a biblioteca desistia em 30 s ("auth timeout").
//   authTimeoutMs   quanto esperar o site do WhatsApp carregar (padrão da biblioteca: 30 s)
//   protocolTimeout quanto esperar cada "pedido" ao navegador (padrão do Puppeteer: 3 min)
// No computador fica o padrão (lá carrega em segundos).
export function temposServidor(env = process.env) {
  return env.WHATSAPP_WEB_SERVIDOR === "1" ? { authTimeoutMs: 5 * 60_000, protocolTimeout: 10 * 60_000 } : {};
}

// Tipos de mensagem do WhatsApp Web que o sistema aceita (texto + mídias)
const TIPOS_MIDIA_WEB = new Set(["image", "video", "audio", "ptt", "document", "sticker"]);

// MessageMedia: a "classe" da biblioteca para montar um arquivo a enviar (vem por parâmetro
// para os testes poderem usar uma de mentira)
// aoEvento: o que fazer quando o CONTATO reage, edita ou apaga uma mensagem, e quando
// uma mensagem nossa muda de situação (entregue, lida)
//   { reacao({ idExterno, emoji }), edicao({ idExterno, texto }), apagada({ idExterno }),
//     entrega({ idExterno, status }) }
export function criarAdaptadorWeb({ client, permitidos, receber, setorId, MessageMedia, aoEvento = {}, diagnosticar = (texto) => console.log(`[WhatsApp teste] ${texto}`) }) {
  let pronto = false;
  const destinos = new Map();
  // (O gerente, mais abaixo, também ouve estes eventos para mostrar a situação no painel)
  client.on("ready", () => { pronto = true; console.log(`WhatsApp de teste conectado (setor ${setorId}).`); });
  client.on("disconnected", (motivo) => {
    pronto = false;
    console.warn(`WhatsApp do setor ${setorId} desconectado (${motivo || "motivo não informado"}). Para ligar de novo: painel > Conta > WhatsApp > Conectar.`);
  });
  client.on("auth_failure", () => { pronto = false; console.error(`Falha de autenticação do WhatsApp do setor ${setorId}.`); });
  client.on("message", (msg) => {
    processar(msg).catch((erro) => console.error("Falha ao processar mensagem de teste:", erro.message));
  });
  // O contato reagiu (👍), editou ou apagou para todos. As nossas próprias ações (fromMe) a
  // gente já registrou ao fazer, então ignora o "eco".
  const falhou = (erro) => console.error("Falha ao processar evento do WhatsApp de teste:", erro.message);
  client.on("message_reaction", (reacao) => {
    if (reacao.id?.fromMe) return;
    aoEvento.reacao?.({ idExterno: `web:${reacao.msgId._serialized}`, emoji: reacao.reaction ?? "" })?.catch?.(falhou);
  });
  client.on("message_edit", (msg, textoNovo) => {
    if (msg.fromMe) return;
    aoEvento.edicao?.({ idExterno: `web:${msg.id._serialized}`, texto: String(textoNovo ?? "") })?.catch?.(falhou);
  });
  // "Tiques" das mensagens que NÓS enviamos: 1 = saiu (✓), 2 = chegou no celular (✓✓),
  // 3 = lida, 4 = áudio ouvido (✓✓ azul), -1 = erro. Traduzimos para o "idioma" da Meta,
  // que é o que o conversa.js entende (sent / delivered / read / failed).
  const ACK = { 1: "sent", 2: "delivered", 3: "read", 4: "read", [-1]: "failed" };
  client.on("message_ack", (msg, ack) => {
    if (!msg.fromMe || !ACK[ack]) return;
    aoEvento.entrega?.({ idExterno: `web:${msg.id._serialized}`, status: ACK[ack] })?.catch?.(falhou);
  });
  client.on("message_revoke_everyone", (depois) => {
    if (depois.fromMe) return;
    aoEvento.apagada?.({ idExterno: `web:${depois.id._serialized}` })?.catch?.(falhou);
  });

  // Acha a mensagem no WhatsApp pelo nosso idExterno ("web:..."), para reagir/editar/apagar
  async function acharNoWhatsapp(idExterno) {
    if (!pronto) throw new Error("WhatsApp de teste desconectado.");
    if (!String(idExterno ?? "").startsWith("web:")) throw new Error("Esta mensagem não passou pelo WhatsApp de teste.");
    const msg = await client.getMessageById(idExterno.slice(4));
    if (!msg) throw new Error("Mensagem não encontrada no WhatsApp.");
    return msg;
  }
  // Transforma uma ação em { ok } / { ok: false, erro }
  async function tentar(acao) {
    try {
      return (await acao()) === false ? { ok: false, erro: "O WhatsApp recusou (o prazo pode ter passado)." } : { ok: true };
    } catch (erro) {
      return { ok: false, erro: erro.message };
    }
  }
  // ID para citar ("responder"): o do WhatsApp, sem o "web:"
  const citacao = (respondeA) => (String(respondeA ?? "").startsWith("web:") ? { quotedMessageId: respondeA.slice(4) } : {});

  // Cada mensagem que chega no WhatsApp conectado passa por aqui: filtra (grupo, status, número
  // não autorizado, mensagem nossa), baixa a mídia e entrega ao fluxo da conversa (conversa.js).
  async function processar(msg) {
    if (!pronto) { diagnosticar("Mensagem ignorada: conexão ainda não está pronta."); return; }
    if (msg.fromMe) { diagnosticar("Mensagem ignorada: enviada pelo próprio número conectado. Use outro celular autorizado."); return; }
    if (!/@(c\.us|lid)$/.test(msg.from)) { diagnosticar("Mensagem ignorada: grupo, status ou canal."); return; }
    const ehMidia = msg.hasMedia && TIPOS_MIDIA_WEB.has(msg.type);
    if (!ehMidia && (msg.type !== "chat" || !msg.body?.trim())) {
      diagnosticar(`Mensagem ignorada: tipo "${msg.type}" ainda não é mostrado no painel.`);
      return;
    }
    let telefone = msg.from.endsWith("@c.us") ? msg.from.split("@")[0] : null;
    if (!telefone) {
      const pares = await client.getContactLidAndPhone([msg.from]);
      telefone = pares?.[0]?.pn?.split("@")[0];
    }
    if (!telefone) { diagnosticar("Mensagem ignorada: não foi possível resolver o número do remetente."); return; }
    const numeroMascarado = `***${telefone.slice(-4)} (${telefone.length} dígitos)`;
    if (!permitidos.has(telefone)) {
      diagnosticar(`Mensagem ignorada: remetente ${numeroMascarado} fora de WHATSAPP_TESTE_NUMEROS. Confira DDI, DDD e nono dígito no arquivo local e reinicie.`);
      return;
    }
    diagnosticar(`Texto recebido de ${numeroMascarado}; encaminhando ao setor ${setorId}.`);
    destinos.set(telefone, msg.from);
    let anexo;
    if (ehMidia) {
      // downloadMedia: { mimetype, data (o arquivo em base64), filename }
      const midia = await msg.downloadMedia();
      if (midia?.data) anexo = { buffer: Buffer.from(midia.data, "base64"), mime: midia.mimetype, nome: midia.filename };
      else diagnosticar("Não foi possível baixar a mídia (o celular pode ter apagado).");
    }
    // Respondeu "citando" uma mensagem? Guardamos qual
    let respondeA;
    if (msg.hasQuotedMsg) {
      const citada = await msg.getQuotedMessage().catch(() => null);
      if (citada?.id?._serialized) respondeA = `web:${citada.id._serialized}`;
    }
    // Perfil do WhatsApp: o nome (pushname) e uma função para buscar a foto, que o
    // conversa.js só chama se a foto que temos tiver mais de 1 dia
    const contato = await msg.getContact?.().catch(() => null);
    const buscarFoto = contato
      ? async () => {
          const url = await contato.getProfilePicUrl().catch(() => null); // null = sem foto ou privada
          if (!url) return null;
          const resposta = await fetch(url);
          if (!resposta.ok) return null;
          return { buffer: Buffer.from(await resposta.arrayBuffer()), mime: resposta.headers.get("content-type") || "image/jpeg" };
        }
      : undefined;
    // Numa mídia, o "body" é a legenda
    await receber({
      ...(contato?.pushname && { nomePerfil: contato.pushname }),
      ...(buscarFoto && { buscarFoto }),
      telefone,
      texto: anexo ? msg.body ?? "" : msg.body || "[mídia que não pôde ser baixada]",
      ...(anexo && { anexo }), // só manda o campo quando tem anexo
      ...(respondeA && { respondeA }),
      setorId,
      idExterno: `web:${msg.id._serialized}`,
    });
    diagnosticar("Processamento concluído; atendimento disponível no painel.");
  }

  return {
    processar,
    async enviar(telefone, texto, { respondeA } = {}) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        // Sem citação, chama igual a antes (sem o 3º parâmetro)
        const extras = respondeA ? [citacao(respondeA)] : [];
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, texto, ...extras);
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    async enviarAnexo(telefone, { buffer, mime, nome, tipo, legenda, respondeA }) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        const midia = new MessageMedia(mime, buffer.toString("base64"), nome);
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, midia, {
          caption: legenda || undefined,
          sendAudioAsVoice: tipo === "AUDIO" && mime === "audio/ogg", // áudio gravado = mensagem de voz
          sendMediaAsDocument: tipo === "DOCUMENTO",
          sendMediaAsSticker: tipo === "FIGURINHA",
          ...citacao(respondeA),
        });
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    // Reagir ("" tira a reação), editar e apagar para todos
    reagir: (idExterno, emoji) => tentar(async () => (await acharNoWhatsapp(idExterno)).react(emoji)),
    editar: (idExterno, texto) =>
      tentar(async () => {
        const editada = await (await acharNoWhatsapp(idExterno)).edit(texto);
        return editada ? true : false; // null = o WhatsApp não deixou (ex.: passou de 15 min)
      }),
    apagar: (idExterno) => tentar(async () => (await acharNoWhatsapp(idExterno)).delete(true)), // true = para todos
  };
}

// ============================================================
// GERENTE: vários WhatsApps ao mesmo tempo, UM POR SETOR
//
// Cada setor pode ter o seu número conectado. O gerente guarda, para cada setor,
// uma "conexão": { estado, qr, numero, erro, client, adaptador }.
//
//   estado: "DESCONECTADO" → "INICIANDO" → "AGUARDANDO_QR" → "CONECTADO"
//           (ou, conectando pelo NÚMERO: "INICIANDO" → "AGUARDANDO_CODIGO" → "CONECTADO",
//            com um código de 8 letras que a pessoa digita no celular em vez de ler o QR)
//           (quem já escaneou antes pula o QR: o login fica salvo na pasta .wwebjs_auth)
//
// Tudo que fala com o mundo real vem por PARÂMETRO (criarCliente, gerarImagemQr,
// temSessaoSalva, apagarSessao). Assim os testes usam peças "de mentira" e não abrem
// nenhum navegador nem WhatsApp de verdade.
// ============================================================
export function criarGerenteWeb({
  criarCliente, // (setorId, { telefone }) => client do whatsapp-web.js (telefone = conectar pelo número)
  gerarImagemQr, // (codigo) => Promise<"data:image/png;base64,..."> (a imagem que o painel mostra)
  permitidos, // Set com os números de teste autorizados (WHATSAPP_TESTE_NUMEROS)
  receber, // função do conversa.js que recebe as mensagens
  aoEvento = {}, // reações, edições, apagadas e tiques (ver criarAdaptadorWeb)
  MessageMedia,
  temSessaoSalva = () => false, // (setorId) => true se já escaneou antes
  apagarSessao = async () => {}, // (setorId) => apaga o login salvo
  diagnosticar,
}) {
  const conexoes = new Map(); // setorId → conexão

  // O que o painel pode ver de uma conexão (nunca o "client" inteiro)
  function situacao(setorId) {
    const c = conexoes.get(setorId);
    if (!c) return { estado: "DESCONECTADO", qr: null, codigo: null, numero: null, erro: null };
    return { estado: c.estado, qr: c.qr, codigo: c.codigo, numero: c.numero, erro: c.erro };
  }

  // A conexão "c" ainda é a atual do setor? (depois de desconectar e conectar de novo,
  // eventos atrasados da conexão VELHA não podem bagunçar a nova)
  const ehAtual = (setorId, c) => conexoes.get(setorId) === c;

  // Fecha o navegador escondido e marca como desconectado (com o motivo, se houver)
  async function encerrar(setorId, c, erro = null) {
    if (!ehAtual(setorId, c)) return;
    Object.assign(c, { estado: "DESCONECTADO", qr: null, codigo: null, numero: null, erro });
    await c.client.destroy().catch(() => {});
  }

  // Abre o WhatsApp de um setor: cria o "cliente" (navegador escondido) e acompanha os estados
  // QR Code → conectado → desconectado. A situação fica em conexoes (o painel consulta).
  // telefone (opcional): o número do chip, só dígitos com DDI e DDD. Com ele, em vez do QR
  // o WhatsApp gera um CÓDIGO de 8 letras para digitar no celular ("Conectar com número").
  function conectar(setorId, { telefone } = {}) {
    const atual = conexoes.get(setorId);
    // Já está ligando ou ligado: não abre outro navegador para o mesmo setor
    if (atual && atual.estado !== "DESCONECTADO") return situacao(setorId);

    const client = criarCliente(setorId, { telefone });
    const c = { estado: "INICIANDO", qr: null, codigo: null, numero: null, erro: null, client };
    conexoes.set(setorId, c);
    c.adaptador = criarAdaptadorWeb({ client, permitidos, receber, setorId, MessageMedia, aoEvento, diagnosticar });

    // O WhatsApp manda um QR novo a cada ~20 s até alguém escanear. Viramos imagem
    // (data URL = a imagem inteira dentro de um texto) para o painel mostrar.
    client.on("qr", async (codigo) => {
      const imagem = await gerarImagemQr(codigo).catch(() => null);
      if (!ehAtual(setorId, c) || c.estado === "CONECTADO") return;
      Object.assign(c, { estado: "AGUARDANDO_QR", qr: imagem, erro: imagem ? null : "Não foi possível desenhar o QR Code." });
    });
    // Conectando pelo número: o WhatsApp manda o código (ex.: "ABCD1234") e troca a cada ~3 min.
    // Mostramos com um tracinho no meio ("ABCD-1234"), igual ao celular, para facilitar a digitação.
    client.on("code", (codigo) => {
      if (!ehAtual(setorId, c) || c.estado === "CONECTADO") return;
      const texto = String(codigo ?? "");
      Object.assign(c, { estado: "AGUARDANDO_CODIGO", codigo: texto.length === 8 ? `${texto.slice(0, 4)}-${texto.slice(4)}` : texto, erro: null });
    });
    client.on("ready", () => {
      if (!ehAtual(setorId, c)) return;
      const numero = client.info?.wid?.user ?? null; // o número que escaneou, ex.: "5585999990000"
      // O MESMO celular em dois setores faria cada mensagem cair duas vezes: recusamos
      const repetido = [...conexoes].find(([id, outra]) => id !== setorId && outra.estado === "CONECTADO" && outra.numero === numero);
      if (numero && repetido) {
        client.logout().catch(() => {}); // tira este aparelho extra do celular
        encerrar(setorId, c, "Este número já está conectado em outro setor. Use outro chip.");
        return;
      }
      Object.assign(c, { estado: "CONECTADO", qr: null, codigo: null, numero, erro: null });
    });
    // "LOGOUT" = alguém removeu o aparelho pelo celular (WhatsApp > Aparelhos conectados)
    client.on("disconnected", (motivo) => {
      encerrar(setorId, c, motivo === "LOGOUT"
        ? "O aparelho foi desconectado pelo celular. Clique em Conectar para escanear de novo."
        : "A conexão caiu. Clique em Conectar para ligar de novo.");
    });
    client.on("auth_failure", () => encerrar(setorId, c, "O login salvo não vale mais. Clique em Conectar para escanear de novo."));

    // initialize abre o navegador escondido. Não esperamos (demora): o painel acompanha o estado.
    client.initialize().catch((erro) => encerrar(setorId, c, `Não foi possível iniciar: ${erro.message}`));
    return situacao(setorId);
  }

  // Desconectar = tirar o aparelho do celular (logout) e apagar o login salvo.
  // Da próxima vez, precisa escanear o QR Code de novo.
  async function desconectar(setorId) {
    const c = conexoes.get(setorId);
    if (c && c.estado !== "DESCONECTADO") {
      conexoes.delete(setorId); // daqui em diante, eventos desta conexão são ignorados
      if (c.estado === "CONECTADO") await c.client.logout().catch(() => {});
      await c.client.destroy().catch(() => {});
    } else {
      conexoes.delete(setorId);
    }
    await apagarSessao(setorId);
    return situacao(setorId);
  }

  // Ao ligar o servidor: reconecta sozinho os setores que já tinham escaneado
  function religarSalvos(setorIds) {
    for (const id of setorIds) if (temSessaoSalva(id)) conectar(id);
  }

  // Desligar o servidor: fecha os navegadores, mas MANTÉM os logins salvos
  async function pararTodos() {
    const todas = [...conexoes.values()];
    conexoes.clear();
    await Promise.all(todas.map((c) => c.client.destroy().catch(() => {})));
  }

  // O "adaptador" do setor, para enviar/reagir/editar/apagar pelo número certo
  const adaptadorDo = (setorId) => conexoes.get(setorId)?.adaptador;

  return { conectar, desconectar, situacao, religarSalvos, pararTodos, adaptadorDo };
}

// ============================================================
// Ligação com o resto do sistema (o que o server.js, o envio.js e as rotas chamam)
// ============================================================
const PASTA_SESSOES = join(process.cwd(), ".wwebjs_auth"); // logins salvos (fora do git)
// Pasta onde fica o login salvo do WhatsApp de cada setor (.wwebjs_auth/session-setor-N)
const pastaDoSetor = (setorId) => join(PASTA_SESSOES, `session-setor-${setorId}`);

let gerente;

// setorIds: os setores cadastrados (para religar os que já tinham escaneado)
export async function iniciarWhatsappWeb(receber, setorIds = []) {
  const requireTeste = createRequire(new URL("../experiments/whatsapp-web/package.json", import.meta.url));
  const whatsapp = requireTeste("whatsapp-web.js");
  const QRCode = requireTeste("qrcode"); // desenha o QR como imagem para o painel
  const puppeteer = requireTeste("puppeteer");
  let padrao;
  try { padrao = puppeteer.executablePath(); } catch { /* tenta navegador instalado */ }
  const executablePath = localizarNavegador({ padrao });
  console.log(`Navegador do WhatsApp de teste: ${executablePath}`);

  // Antes havia UM login só ("teste-clinica"). Se ele existir, passa a ser o do setor
  // de WHATSAPP_TESTE_SETOR_ID: o chip que já estava conectado continua, sem escanear de novo.
  const antigo = join(PASTA_SESSOES, "session-teste-clinica");
  const setorAntigo = Number(process.env.WHATSAPP_TESTE_SETOR_ID);
  if (setorAntigo && existsSync(antigo) && !existsSync(pastaDoSetor(setorAntigo))) {
    renameSync(antigo, pastaDoSetor(setorAntigo));
    console.log(`Login salvo do WhatsApp de teste passou a ser do setor ${setorAntigo}.`);
  }

  const permitidos = new Set((process.env.WHATSAPP_TESTE_NUMEROS || "").split(",").map((n) => n.trim()).filter(Boolean));
  // O que o contato faz numa mensagem que já existe (reagir, editar, apagar)
  const { reacaoDoContato, edicaoDoContato, apagadaPeloContato, atualizarStatusEntrega } = await import("./conversa.js");
  gerente = criarGerenteWeb({
    criarCliente: (setorId, { telefone } = {}) =>
      new whatsapp.Client({
        // Com telefone: "Conectar com número" (código de 8 letras) em vez do QR Code
        ...(telefone ? { pairWithPhoneNumber: { phoneNumber: telefone, showNotification: true } } : {}),
        // clientId diferente = pasta de login diferente = um WhatsApp por setor
        authStrategy: new whatsapp.LocalAuth({ clientId: `setor-${setorId}`, dataPath: PASTA_SESSOES }),
        puppeteer: { headless: true, executablePath, args: argumentosNavegador(), protocolTimeout: temposServidor().protocolTimeout },
        authTimeoutMs: temposServidor().authTimeoutMs,
      }),
    gerarImagemQr: (codigo) => QRCode.toDataURL(codigo, { margin: 1, width: 264 }),
    permitidos,
    receber,
    MessageMedia: whatsapp.MessageMedia,
    aoEvento: {
      reacao: reacaoDoContato,
      edicao: edicaoDoContato,
      apagada: apagadaPeloContato,
      entrega: ({ idExterno, status }) => atualizarStatusEntrega(idExterno, status),
    },
    temSessaoSalva: (setorId) => existsSync(pastaDoSetor(setorId)),
    // maxRetries: no Windows o Chrome às vezes demora a soltar os arquivos
    apagarSessao: (setorId) => rm(pastaDoSetor(setorId), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {}),
  });
  gerente.religarSalvos(setorIds);
  console.log("Para conectar números: painel > Conta > WhatsApp (o QR Code aparece na tela).");
}

// ---------- Para as rotas do painel (admin) ----------
export const webIniciado = () => Boolean(gerente);
// ---------- Para a rota da página Conta > WhatsApp (src/rotas/whatsapp-conexoes.js) ----------
// situação / conectar / desconectar o número de um setor
export function situacaoSetorWeb(setorId) {
  return gerente ? gerente.situacao(setorId) : { estado: "DESCONECTADO", qr: null, codigo: null, numero: null, erro: null };
}
export function conectarSetorWeb(setorId, opcoes) {
  if (!gerente) throw new Error("WhatsApp de teste ainda não iniciou.");
  return gerente.conectar(setorId, opcoes);
}
export function desconectarSetorWeb(setorId) {
  if (!gerente) throw new Error("WhatsApp de teste ainda não iniciou.");
  return gerente.desconectar(setorId);
}

// ---------- Para o envio.js: sempre pelo número do setor (setorId) ----------
const naoConectado = { statusEntrega: "FALHOU", erroEntrega: "O WhatsApp deste setor não está conectado." };
const naoConectadoAcao = { ok: false, erro: "O WhatsApp deste setor não está conectado." };
// O adaptador (a conexão já pronta) do WhatsApp daquele setor, ou undefined se não está conectado.
// As funções abaixo usam "?? naoConectado": sem conexão, devolvem a falha em vez de quebrar.
const adaptadorDo = (setorId) => gerente?.adaptadorDo(setorId);

export async function enviarTextoWeb(setorId, telefone, texto, opcoes) {
  return adaptadorDo(setorId)?.enviar(telefone, texto, opcoes) ?? naoConectado;
}
export async function enviarAnexoWeb(setorId, telefone, anexo) {
  return adaptadorDo(setorId)?.enviarAnexo(telefone, anexo) ?? naoConectado;
}
export async function reagirWeb(setorId, idExterno, emoji) {
  return adaptadorDo(setorId)?.reagir(idExterno, emoji) ?? naoConectadoAcao;
}
export async function editarWeb(setorId, idExterno, texto) {
  return adaptadorDo(setorId)?.editar(idExterno, texto) ?? naoConectadoAcao;
}
export async function apagarWeb(setorId, idExterno) {
  return adaptadorDo(setorId)?.apagar(idExterno) ?? naoConectadoAcao;
}

// Desliga todos os WhatsApps com calma (chamado quando o servidor desliga)
export async function pararWhatsappWeb() {
  if (gerente) await gerente.pararTodos();
}
