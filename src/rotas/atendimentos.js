// ============================================================
// rotas/atendimentos.js — as rotas que o PAINEL usa.
// São as mesmas que desenhamos na fase 4:
//
//   GET   /api/atendimentos?status=AGUARDANDO  → lista de uma aba
//         (&minhas=1 → só as que EU assumi; usado em "Atendendo")
//   GET   /api/atendimentos/busca?texto=maria  → busca em TODAS (abertas e resolvidas),
//         pelo nome/telefone/paciente E pelo texto das mensagens (&pagina=2 → mais resultados)
//   GET   /api/atendimentos/contagem           → números das 3 abas (+ naoLidas, para o título da aba)
//   GET   /api/atendimentos/:id                → dados + resumo (drawer)
//   GET   /api/atendimentos/:id/mensagens      → a conversa
//   GET   /api/atendimentos/:id/anteriores     → outras conversas do MESMO contato no MEU setor
//   POST  /api/atendimentos/:id/mensagens      → atendente responde
//   PATCH /api/atendimentos/:id/assumir        → EM_ATENDIMENTO, comigo
//   PATCH /api/atendimentos/:id/devolver       → AGUARDANDO, sem atendente
//   PATCH /api/atendimentos/:id/fechar         → FECHADO
//   PATCH /api/atendimentos/:id/transferir     → vai para a fila de outro setor
//                                                corpo: { "setorId": 3, "motivo": "..." }
//                                                (+ "atendenteId": 7 → direto para uma atendente)
//   GET   /api/atendimentos/atendentes         → atendentes ativas (para o menu de transferir)
//   GET   /api/atendimentos/setores            → lista de setores (para o menu de transferir)
//   PUT   /api/atendimentos/:id/etiquetas/:etiquetaId → aplica uma etiqueta do setor na conversa
//   DELETE /api/atendimentos/:id/etiquetas/:etiquetaId → tira a etiqueta
//   (As listas aceitam &etiqueta=ID: só as conversas com essa etiqueta.)
//   GET   /api/atendimentos/nova/procurar?texto=ana → "Nova conversa": acha o número pelo nome
//         (contatos que já conversaram + agenda do celular do setor, no modo Baileys)
//   POST  /api/atendimentos/nova                    → a EQUIPE inicia uma conversa
//         corpo: { "telefone": "85999990000", "texto": "Bom dia...", "setorId": 1,
//                  "nome": "Dra. Ana" (opcional), "perfil": "MEDICO" (opcional) }
//
// Todas exigem login (o server.js coloca o exigirLogin antes delas).
// Regra de ouro: quem é a atendente vem do COOKIE (req.atendente),
// nunca do que o navegador manda.
// ============================================================
import express, { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { COM_ACENTO, SEM_ACENTO, padraoParaLike, trechoComTermo } from "../trecho.js";
import { emitir } from "../eventos.js";
import {
  enviarMensagemDaAtendente,
  enviarAnexoDaAtendente,
  transferirAtendimento,
  pedirAvaliacao,
  atualizarResumo,
  iniciarConversaPelaEquipe,
} from "../conversa.js";
import { normalizarTelefone, limitePorHora, motivoParaNaoIniciar } from "../nova-conversa.js";
import { TAMANHO_MAXIMO } from "../anexos.js";
import { AVISO_NA_FILA_INICIO } from "../regras.js";
import { recursos, provedor, envioLigado } from "../envio.js";
import { permissoes } from "./mensagens.js";
import { registrar, registrarVisualizacao } from "../registro.js";
import { paraPainel as etiquetaParaPainel } from "./etiquetas.js";
import { conferirIds } from "./id-valido.js";

export const rotasAtendimentos = Router();
conferirIds(rotasAtendimentos, "id", "etiquetaId"); // id que não é número → 404 (veja id-valido.js)

const STATUS_DAS_ABAS = ["IA_ATENDENDO", "AGUARDANDO", "EM_ATENDIMENTO"];

// Nome para mostrar: o que a pessoa INFORMOU; se ainda não informou, o do perfil; senão o telefone
function nomeDoContato(contato) {
  return contato.nome || contato.nomePerfil || contato.telefone;
}

// Foto do perfil (só quando temos). O "?v=" muda quando a foto muda: assim o navegador
// não fica mostrando a foto antiga guardada na memória dele (cache).
function fotoDoContato(contato) {
  return contato.fotoArquivo ? `/api/contatos/${contato.id}/foto?v=${contato.fotoAtualizadaEm?.getTime() ?? 0}` : null;
}

// O que as listas pedem ao banco junto com cada conversa.
// "ultima": só a mensagem MAIS RECENTE (take: 1), e só os campos da prévia (select),
// para a lista não carregar a conversa inteira. As notas internas (SISTEMA) ficam de fora:
// a prévia mostra o que foi conversado com o contato, como no WhatsApp.
const INCLUIR_NA_LISTA = {
  contato: true,
  atendente: true,
  etiquetas: { include: { etiqueta: true } }, // as pílulas coloridas do item
  // Retorno: quem atendeu a conversa anterior (o item mostra "retorno · era com Juliana")
  retornoDe: { select: { atendente: { select: { nome: true } } } },
  mensagens: {
    // Também fica de fora o aviso automático "Recebi sua mensagem 👍" da fila (conversa.js →
    // responderNaFila): a prévia continua mostrando o que o CONTATO escreveu.
    where: { remetente: { not: "SISTEMA" }, NOT: { remetente: "IA", texto: { startsWith: AVISO_NA_FILA_INICIO } } },
    orderBy: { enviadaEm: "desc" },
    take: 1,
    select: {
      remetente: true,
      enviadaEm: true, // a lista é ordenada por ela (ordenarPelaUltima)
      tipo: true,
      texto: true,
      apagadaEm: true,
      atendenteId: true,
      atendente: { select: { nome: true } },
    },
  },
};

// A prévia da última mensagem, no formato do painel (o painel decide "Você:" ou o nome)
function previaDaUltima(a) {
  const m = a.mensagens?.[0];
  if (!m) return null;
  return {
    remetente: m.remetente, // CONTATO / IA / ATENDENTE
    tipo: m.tipo, // TEXTO / IMAGEM / AUDIO / VIDEO / DOCUMENTO / FIGURINHA
    // Só o começo: a lista mostra uma linha (o resto o CSS corta com "…")
    texto: m.apagadaEm ? "" : (m.texto ?? "").slice(0, 140),
    apagada: Boolean(m.apagadaEm),
    atendenteId: m.atendenteId,
    atendente: m.atendente?.nome ?? null,
  };
}

// Transforma o registro do banco no formato que o painel usa na lista
function paraLista(a) {
  return {
    id: a.id,
    status: a.status,
    urgente: a.urgente,
    nome: nomeDoContato(a.contato),
    nomePerfil: a.contato.nomePerfil, // "~Mari 🌸" (o painel mostra se for diferente do nome)
    foto: fotoDoContato(a.contato),
    perfil: a.contato.tipo, // FAMILIAR / MEDICO / PACIENTE / null
    atendente: a.atendente?.nome ?? null, // ?. = "se existir"
    atendenteId: a.atendenteId,
    // Tempo de espera: a partir de quando entrou na fila (ou de quando começou)
    desde: a.aguardandoDesde ?? a.criadoEm,
    naoLidas: a.naoLidas, // a bolinha verde com o número
    ultima: previaDaUltima(a), // a prévia embaixo do nome (null quando não veio do banco)
    etiquetas: etiquetasDoSetor(a),
    // De qual setor é a conversa (a lista mostra o nome quando a atendente atende em mais de um)
    setorId: a.setorId,
    // Retorno logo depois de encerrar: { atendente: "Juliana" } (null = conversa normal)
    retorno: a.retornoDe ? { atendente: a.retornoDe.atendente?.nome ?? null } : null,
  };
}

// As etiquetas da conversa, em ordem alfabética. Só as do setor que cuida dela AGORA:
// depois de uma transferência, as etiquetas do setor antigo ficam guardadas, mas escondidas
// (cada setor tem as suas). "?? []" = a conversa veio do banco sem as etiquetas.
function etiquetasDoSetor(a) {
  return (a.etiquetas ?? [])
    .map((ligacao) => ligacao.etiqueta)
    .filter((etiqueta) => etiqueta.setorId === a.setorId)
    .sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"))
    .map(etiquetaParaPainel);
}

// Filtro "só as conversas com a etiqueta X" (?etiqueta=7). Sem o parâmetro: não filtra.
// "some" = a conversa tem PELO MENOS UMA ligação com essa etiqueta.
function filtroDeEtiqueta(req) {
  const id = Number(req.query.etiqueta);
  return Number.isInteger(id) && id > 0 ? { etiquetas: { some: { etiquetaId: id } } } : {};
}

// Filtro de setor das listas: as conversas de TODOS os meus setores (principal + extras).
// ?setor=ID (o filtro "Setor" do painel) mostra só um deles; um setor que não é meu
// não mostra nada (nunca deixa ver conversas de outro setor).
function filtroDeSetor(req) {
  const id = Number(req.query.setor);
  if (Number.isInteger(id) && id > 0) {
    return { setorId: req.atendente.setores.includes(id) ? id : -1 };
  }
  return { setorId: { in: req.atendente.setores } };
}

// Avisa (tempo real) os painéis do setor DA CONVERSA. Com atendentes em vários setores,
// "o meu setor" não serve mais: a conversa pode ser de outro dos meus setores.
async function avisarSetorDaConversa(id) {
  const a = await prisma.atendimento.findUnique({ where: { id }, select: { setorId: true } });
  if (a) emitir(a.setorId, "atualizou", { atendimentoId: id });
}

// Busca um atendimento de um dos MEUS setores. Se não for, finge que não existe.
async function buscarDoMeuSetor(req, res) {
  const id = Number(req.params.id);
  const atendimento = await prisma.atendimento.findFirst({
    where: { id, setorId: { in: req.atendente.setores } },
    include: {
      contato: true,
      atendente: true,
      setor: true,
      setorEntrada: true,
      paciente: true,
      etiquetas: { include: { etiqueta: true } },
    },
  });
  if (!atendimento) res.status(404).json({ erro: "Atendimento não encontrado." });
  return atendimento;
}

// ---------- Lista de uma aba ----------
rotasAtendimentos.get("/", async (req, res) => {
  const status = req.query.status;
  if (!STATUS_DAS_ABAS.includes(status)) {
    return res.status(400).json({ erro: "Status inválido." });
  }
  // "Só as minhas": as que EU assumi (o filtro vem do servidor, pelo cookie)
  const soMinhas = req.query.minhas === "1" ? { atendenteId: req.atendente.id } : {};
  const lista = await prisma.atendimento.findMany({
    where: { ...filtroDeSetor(req), status, ...soMinhas, ...filtroDeEtiqueta(req) },
    include: INCLUIR_NA_LISTA,
  });
  res.json(ordenarPelaUltima(lista).map(paraLista));
});

// A ORDEM das abas (18/12, pedido do Danilo): como no WhatsApp, a conversa com a mensagem
// mais RECENTE fica em cima, mas as URGENTES ficam sempre acima de todas.
// (Antes a fila era "quem espera há mais tempo primeiro".)
// Quando: a última mensagem de verdade (do contato, da IA ou da atendente; as notas internas
// não contam, veja INCLUIR_NA_LISTA). Sem mensagem ainda: quando a conversa foi criada.
// Ordenamos aqui, e não no banco, porque o Prisma não ordena pela data de uma mensagem
// "filha"; as abas abertas são poucas dezenas de conversas, então é rápido.
export function quandoFoiAUltima(a) {
  return new Date(a.mensagens?.[0]?.enviadaEm ?? a.criadoEm).getTime();
}
export function ordenarPelaUltima(lista) {
  return [...lista].sort(
    (x, y) =>
      Number(y.urgente) - Number(x.urgente) || // urgente (1) antes de normal (0)
      quandoFoiAUltima(y) - quandoFoiAUltima(x) || // mais recente primeiro
      y.id - x.id // empate: a mais nova primeiro (a ordem não "pula" entre atualizações)
  );
}

// ---------- Quantos em cada aba ----------
rotasAtendimentos.get("/contagem", async (req, res) => {
  // groupBy = "agrupe por status e conte" (como um GROUP BY do SQL)
  const grupos = await prisma.atendimento.groupBy({
    by: ["status"],
    where: { ...filtroDeSetor(req), status: { in: STATUS_DAS_ABAS } },
    _count: true,
  });
  const contagem = { IA_ATENDENDO: 0, AGUARDANDO: 0, EM_ATENDIMENTO: 0 };
  for (const grupo of grupos) contagem[grupo.status] = grupo._count;
  // Quantas conversas ABERTAS do setor têm mensagem do contato que ninguém abriu.
  // Vira o "(3)" no título da aba do navegador, como no WhatsApp Web.
  // (Só as abertas: uma resolvida esquecida com não lidas deixaria o número preso.)
  contagem.naoLidas = await prisma.atendimento.count({
    where: { setorId: { in: req.atendente.setores }, status: { in: STATUS_DAS_ABAS }, naoLidas: { gt: 0 } },
  });
  res.json(contagem);
});

// ============================================================
// NOVA CONVERSA: a equipe inicia o atendimento (18/12, pedido do Danilo)
// Regras e cuidados contra bloqueio do número: veja src/nova-conversa.js
// (Estas rotas vêm ANTES da "/:id", como a "/historico".)
// ============================================================
const PERFIS_NOVA = ["FAMILIAR", "MEDICO", "PACIENTE"];

// Procurar para quem mandar: pelo nome (sem acento), pelo nome de um paciente ligado ao
// contato ("responsável pela Dona Maria") ou por pedaço do número.
// Devolve até 8 de cada lugar: [{ origem: "sistema" | "celular", nome, telefone, perfil, ... }]
rotasAtendimentos.get("/nova/procurar", async (req, res) => {
  const texto = String(req.query.texto ?? "").trim().slice(0, 80);
  if (texto.length < 2) return res.json([]);
  const padrao = padraoParaLike(texto);
  const numeros = texto.replace(/\D/g, "");
  const porNumero = numeros.length >= 3 ? Prisma.sql`OR c."telefone" LIKE ${"%" + numeros + "%"}` : Prisma.empty;
  const semAcento = (coluna) => Prisma.sql`lower(translate(coalesce(${coluna}, ''), ${COM_ACENTO}, ${SEM_ACENTO})) LIKE ${padrao} ESCAPE '!'`;

  // 1. Contatos que já conversaram com a clínica (todos os setores veem todos, como na página Contatos)
  const doSistema = await prisma.$queryRaw`
    SELECT c."id", c."nome", c."nomePerfil", c."telefone", c."tipo"::text AS "perfil",
           (SELECT string_agg(p."nome", ', ' ORDER BY p."nome") FROM "Vinculo" v JOIN "Paciente" p ON p."id" = v."pacienteId"
             WHERE v."contatoId" = c."id") AS "pacientes"
      FROM "Contato" c
     WHERE ${semAcento(Prisma.sql`c."nome"`)} OR ${semAcento(Prisma.sql`c."nomePerfil"`)} ${porNumero}
        OR EXISTS (SELECT 1 FROM "Vinculo" v JOIN "Paciente" p ON p."id" = v."pacienteId"
                    WHERE v."contatoId" = c."id" AND ${semAcento(Prisma.sql`p."nome"`)})
     ORDER BY coalesce(c."nome", c."nomePerfil", c."telefone")
     LIMIT 8`;
  const resultado = doSistema.map((c) => ({
    origem: "sistema",
    contatoId: c.id,
    nome: c.nome || c.nomePerfil || c.telefone,
    nomePerfil: c.nomePerfil,
    telefone: c.telefone,
    perfil: c.perfil,
    pacientes: c.pacientes,
  }));

  // 2. Agenda do celular dos MEUS setores (só existe no modo Baileys; veja src/agenda.js)
  const jaTem = new Set(resultado.map((r) => r.telefone));
  const porNumeroAgenda = numeros.length >= 3 ? Prisma.sql`OR a."telefone" LIKE ${"%" + numeros + "%"}` : Prisma.empty;
  const daAgenda = await prisma.$queryRaw`
    SELECT DISTINCT ON (a."telefone") a."nome", a."telefone"
      FROM "ContatoAgenda" a
     WHERE a."setorId" IN (${Prisma.join(req.atendente.setores)})
       AND (${semAcento(Prisma.sql`a."nome"`)} ${porNumeroAgenda})
     ORDER BY a."telefone", a."atualizadoEm" DESC
     LIMIT 16`;
  for (const a of daAgenda.sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR")).slice(0, 8)) {
    if (!jaTem.has(a.telefone)) resultado.push({ origem: "celular", nome: a.nome, telefone: a.telefone });
  }
  res.json(resultado);
});

// Iniciar: confere tudo, cria a conversa (já comigo, em "Atendendo") e manda a 1ª mensagem
rotasAtendimentos.post("/nova", async (req, res) => {
  const telefone = normalizarTelefone(req.body?.telefone);
  if (!telefone) {
    return res.status(400).json({ erro: "Número inválido. Digite com DDD, por exemplo (85) 99999-0000." });
  }
  const texto = String(req.body?.texto ?? "").trim();
  if (!texto) return res.status(400).json({ erro: "Escreva a primeira mensagem." });
  if (texto.length > 4000) return res.status(400).json({ erro: "Mensagem muito longa." });
  const nome = String(req.body?.nome ?? "").trim().slice(0, 120) || null;
  const perfil = PERFIS_NOVA.includes(req.body?.perfil) ? req.body.perfil : null;

  // Por qual número (setor) sai: um dos MEUS setores; sem escolher, o principal
  const setorId = Number(req.body?.setorId) || req.atendente.setorId;
  if (!req.atendente.setores.includes(setorId)) return res.status(403).json({ erro: "Você não atende neste setor." });
  const setor = await prisma.setor.findUnique({ where: { id: setorId } });
  if (!setor) return res.status(404).json({ erro: "Setor não encontrado." });

  // Já tem conversa aberta com ele neste número? Não cria outra: o painel abre a que existe.
  const contato = await prisma.contato.findUnique({ where: { telefone }, select: { id: true } });
  if (contato) {
    const aberta = await prisma.atendimento.findFirst({
      where: { contatoId: contato.id, setorEntradaId: setor.id, status: { not: "FECHADO" } },
      select: { id: true, setorId: true },
    });
    if (aberta) {
      return res.status(409).json({
        erro: "Já existe uma conversa aberta com este número.",
        // Só manda o id se a conversa está num setor meu (senão eu não poderia abrir)
        atendimentoId: req.atendente.setores.includes(aberta.setorId) ? aberta.id : null,
      });
    }
  }

  // Limite por hora (por número da clínica): protege contra bloqueio
  const limite = limitePorHora();
  const naUltimaHora = await prisma.atendimento.count({
    where: { setorEntradaId: setor.id, triagem: "INICIADA_PELA_EQUIPE", criadoEm: { gte: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (naUltimaHora >= limite) {
    return res.status(429).json({
      erro: `Este número já iniciou ${limite} conversas na última hora. Espere um pouco: muitas mensagens para quem não escreveu podem bloquear o número.`,
    });
  }

  // Meta/Twilio: a janela de 24 h. Baileys: lista de números e "tem WhatsApp?"
  let ultimaDoContato = null;
  let numero = null;
  if (provedor === "web") {
    const { conferirNumeroWeb } = await import("../whatsapp-web.js");
    numero = await conferirNumeroWeb(setor.id, telefone);
  } else if (contato) {
    const ultima = await prisma.mensagem.findFirst({
      where: { remetente: "CONTATO", atendimento: { contatoId: contato.id, setorEntradaId: setor.id } },
      orderBy: { enviadaEm: "desc" },
      select: { enviadaEm: true },
    });
    ultimaDoContato = ultima?.enviadaEm ?? null;
  }
  const motivo = motivoParaNaoIniciar({ provedor, envioLigado, ultimaDoContato, numero });
  if (motivo) return res.status(422).json({ erro: motivo });

  try {
    const { atendimento, mensagem } = await iniciarConversaPelaEquipe({ setor, atendente: req.atendente, telefone, nome, perfil, texto });
    await registrar(req.atendente.id, "iniciou_conversa", { atendimentoId: atendimento.id });
    emitir(setor.id, "atualizou", { atendimentoId: atendimento.id });
    res.status(201).json({
      id: atendimento.id,
      // A 1ª mensagem saiu? (FALHOU = o WhatsApp recusou; a conversa fica criada e mostra o erro)
      statusEntrega: (await prisma.mensagem.findUnique({ where: { id: mensagem.id }, select: { statusEntrega: true } }))?.statusEntrega ?? null,
    });
  } catch (erro) {
    if (erro.status === 409) return res.status(409).json({ erro: erro.message, atendimentoId: erro.atendimentoId });
    throw erro;
  }
});

// ---------- Resolvidos: atendimentos encerrados (aba "Resolvidos") ----------
// GET /api/atendimentos/historico?pagina=1 → os mais recentes primeiro, 30 por página.
// (Para procurar um antigo, a aba Busca usa a rota /busca, logo abaixo.)
// (Esta rota vem ANTES da "/:id", senão o Express acharia que "historico" é um id.)
rotasAtendimentos.get("/historico", async (req, res) => {
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const POR_PAGINA = 30;

  const lista = await prisma.atendimento.findMany({
    where: { ...filtroDeSetor(req), status: "FECHADO", ...filtroDeEtiqueta(req) },
    include: { ...INCLUIR_NA_LISTA, paciente: true },
    orderBy: { fechadoEm: "desc" },
    skip: (pagina - 1) * POR_PAGINA, // pula as páginas anteriores
    take: POR_PAGINA + 1, // pega 1 a mais só para saber se existe próxima página
  });
  res.json({
    itens: lista.slice(0, POR_PAGINA).map((a) => ({
      ...paraLista(a),
      desde: a.fechadoEm, // nos resolvidos, o tempo mostrado é "quando foi encerrado"
      paciente: a.paciente?.nome ?? a.dadosColetados?.nomePaciente ?? null,
    })),
    temMais: lista.length > POR_PAGINA,
  });
});

// "contains" + "insensitive" = contém o texto, sem diferenciar maiúscula/minúscula.
// Procura no nome (informado e do perfil do WhatsApp) e no telefone do contato, e no nome do paciente.
function filtroDeBusca(busca) {
  if (!busca) return {};
  return {
    OR: [
      { contato: { nome: { contains: busca, mode: "insensitive" } } },
      { contato: { nomePerfil: { contains: busca, mode: "insensitive" } } }, // o nome do WhatsApp
      { contato: { telefone: { contains: busca.replace(/\D/g, "") || busca } } },
      { paciente: { nome: { contains: busca, mode: "insensitive" } } },
    ],
  };
}

// ---------- Busca pelo TEXTO das mensagens ----------
// Acha as conversas do setor com alguma mensagem que contém o termo, sem diferenciar
// maiúsculas nem acentos ("joao" acha "João"). Devolve, por conversa, a mensagem
// MAIS RECENTE que combina (é ela que o painel mostra e para onde rola ao abrir).
//
// Por que SQL "na mão" ($queryRaw)? O Prisma não sabe comparar sem acento. O translate()
// do PostgreSQL troca cada letra acentuada pela sem acento (a MESMA lista do trecho.js) e o
// ILIKE compara sem diferenciar maiúsculas. Os valores entram como ${...} do $queryRaw:
// viram parâmetros separados (nunca colados no SQL), o que impede "SQL injection".
//
// Entram as notas internas (SISTEMA): a equipe também procura por elas (o painel marca
// "Nota interna"). Mensagens apagadas ficam de fora: no painel elas não mostram o texto.
// LIMITE: no máximo 300 conversas por busca (termo muito comum, ex. "bom dia").
const LIMITE_BUSCA_TEXTO = 300;
// Devolve, para cada conversa do setor, a mensagem MAIS RECENTE que contém o termo (até 300 conversas)
async function buscarNoTextoDasMensagens(setores, termo) {
  return prisma.$queryRaw`
    SELECT DISTINCT ON (m."atendimentoId")
           m."id", m."atendimentoId", m."texto", m."remetente"
      FROM "Mensagem" m
      JOIN "Atendimento" a ON a."id" = m."atendimentoId"
     WHERE a."setorId" = ANY(${setores})
       AND m."apagadaEm" IS NULL
       AND m."texto" IS NOT NULL
       AND translate(m."texto", ${COM_ACENTO}, ${SEM_ACENTO}) ILIKE ${padraoParaLike(termo)} ESCAPE '!'
     ORDER BY m."atendimentoId", m."enviadaEm" DESC
     LIMIT ${LIMITE_BUSCA_TEXTO}`;
}

// ---------- Busca em todas as conversas (abertas e resolvidas) ----------
// GET /api/atendimentos/busca?texto=maria&pagina=1 → 30 por página, as mais recentes primeiro.
// Acha pelo nome/telefone/paciente (filtroDeBusca) OU pelo texto das mensagens.
// Quem veio pelo texto ganha "encontrada": o trecho da mensagem com o termo, para o painel
// mostrar no lugar da prévia (e o id, para rolar até ela ao abrir).
rotasAtendimentos.get("/busca", async (req, res) => {
  const texto = String(req.query.texto ?? "").trim();
  if (texto.length < 2) return res.json({ itens: [], temMais: false }); // 1 letra acharia quase tudo
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const POR_PAGINA = 30;

  const noTexto = await buscarNoTextoDasMensagens(req.atendente.setores, texto);
  const achadaPorConversa = new Map(noTexto.map((m) => [m.atendimentoId, m]));

  const lista = await prisma.atendimento.findMany({
    where: {
      setorId: { in: req.atendente.setores }, // só os MEUS setores (a mesma regra das outras listas)
      OR: [...filtroDeBusca(texto).OR, { id: { in: [...achadaPorConversa.keys()] } }],
    },
    include: { ...INCLUIR_NA_LISTA, paciente: true },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }], // o id desempata (paginação estável)
    skip: (pagina - 1) * POR_PAGINA,
    take: POR_PAGINA + 1, // 1 a mais só para saber se existe próxima página
  });
  if (pagina === 1) await registrar(req.atendente.id, "buscou_historico", { detalhe: `${lista.length} resultado(s)` });
  res.json({
    itens: lista.slice(0, POR_PAGINA).map((a) => {
      const achada = achadaPorConversa.get(a.id);
      return {
        ...paraLista(a),
        // Resolvida: mostra quando encerrou; aberta: há quanto tempo está na fila
        desde: a.status === "FECHADO" ? a.fechadoEm : a.aguardandoDesde ?? a.criadoEm,
        paciente: a.paciente?.nome ?? a.dadosColetados?.nomePaciente ?? null,
        encontrada: achada
          ? {
              mensagemId: achada.id,
              nota: achada.remetente === "SISTEMA", // nota interna da equipe
              ...trechoComTermo(achada.texto, texto), // { antes, achado, depois }
            }
          : null,
      };
    }),
    temMais: lista.length > POR_PAGINA,
  });
});

// ---------- Setores (para o menu "Transferir") ----------
// Só id e nome: a atendente não precisa ver os números nem os horários dos outros setores.
// (Também vem antes da "/:id", pelo mesmo motivo do histórico.)
rotasAtendimentos.get("/setores", async (req, res) => {
  const setores = await prisma.setor.findMany({ select: { id: true, nome: true }, orderBy: { id: "asc" } });
  res.json(setores.map((s) => ({ ...s, meu: req.atendente.setores.includes(s.id) })));
});

// ---------- Atendentes (para o menu "Transferir") ----------
// Só as ATIVAS, de todos os setores, menos eu. (Antes da "/:id", como a de setores.) Só id, nome e setor (nada de usuário ou e-mail).
rotasAtendimentos.get("/atendentes", async (req, res) => {
  const lista = await prisma.atendente.findMany({
    where: { ativo: true, id: { not: req.atendente.id } },
    select: { id: true, nome: true, setorId: true, setoresExtras: { select: { id: true } } },
    orderBy: { nome: "asc" },
  });
  // setores = todos os setores em que ela atende (o principal primeiro): o menu Transferir
  // oferece a mesma pessoa em cada um deles
  res.json(lista.map(({ id, nome, setorId, setoresExtras }) => ({
    id, nome, setorId, setores: [setorId, ...setoresExtras.map((x) => x.id)],
  })));
});

// ---------- Dados de um atendimento (cabeçalho + drawer) ----------
rotasAtendimentos.get("/:id", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;

  // Parentesco vem da ligação Contato ↔ Paciente (Vinculo)
  const vinculo = a.pacienteId
    ? await prisma.vinculo.findUnique({
        where: { contatoId_pacienteId: { contatoId: a.contatoId, pacienteId: a.pacienteId } },
      })
    : null;

  await registrarVisualizacao(req.atendente.id, a.id); // LGPD: quem viu os dados

  res.json({
    ...paraLista(a),
    resumoIA: a.resumoIA,
    dados: a.dadosColetados ?? {},
    contato: {
      id: a.contatoId,
      nome: a.contato.nome,
      nomePerfil: a.contato.nomePerfil,
      telefone: a.contato.telefone,
      tipo: a.contato.tipo,
      observacoes: a.contato.observacoes, // anotações fixas da equipe (página Contatos)
    },
    parentesco: vinculo?.parentesco ?? a.dadosColetados?.parentesco ?? null,
    paciente: a.paciente,
    souEu: a.atendenteId === req.atendente.id, // fui eu que assumi?
    setor: a.setor.nome,
    // Por qual número a conversa chegou (é diferente do setor quando houve transferência)
    numeroEntrada: a.setorEntrada.nome,
  });
});

// ---------- Conversas anteriores do mesmo contato ----------
// Para o drawer "Dados": o histórico do contato (mesmo telefone = mesmo Contato) NESTE setor.
// Só do meu setor: conversas que o contato teve com outros setores não aparecem (cada setor
// só vê as suas — a mesma regra de todas as outras rotas). As 20 mais recentes.
// Abrir uma delas usa as rotas de sempre (/:id e /:id/mensagens), que registram quem viu (LGPD).
rotasAtendimentos.get("/:id/anteriores", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  const lista = await prisma.atendimento.findMany({
    where: { contatoId: a.contatoId, setorId: { in: req.atendente.setores }, id: { not: a.id } },
    include: { atendente: true, etiquetas: { include: { etiqueta: true } } },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
    take: 20,
  });
  res.json(
    lista.map((x) => ({
      id: x.id,
      status: x.status,
      criadoEm: x.criadoEm,
      fechadoEm: x.fechadoEm,
      atendente: x.atendente?.nome ?? null, // quem atendeu (null = só a IA)
      triagem: x.triagem, // como terminou a triagem da IA
      etiquetas: etiquetasDoSetor(x),
    }))
  );
});

// ---------- Etiquetas da conversa ----------
// Qualquer atendente do setor aplica ou tira (não precisa ter assumido: etiqueta é organização,
// não é responder ao contato). A etiqueta precisa ser do MESMO setor da conversa.
async function etiquetaDoMeuSetor(req, res, atendimento) {
  const etiqueta = await prisma.etiqueta.findFirst({
    where: { id: Number(req.params.etiquetaId), setorId: atendimento.setorId },
  });
  if (!etiqueta) res.status(404).json({ erro: "Etiqueta não encontrada." });
  return etiqueta;
}

// PUT /api/atendimentos/:id/etiquetas/:etiquetaId — aplica a etiqueta (repetir não dá erro)
rotasAtendimentos.put("/:id/etiquetas/:etiquetaId", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  const etiqueta = await etiquetaDoMeuSetor(req, res, a);
  if (!etiqueta) return;
  // upsert = "cria se não existe": aplicar duas vezes não dá erro (e não duplica)
  await prisma.atendimentoEtiqueta.upsert({
    where: { atendimentoId_etiquetaId: { atendimentoId: a.id, etiquetaId: etiqueta.id } },
    create: { atendimentoId: a.id, etiquetaId: etiqueta.id },
    update: {},
  });
  await registrar(req.atendente.id, "aplicou_etiqueta", { atendimentoId: a.id, detalhe: etiqueta.nome });
  emitir(a.setorId, "atualizou", { atendimentoId: a.id }); // os outros painéis veem na hora
  res.json({ ok: true });
});

