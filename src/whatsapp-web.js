// ============================================================
// whatsapp-web.js — WhatsApp pelo "modo WhatsApp Web" (NÃO OFICIAL), só para TESTES.
//
// Importado apenas quando WHATSAPP_PROVEDOR=web (npm run dev:whatsapp-web, ou o ensaio no
// servidor com WHATSAPP_WEB_SERVIDOR=1).
// Usa a biblioteca Baileys (pasta experiments/whatsapp-web), que conversa direto com o
// WhatsApp, sem navegador. A "tradução" da Baileys fica em src/baileys-cliente.js.
//
// Partes deste arquivo:
//   criarAdaptadorWeb  → UMA conexão: recebe mensagens, manda texto/arquivo, reage, edita, apaga
//   criarGerenteWeb    → VÁRIAS conexões, uma por setor (conectar pelo QR, desconectar, religar)
//   funções no fim     → o que o resto do sistema chama (envio.js e rotas/whatsapp-conexoes.js)
//
// RISCO: o WhatsApp pode banir números que usam isso. Só chip separado e dados falsos.
// O config.js recusa ligar este modo em produção.
// ============================================================
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { criarClienteBaileys, MidiaBaileys } from "./baileys-cliente.js";
import { criarProtetor, lerConfigProtecao } from "./protecao-envio.js";

// Tipos de mensagem do WhatsApp Web que o sistema aceita (texto + mídias)
const TIPOS_MIDIA_WEB = new Set(["image", "video", "audio", "ptt", "document", "sticker"]);
const NOMES_MIDIA = { image: "foto", video: "vídeo", audio: "áudio", ptt: "áudio", document: "documento", sticker: "figurinha" };

