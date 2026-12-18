// ============================================================
// grupos.js — a ABA GRUPOS: os grupos do WhatsApp em que o número do setor participa.
//
// Regra principal (pedido do Danilo, 18/12): NOS GRUPOS A IA NÃO FAZ NADA.
// Nada daqui passa pelo conversa.js: sem IA, sem triagem, sem fila, sem cadastro de
// paciente, sem resposta automática. As mensagens só são GUARDADAS para a equipe ler,
// e a equipe pode escrever no grupo pelo painel.
//
// Só funciona no modo WhatsApp Web (Baileys). A API oficial da Meta não enxerga grupos.
//
// Quem chama:
//   src/whatsapp-web.js → sincronizarGrupos, receberMensagemDoGrupo, atualizarStatusGrupo
//   src/rotas/grupos.js → enviarMensagemNoGrupo (o painel)
// ============================================================
import { prisma } from "./db.js";
import { emitir } from "./eventos.js";
import { salvarAnexo } from "./anexos.js";
import { comNomeDaAtendente } from "./conversa.js";

// O WhatsApp Web está ligado? (grupos só existem nesse modo)
export const grupoDisponivel = () => (process.env.WHATSAPP_PROVEDOR || "meta").toLowerCase() === "web";

const ehJidDeGrupo = (jid) => typeof jid === "string" && /^[\d-]+@g\.us$/.test(jid);
// Nome do grupo: o WhatsApp deixa até 100 letras; guardamos no máximo isso
const limparNome = (nome) => String(nome ?? "").trim().slice(0, 100);

// ---------- Lista de grupos do número ----------
// grupos: [{ jid, nome, participantes }] (nome e participantes podem faltar numa atualização)
// completa: true = é a lista inteira (logo depois de conectar)
export async function sincronizarGrupos({ setorId, grupos }) {
  let mudou = false;
  for (const g of grupos ?? []) {
    if (!ehJidDeGrupo(g?.jid)) continue;
    const nome = limparNome(g.nome);
    await prisma.grupo.upsert({
      where: { setorId_jid: { setorId, jid: g.jid } },
      create: { setorId, jid: g.jid, nome: nome || "Grupo sem nome", participantes: g.participantes ?? 0 },
      update: { ...(nome && { nome }), ...(Number.isInteger(g.participantes) && { participantes: g.participantes }) },
    });
    mudou = true;
  }
  if (mudou) emitir(setorId, "grupos", {});
}

// ---------- Mensagem que chegou num grupo ----------
// daClinica: true = saiu do número da clínica pelo CELULAR (o painel grava as dele ao enviar)
export async function receberMensagemDoGrupo({ setorId, grupoJid, idExterno, daClinica = false, autorNome, autorTelefone, texto = "", anexo }) {
  if (!ehJidDeGrupo(grupoJid)) return null;
  // Grupo que ainda não está na lista (ex.: mensagem chegou antes da lista): cria com nome provisório
  const grupo = await prisma.grupo.upsert({
    where: { setorId_jid: { setorId, jid: grupoJid } },
    create: { setorId, jid: grupoJid, nome: "Grupo sem nome" },
    update: {},
  });
  // A mesma mensagem duas vezes (o WhatsApp às vezes repete): ignora
  if (idExterno && (await prisma.mensagemGrupo.findUnique({ where: { grupoId_idExterno: { grupoId: grupo.id, idExterno } } }))) {
    return null;
  }

  let camposAnexo = {};
  let textoFinal = String(texto ?? "");
  if (anexo?.buffer) {
    try {
      camposAnexo = await salvarAnexo(anexo.buffer, anexo.mime, anexo.nome);
    } catch (erro) {
      // Tipo não aceito ou grande demais: guarda só um aviso no lugar do arquivo
      textoFinal = `${textoFinal}${textoFinal ? "\n" : ""}[arquivo não guardado: ${erro.message}]`;
    }
  }

  let mensagem;
  try {
    mensagem = await prisma.mensagemGrupo.create({
      data: {
        grupoId: grupo.id,
        idExterno: idExterno ?? null,
        daClinica: Boolean(daClinica),
        autorNome: autorNome ? String(autorNome).slice(0, 100) : null,
        autorTelefone: autorTelefone ? String(autorTelefone).replace(/\D/g, "").slice(0, 20) || null : null,
        texto: textoFinal,
        ...camposAnexo,
      },
    });
  } catch (erro) {
    if (erro.code === "P2002") return null; // chegou "ao mesmo tempo" duas vezes: a outra já gravou
    throw erro;
  }

  await prisma.grupo.update({
    where: { id: grupo.id },
    data: {
      ultimaMensagemEm: mensagem.enviadaEm,
      // O que a própria clínica mandou não conta como "não lida"
      ...(!daClinica && { naoLidas: { increment: 1 } }),
    },
  });
  emitir(setorId, "grupo", { grupoId: grupo.id });
  return mensagem;
}

// ---------- Tiques (✓ ✓✓ lida) das mensagens que o painel mandou num grupo ----------
const ORDEM = { ENVIADA: 1, ENTREGUE: 2, LIDA: 3 };
const DA_META = { sent: "ENVIADA", delivered: "ENTREGUE", read: "LIDA", failed: "FALHOU" };
export async function atualizarStatusGrupo(idExterno, status) {
  const novo = DA_META[status];
  if (!novo || !idExterno) return;
  const mensagens = await prisma.mensagemGrupo.findMany({ where: { idExterno, atendenteId: { not: null } }, include: { grupo: true } });
  for (const m of mensagens) {
    const atual = m.statusEntrega;
    if (atual === "FALHOU") continue;
    if (novo !== "FALHOU" && atual && (ORDEM[novo] ?? 0) <= (ORDEM[atual] ?? 0)) continue;
    await prisma.mensagemGrupo.update({ where: { id: m.id }, data: { statusEntrega: novo } });
    emitir(m.grupo.setorId, "grupo", { grupoId: m.grupoId });
  }
}

// ---------- A atendente escreve no grupo pelo painel ----------
// No WhatsApp sai com o nome dela em negrito em cima (igual às conversas); no painel, só o texto.
// enviarTexto: vem por parâmetro nos testes; normalmente é o do whatsapp-web.js
export async function enviarMensagemNoGrupo(grupo, atendente, texto, { enviarTexto } = {}) {
  const enviar = enviarTexto ?? (await import("./whatsapp-web.js")).enviarTextoGrupoWeb;
  const resultado = await enviar(grupo.setorId, grupo.jid, comNomeDaAtendente(atendente.nome, texto));
  const dados = {
    daClinica: true,
    atendenteId: atendente.id,
    autorNome: atendente.nome,
    texto,
    statusEntrega: resultado.statusEntrega ?? "FALHOU",
    erroEntrega: resultado.erroEntrega ?? null,
  };
  // Se o "eco" do WhatsApp chegou antes (mesmo id), completa a que já existe em vez de duplicar
  const mensagem = resultado.idExterno
    ? await prisma.mensagemGrupo.upsert({
        where: { grupoId_idExterno: { grupoId: grupo.id, idExterno: resultado.idExterno } },
        create: { grupoId: grupo.id, idExterno: resultado.idExterno, ...dados },
        update: dados,
      })
    : await prisma.mensagemGrupo.create({ data: { grupoId: grupo.id, ...dados } });
  await prisma.grupo.update({ where: { id: grupo.id }, data: { ultimaMensagemEm: mensagem.enviadaEm } });
  emitir(grupo.setorId, "grupo", { grupoId: grupo.id });
  return mensagem;
}