// DELETE /api/atendimentos/:id/etiquetas/:etiquetaId — tira a etiqueta da conversa
rotasAtendimentos.delete("/:id/etiquetas/:etiquetaId", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  const etiqueta = await etiquetaDoMeuSetor(req, res, a);
  if (!etiqueta) return;
  await prisma.atendimentoEtiqueta.deleteMany({ where: { atendimentoId: a.id, etiquetaId: etiqueta.id } });
  await registrar(req.atendente.id, "tirou_etiqueta", { atendimentoId: a.id, detalhe: etiqueta.nome });
  emitir(a.setorId, "atualizou", { atendimentoId: a.id });
  res.json({ ok: true });
});

// ---------- Mensagens ----------
rotasAtendimentos.get("/:id/mensagens", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  const mensagens = await prisma.mensagem.findMany({
    where: { atendimentoId: a.id },
    include: { atendente: true, reacoes: true, respondeA: { include: { atendente: true } } },
    orderBy: { enviadaEm: "asc" },
  });
  // Quem escreveu cada mensagem, do jeito que o painel mostra
  const autorDe = (m) =>
    m.remetente === "IA"
      ? "Assistente virtual"
      : m.remetente === "ATENDENTE"
        ? m.atendente?.nome
        : m.remetente === "SISTEMA"
          ? "Nota interna"
          : nomeDoContato(a.contato);
  const agora = Date.now();
  res.json(
    mensagens.map((m) => ({
      id: m.id,
      remetente: m.remetente,
      autor: autorDe(m),
      // Apagada: o texto original fica no banco, mas não aparece no painel
      texto: m.apagadaEm ? "" : m.texto,
      apagada: Boolean(m.apagadaEm),
      editada: Boolean(m.editadaEm),
      encaminhada: m.encaminhada,
      // A mensagem citada (aparece num quadrinho em cima da resposta)
      respondeA: m.respondeA
        ? {
            id: m.respondeA.id,
            autor: autorDe(m.respondeA),
            texto: m.respondeA.apagadaEm ? "Mensagem apagada" : m.respondeA.texto,
            tipo: m.respondeA.tipo,
          }
        : null,
      // Reações: a do contato e a da clínica (no máximo uma de cada)
      reacoes: m.reacoes.map((r) => ({ emoji: r.emoji, deContato: r.deContato })),
      // O que ESTA atendente pode fazer com a mensagem (o painel mostra só esses botões)
      pode: permissoes(m, req.atendente.id, agora),
      enviadaEm: m.enviadaEm,
      statusEntrega: m.statusEntrega, // ENVIADA / ENTREGUE / LIDA / FALHOU / null
      erroEntrega: m.erroEntrega,
      // 🕓 "relógio": mensagem NOSSA numa conversa do WhatsApp que ainda não saiu
      // (a Meta/WhatsApp ainda não confirmou). No simulador nada sai, então nunca fica pendente.
      pendente:
        a.canal === "WHATSAPP" && ["IA", "ATENDENTE"].includes(m.remetente) && !m.statusEntrega && !m.apagadaEm,
      tipo: m.tipo, // TEXTO / IMAGEM / AUDIO / VIDEO / DOCUMENTO / FIGURINHA
      // O painel abre o arquivo por esta rota (com login), nunca pela pasta direto
      anexo: m.anexoArquivo && !m.apagadaEm
        ? { url: `/api/anexos/${m.id}`, mime: m.anexoMime, nome: m.anexoNome, tamanho: m.anexoTamanho }
        : null,
    }))
  );
});