// MessageMedia: a "classe" que monta um arquivo a enviar (MidiaBaileys; vem por parâmetro
// para os testes poderem usar uma de mentira)
// aoEvento: o que fazer quando o CONTATO reage, edita ou apaga uma mensagem, e quando
// uma mensagem nossa muda de situação (entregue, lida)
//   { reacao({ idExterno, emoji }), edicao({ idExterno, texto }), apagada({ idExterno }),
//     entrega({ idExterno, status }),
//   e, para a aba GRUPOS (src/grupos.js; a IA nunca participa):
//     grupos({ setorId, grupos: [{ jid, nome, participantes }], completa }),
//     grupoMensagem({ setorId, grupoJid, idExterno, daClinica, autorNome, autorTelefone, texto, anexo }) }
export function criarAdaptadorWeb({ client, permitidos, receber, setorId, MessageMedia, aoEvento = {}, diagnosticar = (texto) => console.log(`[WhatsApp teste] ${texto}`) }) {
  let pronto = false;
  const destinos = new Map();
  // (O gerente, mais abaixo, também ouve estes eventos para mostrar a situação no painel)
  client.on("ready", () => {
    pronto = true;
    console.log(`WhatsApp de teste conectado (setor ${setorId}).`);
    // Aba Grupos: ao conectar, busca a lista de grupos do número (nome e quantas pessoas)
    if (aoEvento.grupos && client.getGroups) {
      client.getGroups()
        .then((grupos) => aoEvento.grupos({ setorId, grupos, completa: true }))
        .catch((erro) => console.error("Falha ao buscar os grupos do WhatsApp:", erro.message));
    }
  });
  client.on("disconnected", (motivo) => {
    pronto = false;
    console.warn(`WhatsApp do setor ${setorId} desconectado (${motivo || "motivo não informado"}). Para ligar de novo: painel > menu lateral > WhatsApp > Conectar.`);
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
  // ---------- GRUPOS (aba Grupos) ----------
  // Grupo novo ou que mudou de nome
  client.on("groups_update", (grupos) => {
    if (grupos?.length) aoEvento.grupos?.({ setorId, grupos, completa: false })?.catch?.(falhou);
  });
  // Mensagem num grupo: só é GUARDADA para a equipe ler. Não passa pela IA, pela triagem nem
  // pela lista de números de teste (ninguém recebe resposta automática).
  client.on("group_message", (msg) => {
    processarGrupo(msg).catch((erro) => console.error("Falha ao guardar mensagem de grupo:", erro.message));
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
  // Marcas para o protetor do número (protecao-envio.js): resposta automática da IA
  // (mostra "digitando...") e urgência (sai na hora). Só vão quando são verdadeiras.
  const marcas = ({ automatica, urgente }) => ({ ...(automatica && { automatica: true }), ...(urgente && { urgente: true }) });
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

  // Mensagem de grupo → aoEvento.grupoMensagem (src/grupos.js guarda e avisa o painel)
  async function processarGrupo(msg) {
    if (!pronto || !aoEvento.grupoMensagem) return;
    const ehMidia = msg.hasMedia && TIPOS_MIDIA_WEB.has(msg.type);
    // Avisos do sistema, enquetes, localização...: ainda não aparecem na aba
    if (!ehMidia && (msg.type !== "chat" || !msg.body?.trim())) return;
    let anexo;
    if (ehMidia) {
      const midia = await msg.downloadMedia().catch(() => null);
      if (midia?.data) anexo = { buffer: Buffer.from(midia.data, "base64"), mime: midia.mimetype, nome: midia.filename };
    }
    await aoEvento.grupoMensagem({
      setorId,
      grupoJid: msg.from,
      idExterno: `web:${msg.id._serialized}`,
      daClinica: Boolean(msg.fromMe),
      ...(msg.autorNome && { autorNome: msg.autorNome }),
      ...(msg.autorTelefone && { autorTelefone: msg.autorTelefone }),
      texto: anexo ? msg.body ?? "" : msg.body || `[${NOMES_MIDIA[msg.type] ?? "arquivo"} que não pôde ser baixado]`,
      ...(anexo && { anexo }),
    });
  }

  return {
    processar,
    processarGrupo,
    // Escrever num grupo (só a equipe, pelo painel). O jid é o do grupo ("...@g.us").
    async enviarGrupo(grupoJid, texto) {
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      if (!String(grupoJid ?? "").endsWith("@g.us")) return { statusEntrega: "FALHOU", erroEntrega: "Grupo inválido." };
      try {
        const msg = await client.sendMessage(grupoJid, texto);
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    async enviar(telefone, texto, { respondeA, automatica, urgente } = {}) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        // Sem citação nem marcação, chama igual a antes (sem o 3º parâmetro)
        const opcoes = { ...citacao(respondeA), ...marcas({ automatica, urgente }) };
        const extras = Object.keys(opcoes).length ? [opcoes] : [];
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, texto, ...extras);
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    async enviarAnexo(telefone, { buffer, mime, nome, tipo, legenda, respondeA, automatica, urgente }) {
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
          ...marcas({ automatica, urgente }),
        });
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
    // Antes de a equipe INICIAR uma conversa (rota /api/atendimentos/nova):
    // o número está na lista de testes? e tem WhatsApp? (null = não deu para saber)
    permitido: (telefone) => permitidos.has(telefone),
    temWhatsapp: async (telefone) => (pronto && client.temWhatsapp ? client.temWhatsapp(telefone) : null),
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
//           (quem já escaneou antes pula o QR: o login fica salvo na pasta .whatsapp-sessoes)
//
// Tudo que fala com o mundo real vem por PARÂMETRO (criarCliente, gerarImagemQr,
// temSessaoSalva, apagarSessao). Assim os testes usam peças "de mentira" e não abrem
// nenhum navegador nem WhatsApp de verdade.
// ============================================================
export function criarGerenteWeb({
  criarCliente, // (setorId, { telefone }) => client (baileys-cliente.js; telefone = conectar pelo número)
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
      const mensagens = {
        LOGOUT: "O aparelho foi desconectado pelo celular. Clique em Conectar para escanear de novo.",
        TEMPO: "O QR Code (ou o código) venceu antes de ser usado. Clique em Conectar para gerar outro.",
        CONFLICT: "Este número foi aberto em outro lugar. Clique em Conectar para ligar de novo aqui.",
      };
      // Motivo com frase pronta (ex.: o WhatsApp recusou o pedido de código): mostra como veio
      encerrar(setorId, c, mensagens[motivo] ?? (String(motivo ?? "").includes(" ") ? motivo : "A conexão caiu. Clique em Conectar para ligar de novo."));
    });
    // Agenda do celular (baileys-cliente.js → contatosDaAgenda): guarda para a busca da "Nova conversa"
    client.on("contatos", (contatos) => {
      if (!ehAtual(setorId, c)) return;
      Promise.resolve(aoEvento.agenda?.(setorId, contatos)).catch((erro) => diagnosticar(`Não foi possível guardar a agenda: ${erro.message}`));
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
// Logins salvos (fora do git): uma pasta por setor, .whatsapp-sessoes/setor-N
const PASTA_SESSOES = join(process.cwd(), ".whatsapp-sessoes");
const pastaDoSetor = (setorId) => join(PASTA_SESSOES, `setor-${setorId}`);

let gerente;

// setorIds: os setores cadastrados (para religar os que já tinham conectado)
export async function iniciarWhatsappWeb(receber, setorIds = []) {
  // A Baileys e o desenhista de QR ficam na pasta experiments/whatsapp-web (dependências só do teste)
  const requireTeste = createRequire(new URL("../experiments/whatsapp-web/package.json", import.meta.url));
  const baileys = requireTeste("@whiskeysockets/baileys");
  const QRCode = requireTeste("qrcode"); // desenha o QR como imagem para o painel

  // Proteção contra bloqueio (limite por minuto + "digitando..."): valores do .env ou padrão
  const configProtecao = lerConfigProtecao();
  const permitidos = new Set((process.env.WHATSAPP_TESTE_NUMEROS || "").split(",").map((n) => n.trim()).filter(Boolean));
  // O que o contato faz numa mensagem que já existe (reagir, editar, apagar)
  const { reacaoDoContato, edicaoDoContato, apagadaPeloContato, atualizarStatusEntrega } = await import("./conversa.js");
  const { guardarAgenda } = await import("./agenda.js"); // a agenda do celular vai para o banco
  // Aba Grupos: guardar grupos e mensagens (nada disso passa pela IA)
  const { sincronizarGrupos, receberMensagemDoGrupo, atualizarStatusGrupo } = await import("./grupos.js");
  gerente = criarGerenteWeb({
    // Um "client" por setor, cada um com a sua pasta de login
    // Cada número ganha o seu "porteiro" (o limite por minuto é POR número conectado)
    criarCliente: (setorId, { telefone } = {}) =>
      criarClienteBaileys({ baileys, pastaSessao: pastaDoSetor(setorId), telefone, protetor: criarProtetor({ config: configProtecao }) }),
    gerarImagemQr: (codigo) => QRCode.toDataURL(codigo, { margin: 1, width: 264 }),
    permitidos,
    receber,
    MessageMedia: MidiaBaileys,
    aoEvento: {
      reacao: reacaoDoContato,
      edicao: edicaoDoContato,
      apagada: apagadaPeloContato,
      agenda: guardarAgenda, // contatos salvos no celular (src/agenda.js)
      // (o tique pode ser de uma mensagem de conversa OU de grupo: tenta as duas)
      entrega: ({ idExterno, status }) => Promise.all([atualizarStatusEntrega(idExterno, status), atualizarStatusGrupo(idExterno, status)]),
      grupos: sincronizarGrupos,
      grupoMensagem: receberMensagemDoGrupo,
    },
    // Já conectou antes = existe o arquivo de credenciais da Baileys
    temSessaoSalva: (setorId) => existsSync(join(pastaDoSetor(setorId), "creds.json")),
    apagarSessao: (setorId) => rm(pastaDoSetor(setorId), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {}),
  });
  gerente.religarSalvos(setorIds);
  console.log("Para conectar números: painel > menu lateral > WhatsApp (QR Code ou código pelo número).");
}

// ---------- Para as rotas do painel (admin) ----------
export const webIniciado = () => Boolean(gerente);
// ---------- Para a rota da página Configurações > WhatsApp (src/rotas/whatsapp-conexoes.js) ----------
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
// Aba Grupos: escrever num grupo pelo número do setor
export async function enviarTextoGrupoWeb(setorId, grupoJid, texto) {
  return adaptadorDo(setorId)?.enviarGrupo(grupoJid, texto) ?? naoConectado;
}
export async function enviarAnexoWeb(setorId, telefone, anexo) {
  return adaptadorDo(setorId)?.enviarAnexo(telefone, anexo) ?? naoConectado;
}
// Para a "Nova conversa" (iniciar pelo painel): só manda para números da lista de testes,
// e confere se o número tem WhatsApp. Sem conexão no setor: { conectado: false }.
export async function conferirNumeroWeb(setorId, telefone) {
  const adaptador = adaptadorDo(setorId);
  if (!adaptador || situacaoSetorWeb(setorId).estado !== "CONECTADO") return { conectado: false, permitido: false, temWhatsapp: null };
  if (!adaptador.permitido(telefone)) return { conectado: true, permitido: false, temWhatsapp: null };
  return { conectado: true, permitido: true, temWhatsapp: await adaptador.temWhatsapp(telefone) };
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