// A mensagem que a atendente quer citar ("responder"): tem que ser DESTA conversa
async function mensagemCitada(atendimentoId, id) {
  if (id === undefined || id === null || id === "") return null;
  const citada = await prisma.mensagem.findFirst({ where: { id: Number(id), atendimentoId, apagadaEm: null } });
  if (!citada) throw Object.assign(new Error("A mensagem citada não é desta conversa."), { status: 400 });
  return citada;
}

// POST /api/atendimentos/:id/mensagens { texto, respondeAId? } — a atendente responde o contato
rotasAtendimentos.post("/:id/mensagens", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;

  // Trava de atendimento: só quem assumiu pode responder (os outros só leem)
  if (a.status !== "EM_ATENDIMENTO" || a.atendenteId !== req.atendente.id) {
    return res.status(403).json({ erro: "Assuma o atendimento para responder." });
  }
  const texto = String(req.body?.texto ?? "").trim();
  if (!texto) return res.status(400).json({ erro: "Mensagem vazia." });
  if (texto.length > 4000) return res.status(400).json({ erro: "Mensagem muito longa." });

  try {
    const respondeA = await mensagemCitada(a.id, req.body?.respondeA);
    const mensagem = await enviarMensagemDaAtendente(a, req.atendente, texto, { respondeA });
    res.status(201).json({ id: mensagem.id });
  } catch (erro) {
    if (erro.status) return res.status(erro.status).json({ erro: erro.message });
    throw erro;
  }
});

// ---------- Enviar um ARQUIVO (foto, áudio gravado, PDF...) ----------
// O navegador manda o arquivo "cru" no corpo (sem formulário), e os detalhes nos cabeçalhos:
//   Content-Type: o tipo do arquivo (image/jpeg, audio/webm...)
//   X-Nome-Arquivo: o nome original   X-Legenda: o texto embaixo (opcional)
// (cabeçalho não aceita acento: o navegador manda com encodeURIComponent, e aqui desfazemos)
// express.raw = "guarde o corpo como bytes" — só nesta rota, com o limite de 16 MB
const lerArquivo = express.raw({ type: () => true, limit: TAMANHO_MAXIMO + 1024 });

// Os nomes de arquivo chegam "codificados" no cabeçalho (por causa dos acentos): isto desfaz
function decodificar(valor) {
  try {
    return decodeURIComponent(valor ?? "");
  } catch {
    return ""; // texto malformado: ignora
  }
}

// POST /api/atendimentos/:id/anexos — a atendente manda um arquivo (o arquivo vai no corpo do pedido)
rotasAtendimentos.post("/:id/anexos", lerArquivo, async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  if (!recursos.anexos) return res.status(400).json({ erro: "O WhatsApp ligado não envia arquivos." });
  if (a.status !== "EM_ATENDIMENTO" || a.atendenteId !== req.atendente.id) {
    return res.status(403).json({ erro: "Assuma o atendimento para responder." });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ erro: "Arquivo vazio." });

  const legenda = decodificar(req.get("x-legenda")).trim().slice(0, 1000);
  try {
    const respondeA = await mensagemCitada(a.id, req.get("x-responde-a"));
    const mensagem = await enviarAnexoDaAtendente(
      a,
      req.atendente,
      { buffer: req.body, mime: req.get("content-type"), nome: decodificar(req.get("x-nome-arquivo")) },
      legenda,
      { respondeA }
    );
    res.status(201).json({ id: mensagem.id });
  } catch (erro) {
    // Erros "esperados" (tipo não aceito, grande demais, áudio inválido) têm .status
    if (erro.status) return res.status(erro.status).json({ erro: erro.message });
    throw erro;
  }
});

// ---------- Marcar como lida ----------
// PATCH /api/atendimentos/:id/lida → zera a bolinha verde (alguém abriu a conversa).
// Vale para qualquer atendente do setor (o contador é da conversa, como no Ticketz),
// mesmo sem ter assumido: quem abriu já VIU as mensagens.
// O "naoLidas: { gt: 0 }" (gt = maior que) faz o banco só mexer se havia não lidas: assim
// só avisamos os outros painéis quando algo mudou (e não criamos um vai-e-vem de avisos).
rotasAtendimentos.patch("/:id/lida", async (req, res) => {
  const id = Number(req.params.id);
  const { count } = await prisma.atendimento.updateMany({
    where: { id, setorId: { in: req.atendente.setores }, naoLidas: { gt: 0 } },
    data: { naoLidas: 0 },
  });
  if (count > 0) await avisarSetorDaConversa(id);
  res.json({ ok: true });
});

// ---------- Mudar o status ----------
// Usamos updateMany com o status ANTIGO no "where": se duas atendentes clicarem
// em "Assumir" ao mesmo tempo, só a primeira consegue (a segunda recebe 409).
// depois (opcional): o que fazer quando deu certo (ex.: pedir a avaliação ao encerrar)
// Nada mudou: o atendimento não existe (404) ou já está em outra situação (409)?
// (Antes era sempre 409 "outra pessoa mudou", até para um atendimento que não existe.)
async function responderNaoMudou(req, res, id) {
  const existe = await prisma.atendimento.count({ where: { id, setorId: { in: req.atendente.setores } } });
  if (!existe) return res.status(404).json({ erro: "Atendimento não encontrado." });
  return res.status(409).json({ erro: "Não foi possível: outra pessoa pode ter mudado este atendimento." });
}

async function mudarStatus(req, res, { acao, de, dados, soQuemAssumiu, depois }) {
  const id = Number(req.params.id);
  const where = { id, setorId: { in: req.atendente.setores }, status: { in: de } };
  if (soQuemAssumiu && !req.atendente.admin) where.atendenteId = req.atendente.id;

  const { count } = await prisma.atendimento.updateMany({ where, data: dados });
  if (count === 0) return responderNaoMudou(req, res, id);
  await avisarSetorDaConversa(id);
  await registrar(req.atendente.id, acao, { atendimentoId: id });
  // Um erro aqui (ex.: WhatsApp fora do ar) não desfaz a mudança: só fica no log
  if (depois) {
    await depois(id).catch((erro) => console.warn(`Depois de "${acao}":`, erro.message));
  }
  res.json({ ok: true });
}

// Assumir: da fila (AGUARDANDO) ou direto da IA (para interromper a IA).
// Guarda a HORA em que assumiu (assumidoEm) para as métricas de espera.
rotasAtendimentos.patch("/:id/assumir", async (req, res) => {
  const id = Number(req.params.id);
  const doMeuSetor = { id, setorId: { in: req.atendente.setores } };
  const dados = { status: "EM_ATENDIMENTO", atendenteId: req.atendente.id, assumidoEm: new Date() };

  // 1º tenta "ainda com a IA": aí a triagem foi INTERROMPIDA pela atendente.
  // 2º tenta "na fila". Cada updateMany só muda se o status ainda for aquele
  // (o mesmo truque contra duas atendentes clicando ao mesmo tempo).
  let { count } = await prisma.atendimento.updateMany({
    where: { ...doMeuSetor, status: "IA_ATENDENDO" },
    data: { ...dados, triagem: "INTERROMPIDA" },
  });
  if (count === 0) {
    ({ count } = await prisma.atendimento.updateMany({
      where: { ...doMeuSetor, status: "AGUARDANDO" },
      data: dados,
    }));
  }
  if (count === 0) return responderNaoMudou(req, res, id);
  await avisarSetorDaConversa(id);
  await registrar(req.atendente.id, "assumiu", { atendimentoId: id });
  res.json({ ok: true });
});

// Devolver: a conversa volta para a fila do setor (Aguardando), sem atendente
rotasAtendimentos.patch("/:id/devolver", (req, res) =>
  mudarStatus(req, res, {
    acao: "devolveu",
    de: ["EM_ATENDIMENTO"],
    soQuemAssumiu: true,
    dados: { status: "AGUARDANDO", atendenteId: null, aguardandoDesde: new Date() },
  })
);

// Encerrar: a conversa vai para Resolvidos (e o robô pede a nota, se o setor pede avaliação)
rotasAtendimentos.patch("/:id/fechar", (req, res) =>
  mudarStatus(req, res, {
    acao: "encerrou",
    de: ["EM_ATENDIMENTO"],
    soQuemAssumiu: true,
    dados: { status: "FECHADO", fechadoEm: new Date() },
    depois: async (id) => {
      // 1º a IA relê a conversa e atualiza resumo, dados e PERFIL (o pedido de nota depende
      // dele: profissional de saúde recebe o link do Google). Esperamos no máximo 10 s: se a
      // IA demorar mais, ela termina "por trás" e a nota sai com o perfil que já estava.
      const resumo = atualizarResumo(id).catch((erro) => console.warn("Resumo ao encerrar:", erro.message));
      await Promise.race([resumo, new Promise((ok) => setTimeout(ok, 10_000))]);
      return pedirAvaliacao(id); // se o setor ligou a avaliação, o robô pergunta a nota
    },
  })
);

// Atualizar o resumo e os dados agora (botão no painel Dados). Qualquer um do setor pode.
// Não muda nada na conversa: só o resumo e os dados que a IA anotou.
rotasAtendimentos.post("/:id/resumo", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;
  try {
    const atualizado = await atualizarResumo(a.id);
    if (!atualizado) return res.status(400).json({ erro: "Esta conversa ainda não tem mensagens." });
    await registrar(req.atendente.id, "atualizou resumo", { atendimentoId: a.id });
    res.json({ ok: true, resumo: atualizado.resumo });
  } catch (erro) {
    console.warn("Atualizar resumo:", erro.message);
    res.status(503).json({ erro: "A IA não respondeu agora. Tente de novo em alguns segundos." });
  }
});

// ---------- Transferir para outro setor (ou para uma atendente) ----------
// Para uma atendente ESPECÍFICA ("atendenteId"): ela precisa estar ATIVA e ser do setor de
// destino (que pode ser o MEU: passar a conversa para uma colega). A conversa vai direto para
// o "Atendendo" dela.
// Quem pode transferir:
//   - na fila (AGUARDANDO): qualquer atendente do setor (ex.: "isto é do Financeiro")
//   - EM_ATENDIMENTO: só quem assumiu (ou um admin)
//   - com a IA: não (assuma primeiro, para não cortar a IA no meio de uma pergunta)
rotasAtendimentos.patch("/:id/transferir", async (req, res) => {
  const a = await buscarDoMeuSetor(req, res);
  if (!a) return;

  // Number("abc") = NaN; Number.isInteger barra NaN, 2.5, texto...
  const setorId = Number(req.body?.setorId);
  if (!Number.isInteger(setorId)) return res.status(400).json({ erro: "Escolha o setor de destino." });

  // Atendente específica (opcional)
  let atendenteDestino = null;
  if (req.body?.atendenteId != null) {
    // Do setor de destino: o principal dela OU um dos setores extras
    atendenteDestino = await prisma.atendente.findFirst({
      where: { id: Number(req.body.atendenteId), ativo: true, OR: [{ setorId }, { setoresExtras: { some: { id: setorId } } }] },
    });
    if (!atendenteDestino) return res.status(400).json({ erro: "Essa atendente não está ativa nesse setor." });
    if (atendenteDestino.id === req.atendente.id) {
      return res.status(400).json({ erro: "Para ficar com a conversa, use Assumir." });
    }
  }
  // Mesmo setor só faz sentido passando para uma colega
  if (setorId === a.setorId && !atendenteDestino) {
    return res.status(400).json({ erro: "A conversa já está neste setor." });
  }
  const destino = await prisma.setor.findUnique({ where: { id: setorId } });
  if (!destino) return res.status(400).json({ erro: "Setor de destino não existe." });

  const motivo = String(req.body?.motivo ?? "").trim();
  if (motivo.length > 500) return res.status(400).json({ erro: "Motivo muito longo (máx. 500)." });

  // Regras acima, em forma de filtro: o updateMany só muda se ainda valerem
  const filtro = req.atendente.admin
    ? { status: { in: ["AGUARDANDO", "EM_ATENDIMENTO"] } }
    : {
        OR: [
          { status: "AGUARDANDO" },
          { status: "EM_ATENDIMENTO", atendenteId: req.atendente.id },
        ],
      };

  const ok = await transferirAtendimento(a, req.atendente, destino, motivo, filtro, atendenteDestino);
  if (!ok) {
    return res.status(409).json({
      erro: "Não foi possível transferir: a conversa precisa estar na fila ou com você.",
    });
  }
  await registrar(req.atendente.id, "transferiu", {
    atendimentoId: a.id,
    detalhe: `${a.setor.nome} → ${destino.nome}` + (atendenteDestino ? ` (${atendenteDestino.nome})` : ""),
  });
  res.json({ ok: true });
});
