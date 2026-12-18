// ============================================================
// rotas/contatos.js — a página CONTATOS do painel (contatos.html).
//
// Um "contato" é quem escreve no WhatsApp (um telefone). Cada contato pode estar ligado
// a um ou mais PACIENTES (Vinculo): a filha que fala pela mãe, o médico que fala por vários...
//
//   GET   /api/contatos?busca=maria&pagina=2   → lista (20 por página), quem falou por último primeiro
//         filtros: &perfil=FAMILIAR|MEDICO|PACIENTE|SEM  &plano=Unimed  &semPaciente=1
//   GET   /api/contatos/planos                 → os planos que existem no cadastro (para o filtro)
//   GET   /api/contatos/:id                    → a ficha: contato, pacientes e histórico de conversas
//   PATCH /api/contatos/:id                    → corrige nome, perfil e observações do contato
//   POST  /api/contatos/:id/pacientes          → cadastra um paciente e liga ao contato
//   PATCH /api/contatos/:id/pacientes/:pacienteId → corrige os dados de um paciente do contato
//
// Dados que a IA preencheu (veja src/dados-ia.js): ficam "a conferir" até a atendente confirmar,
// e um valor diferente ouvido depois vira SUGESTÃO (não troca sozinho).
//   POST  /api/contatos/:id/conferir                         → ✓ nos campos do contato
//   POST  /api/contatos/:id/sugestoes/:campo                 → { usar: true } troca; false ignora
//   POST  /api/contatos/:id/pacientes/:pacienteId/conferir   → ✓ nos campos do paciente
//   POST  /api/contatos/:id/pacientes/:pacienteId/sugestoes/:campo → igual, para o paciente
//   (conferir: corpo { campos: ["cpf", ...] }; sem "campos" = todos os que estão a conferir)
//   Editar um campo à mão também conta como conferido.
//
// QUEM VÊ (decisão do Danilo, 16/12): qualquer atendente vê TODOS os contatos, de qualquer setor,
// com os pacientes e o histórico de conversas. Abrir a conversa em si continua só para o setor dela.
// QUEM EDITA: só quem é de um setor com o qual o contato já conversou (o admin edita todos).
// Toda edição vai para o registro de acesso (LGPD), com o NOME dos campos que mudaram, nunca o
// valor (o registro não pode virar uma cópia dos dados de saúde).
//
// A foto do perfil continua em rotas/anexos.js (GET /api/contatos/:id/foto).
// A página Pacientes (rotas/pacientes.js) reaproveita as funções marcadas com "export".
// Todas exigem login (o app.js coloca o exigirLogin antes).
// ============================================================
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { COM_ACENTO, SEM_ACENTO, padraoParaLike } from "../trecho.js";
import { converterData } from "../regras.js";
import { calcularPagina } from "../paginacao.js";
import { registrar } from "../registro.js";
import { conferirIds } from "./id-valido.js";
import { CAMPOS_CONTATO, CAMPOS_PACIENTE, camposAConferir, controleAoEditar } from "../dados-ia.js";

export const rotasFichaContatos = Router();
conferirIds(rotasFichaContatos, "id", "pacienteId"); // id que não é número → 404

const POR_PAGINA = 20;
const PERFIS = ["FAMILIAR", "MEDICO", "PACIENTE"];

// De quais conversas o contato precisa ter uma para a pessoa logada poder EDITAR:
// admin de qualquer uma; atendente de uma dos setores dela.
// Devolve um pedaço de "where" do Prisma para usar em atendimentos.
function conversasQueDeixamEditar(req) {
  return req.atendente.admin ? {} : { setorId: { in: req.atendente.setores } };
}

// Para VER: qualquer contato que tenha pelo menos uma conversa (todos os setores veem).
// null = não existe → 404.
function buscarContato(req, include) {
  return prisma.contato.findFirst({
    where: { id: Number(req.params.id), atendimentos: { some: {} } },
    include,
  });
}

// Para EDITAR: o contato precisa ter conversado com um setor da pessoa (o admin passa sempre).
// Responde o erro certo e devolve null quando não pode:
//   404 = o contato não existe; 403 = existe, mas é de outro setor (ela vê, mas não edita).
async function buscarContatoEditavel(req, res) {
  const contato = await buscarContato(req);
  if (!contato) {
    res.status(404).json({ erro: "Contato não encontrado." });
    return null;
  }
  const doMeuSetor = await prisma.atendimento.findFirst({
    where: { contatoId: contato.id, ...conversasQueDeixamEditar(req) },
    select: { id: true },
  });
  if (!doMeuSetor) {
    res.status(403).json({ erro: "Só quem atende nos setores deste contato pode editar." });
    return null;
  }
  return contato;
}

// Data do banco → "05/03/1950" (o mesmo formato que a atendente digita). Usa UTC porque a
// data de nascimento é guardada à meia-noite UTC (regras.js → converterData).
export function dataParaTexto(data) {
  return data ? data.toLocaleDateString("pt-BR", { timeZone: "UTC" }) : null;
}

// Foto do perfil (mesma regra do rotas/atendimentos.js: o "?v=" troca quando a foto troca)
export function fotoDoContato(c) {
  return c.fotoArquivo ? `/api/contatos/${c.id}/foto?v=${c.fotoAtualizadaEm?.getTime() ?? 0}` : null;
}

// ---------- Lista ----------
// Por que SQL "na mão" ($queryRaw)? Precisamos ordenar pela conversa MAIS RECENTE de cada
// contato (o Prisma não ordena por "máximo de uma tabela ligada") e buscar sem acento
// ("joao" acha "João", como a busca de conversas). Os ${...} viram parâmetros separados:
// nada do que a atendente digita é colado no SQL (isso impede "SQL injection").
function condicaoDeBusca(busca) {
  if (!busca) return Prisma.empty; // sem busca: nenhuma condição a mais
  const padrao = padraoParaLike(busca); // "%maria%", sem acento e minúsculo
  const numeros = busca.replace(/\D/g, "");
  // Telefone e CPF só entram quando a busca tem pelo menos 3 números (senão "1" acharia todos)
  const porNumero = numeros.length >= 3
    ? Prisma.sql`OR c."telefone" LIKE ${"%" + numeros + "%"} OR p."cpf" LIKE ${"%" + numeros + "%"}`
    : Prisma.empty;
  return Prisma.sql`AND (
       lower(translate(coalesce(c."nome", ''), ${COM_ACENTO}, ${SEM_ACENTO})) LIKE ${padrao} ESCAPE '!'
    OR lower(translate(coalesce(c."nomePerfil", ''), ${COM_ACENTO}, ${SEM_ACENTO})) LIKE ${padrao} ESCAPE '!'
    OR lower(translate(coalesce(p."nome", ''), ${COM_ACENTO}, ${SEM_ACENTO})) LIKE ${padrao} ESCAPE '!'
    OR lower(coalesce(p."numeroCarteirinha", '')) LIKE ${padrao} ESCAPE '!'
    ${porNumero})`;
}

// Os filtros da lista (cada um só entra se veio no endereço)
function condicaoDeFiltros(query) {
  const partes = [];
  // Perfil: um dos 3, ou "SEM" = a IA ainda não descobriu quem é
  if (query.perfil === "SEM") partes.push(Prisma.sql`AND c."tipo" IS NULL`);
  else if (PERFIS.includes(query.perfil)) partes.push(Prisma.sql`AND c."tipo"::text = ${query.perfil}`);
  // Plano: algum paciente do contato tem esse plano (sem diferenciar maiúsculas nem espaços nas pontas)
  const plano = String(query.plano ?? "").trim().slice(0, 80);
  if (plano) {
    partes.push(Prisma.sql`AND EXISTS (
      SELECT 1 FROM "Vinculo" vp JOIN "Paciente" pp ON pp."id" = vp."pacienteId"
       WHERE vp."contatoId" = c."id" AND lower(trim(pp."plano")) = lower(${plano}))`);
  }
  // Sem paciente cadastrado: fichas incompletas, para a equipe completar
  if (query.semPaciente === "1") {
    partes.push(Prisma.sql`AND NOT EXISTS (SELECT 1 FROM "Vinculo" vs WHERE vs."contatoId" = c."id")`);
  }
  return partes.length ? Prisma.join(partes, " ") : Prisma.empty;
}

// ---------- Planos (para o filtro) ----------
// Os planos que aparecem no cadastro, sem repetir ("Unimed" e "unimed " contam como um só).
// Vem ANTES da rota "/:id": senão o Express acharia que "planos" é um id.
rotasFichaContatos.get("/planos", async (_req, res) => {
  const linhas = await prisma.$queryRaw`
    SELECT MIN(trim("plano")) AS "plano"
      FROM "Paciente"
     WHERE trim(coalesce("plano", '')) <> ''
     GROUP BY lower(trim("plano"))
     ORDER BY 1`;
  res.json(linhas.map((l) => l.plano));
});

rotasFichaContatos.get("/", async (req, res) => {
  const busca = String(req.query.busca ?? "").trim().slice(0, 100);
  // LEFT JOIN nos pacientes: contato sem paciente também aparece (a busca por nome do paciente
  // só acha quem tem). Pode repetir linhas (um contato com 2 pacientes): o GROUP BY junta.
  const deOnde = Prisma.sql`
      FROM "Contato" c
      JOIN "Atendimento" a ON a."contatoId" = c."id"
      LEFT JOIN "Vinculo" v ON v."contatoId" = c."id"
      LEFT JOIN "Paciente" p ON p."id" = v."pacienteId"
     WHERE TRUE ${condicaoDeBusca(busca)} ${condicaoDeFiltros(req.query)}`;

  const [{ total }] = await prisma.$queryRaw`SELECT COUNT(DISTINCT c."id")::int AS total ${deOnde}`;
  const { pagina, totalPaginas, skip, take } = calcularPagina(req.query.pagina, total, POR_PAGINA);
  // Uma linha por contato: quando foi a última conversa e quantas são (contando cada conversa 1 vez)
  const linhas = await prisma.$queryRaw`
    SELECT c."id", MAX(a."criadoEm") AS "ultimaConversa", COUNT(DISTINCT a."id")::int AS "conversas"
    ${deOnde}
     GROUP BY c."id"
     ORDER BY "ultimaConversa" DESC, c."id" DESC
     LIMIT ${take} OFFSET ${skip}`;

  // Agora os detalhes (nome, pacientes...) só dos contatos desta página, pelo Prisma
  const contatos = await prisma.contato.findMany({
    where: { id: { in: linhas.map((l) => l.id) } },
    include: { vinculos: { include: { paciente: { select: { nome: true, sugestoesIA: true } } } } },
  });
  const porId = new Map(contatos.map((c) => [c.id, c]));

  if (busca && pagina === 1) await registrar(req.atendente.id, "buscou_contatos", { detalhe: `${total} resultado(s)` });
  res.json({
    itens: linhas.map((l) => {
      const c = porId.get(l.id);
      return {
        id: c.id,
        nome: c.nome,
        nomePerfil: c.nomePerfil,
        telefone: c.telefone,
        perfil: c.tipo,
        foto: fotoDoContato(c),
        pacientes: c.vinculos.map((v) => v.paciente.nome).sort((x, y) => x.localeCompare(y, "pt-BR")),
        temObservacoes: Boolean(c.observacoes), // a lista mostra um 📝
        // A IA deixou alguma sugestão esperando a equipe (no contato ou num paciente)? A lista mostra 💡
        temSugestoes: Boolean(c.sugestoesIA || c.vinculos.some((v) => v.paciente.sugestoesIA)),
        ultimaConversa: l.ultimaConversa,
        conversas: l.conversas,
      };
    }),
    pagina,
    totalPaginas,
    total,
  });
});

// ---------- Ficha ----------
// Os campos do que a IA anotou que servem para cadastrar um paciente (o resto fica de fora)
function anotacoesDoPaciente(dados) {
  if (!dados) return null;
  const campos = {
    nome: dados.nomePaciente || null,
    cpf: dados.cpf || null,
    numeroCarteirinha: dados.carteirinha || null,
    plano: dados.plano || null,
    dataNascimento: dados.dataNascimento || null,
    endereco: dados.endereco || null,
    parentesco: dados.parentesco || null,
  };
  return Object.values(campos).some(Boolean) ? campos : null;
}

// ---------- Controle dos dados da IA: nomes de campo ----------
// No banco o perfil se chama "tipo"; na página, "perfil". Os outros têm o mesmo nome.
const DO_BANCO = { tipo: "perfil" };
const DA_PAGINA = { perfil: "tipo" };
const paraPagina = (campo) => DO_BANCO[campo] ?? campo;
const paraBanco = (campo) => DA_PAGINA[campo] ?? campo;

// As sugestões no formato da página: { campo: { valor, em } } (datas em "DD/MM/AAAA")
function sugestoesParaPagina(registro) {
  const saida = {};
  for (const [campo, s] of Object.entries(registro.sugestoesIA ?? {})) {
    const valor = campo === "dataNascimento" ? dataParaTexto(new Date(s.valor)) : s.valor;
    saida[paraPagina(campo)] = { valor, em: s.em };
  }
  return saida;
}

// O pedaço da ficha que diz o que está "a conferir" e quais sugestões a IA deixou
export function controleParaPagina(registro, campos) {
  return {
    aConferir: camposAConferir(registro, campos).map(paraPagina),
    sugestoes: sugestoesParaPagina(registro),
  };
}

rotasFichaContatos.get("/:id", async (req, res) => {
  const contato = await buscarContato(req, {
    vinculos: { include: { paciente: true } },
    atendimentos: {
      include: { atendente: { select: { nome: true } }, setor: { select: { nome: true } } },
      orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
    },
  });
  if (!contato) return res.status(404).json({ erro: "Contato não encontrado." });

  await registrar(req.atendente.id, "abriu_contato", { detalhe: `contato ${contato.id}` }); // LGPD: quem viu

  const conversas = contato.atendimentos;
  // Pode editar? (a página esconde os botões; o servidor confere de novo em cada edição)
  const podeEditar = req.atendente.admin || conversas.some((a) => req.atendente.setores.includes(a.setorId));
  res.json({
    podeEditar,
    contato: {
      id: contato.id,
      nome: contato.nome,
      nomePerfil: contato.nomePerfil,
      telefone: contato.telefone,
      perfil: contato.tipo,
      foto: fotoDoContato(contato),
      criadoEm: contato.criadoEm,
      observacoes: contato.observacoes,
      ...controleParaPagina(contato, CAMPOS_CONTATO),
    },
    pacientes: contato.vinculos
      .map(({ paciente: p, parentesco }) => ({
        id: p.id,
        nome: p.nome,
        cpf: p.cpf,
        numeroCarteirinha: p.numeroCarteirinha,
        plano: p.plano,
        dataNascimento: dataParaTexto(p.dataNascimento),
        endereco: p.endereco,
        parentesco,
        ...controleParaPagina(p, CAMPOS_PACIENTE),
      }))
      .sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR")),
    // O que a IA anotou na conversa mais recente: a página usa para PREENCHER o formulário
    // "Adicionar paciente" (ex.: a triagem não terminou e o paciente ainda não foi cadastrado)
    anotadoPelaIA: anotacoesDoPaciente(conversas.find((a) => a.dadosColetados)?.dadosColetados),
    conversas: conversas.map((a) => ({
      id: a.id,
      status: a.status,
      urgente: a.urgente,
      criadoEm: a.criadoEm,
      fechadoEm: a.fechadoEm,
      setor: a.setor.nome,
      atendente: a.atendente?.nome ?? null, // null = só a IA
      triagem: a.triagem,
      resumoIA: a.resumoIA,
      // As rotas de conversa só abrem as dos MEUS setores (todos veem o histórico inteiro,
      // mas só abrem as dos seus setores: o botão "Abrir" some nas outras)
      podeAbrir: req.atendente.setores.includes(a.setorId),
    })),
  });
});

// ---------- Conferir o que a atendente digitou ----------
// Texto: tira espaços das pontas; vazio vira null (apaga o campo). Limite de tamanho para
// ninguém colar um livro num campo.
export function texto(valor, maximo = 200) {
  if (valor === undefined) return undefined; // não veio = não mexe
  const limpo = String(valor ?? "").trim().slice(0, maximo);
  return limpo || null;
}

// Lê os campos do paciente do corpo do pedido. Devolve { campos } ou { erro }.
// Só entram os campos que vieram (PATCH parcial): o que não veio fica como estava.
export function lerPaciente(corpo, { exigirNome }) {
  const campos = {};
  const nome = texto(corpo.nome, 120);
  if (nome !== undefined) campos.nome = nome;
  if ((exigirNome || nome !== undefined) && !nome) return { erro: "O nome do paciente é obrigatório." };

  if (corpo.cpf !== undefined) {
    const cpf = String(corpo.cpf ?? "").replace(/\D/g, ""); // só os números ("123.456..." → "123456...")
    if (cpf && cpf.length !== 11) return { erro: "O CPF precisa ter 11 números." };
    campos.cpf = cpf || null;
  }
  if (corpo.dataNascimento !== undefined) {
    const valor = String(corpo.dataNascimento ?? "").trim();
    const data = valor ? converterData(valor) : null; // "05/03/1950" → data; inválida → null
    if (valor && (!data || data > new Date())) return { erro: "Data de nascimento inválida (use DD/MM/AAAA)." };
    campos.dataNascimento = data;
  }
  for (const [chave, maximo] of [["numeroCarteirinha", 60], ["plano", 80], ["endereco", 300]]) {
    const valor = texto(corpo[chave], maximo);
    if (valor !== undefined) campos[chave] = valor;
  }
  return { campos };
}

// O nome dos campos para o registro de acesso ("nome, CPF"): nunca os valores
const NOMES_CAMPOS = {
  nome: "nome", tipo: "perfil", observacoes: "observações", cpf: "CPF", numeroCarteirinha: "carteirinha",
  plano: "plano", dataNascimento: "nascimento", endereco: "endereço", parentesco: "parentesco",
  dose: "dose", comoUsar: "como usar", observacao: "observação", situacao: "situação",
};
export const listaDeCampos = (chaves) => chaves.map((c) => NOMES_CAMPOS[c] ?? c).join(", ");

// P2002 = o banco recusou porque esse CPF já é de OUTRO paciente (o CPF é único)
export function cpfRepetido(erro) {
  return erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002";
}
export const ERRO_CPF_REPETIDO = "Este CPF já está no cadastro de outro paciente.";

// ---------- Editar o contato ----------
rotasFichaContatos.patch("/:id", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  const corpo = req.body ?? {};
  const data = {};
  const nome = texto(corpo.nome, 120);
  if (nome !== undefined) data.nome = nome;
  if (corpo.perfil !== undefined) {
    if (corpo.perfil !== null && corpo.perfil !== "" && !PERFIS.includes(corpo.perfil)) {
      return res.status(400).json({ erro: "Perfil inválido." });
    }
    data.tipo = corpo.perfil || null;
  }
  const observacoes = texto(corpo.observacoes, 2000); // até umas 2 telas de texto
  if (observacoes !== undefined) data.observacoes = observacoes;
  if (!Object.keys(data).length) return res.status(400).json({ erro: "Nada para salvar." });
  // O telefone NÃO se edita: é por ele que o sistema reconhece quem está escrevendo.
  // Nome e perfil editados à mão viram "conferidos": a IA não troca mais (dados-ia.js).
  const editadosDaIA = Object.keys(data).filter((c) => CAMPOS_CONTATO.includes(c));
  await prisma.contato.update({ where: { id: contato.id }, data: { ...data, ...controleAoEditar(contato, editadosDaIA) } });
  await registrar(req.atendente.id, "editou_contato", { detalhe: `contato ${contato.id}: ${listaDeCampos(Object.keys(data))}` });
  res.json({ ok: true });
});

// ---------- Cadastrar um paciente no contato ----------
rotasFichaContatos.post("/:id/pacientes", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  const corpo = req.body ?? {};
  const { campos, erro } = lerPaciente(corpo, { exigirNome: true });
  if (erro) return res.status(400).json({ erro });
  const parentesco = texto(corpo.parentesco, 60) ?? null;

  try {
    // Tudo junto (transação): ou cria o paciente E a ligação, ou nada
    const paciente = await prisma.$transaction(async (tx) => {
      // Cadastrado pela atendente: tudo já nasce conferido
      const novo = await tx.paciente.create({ data: { ...campos, conferidos: Object.keys(campos) } });
      await tx.vinculo.create({ data: { contatoId: contato.id, pacienteId: novo.id, parentesco } });
      return novo;
    });
    await registrar(req.atendente.id, "cadastrou_paciente", { detalhe: `contato ${contato.id}, paciente ${paciente.id}` });
    res.status(201).json({ id: paciente.id });
  } catch (e) {
    if (cpfRepetido(e)) return res.status(409).json({ erro: ERRO_CPF_REPETIDO });
    throw e;
  }
});

// ---------- Corrigir um paciente do contato ----------
// Só pacientes LIGADOS a este contato (senão daria para editar qualquer paciente pelo id).
rotasFichaContatos.patch("/:id/pacientes/:pacienteId", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  const chave = { contatoId_pacienteId: { contatoId: contato.id, pacienteId: Number(req.params.pacienteId) } };
  const vinculo = await prisma.vinculo.findUnique({ where: chave });
  if (!vinculo) return res.status(404).json({ erro: "Paciente não encontrado neste contato." });

  const corpo = req.body ?? {};
  const { campos, erro } = lerPaciente(corpo, { exigirNome: false });
  if (erro) return res.status(400).json({ erro });
  const parentesco = texto(corpo.parentesco, 60);
  const mudou = [...Object.keys(campos), ...(parentesco !== undefined ? ["parentesco"] : [])];
  if (!mudou.length) return res.status(400).json({ erro: "Nada para salvar." });

  try {
    await prisma.$transaction(async (tx) => {
      if (Object.keys(campos).length) {
        // Os campos editados à mão viram "conferidos" (a IA não troca mais) e perdem a sugestão
        const atual = await tx.paciente.findUnique({ where: { id: vinculo.pacienteId } });
        await tx.paciente.update({
          where: { id: vinculo.pacienteId },
          data: { ...campos, ...controleAoEditar(atual, Object.keys(campos)) },
        });
      }
      // O parentesco fica na LIGAÇÃO (é "filha" para este contato, não para todos)
      if (parentesco !== undefined) await tx.vinculo.update({ where: chave, data: { parentesco } });
    });
  } catch (e) {
    if (cpfRepetido(e)) return res.status(409).json({ erro: ERRO_CPF_REPETIDO });
    throw e;
  }
  await registrar(req.atendente.id, "editou_paciente", {
    detalhe: `contato ${contato.id}, paciente ${vinculo.pacienteId}: ${listaDeCampos(mudou)}`,
  });
  res.json({ ok: true });
});

// ============================================================
// Conferir (✓) e sugestões da IA (Usar / Ignorar)
// ============================================================
// Os dois tipos de registro (contato e paciente) usam as mesmas funções; muda só a tabela.

// O paciente do contato (só os LIGADOS a ele), ou null com 404 já respondido
async function pacienteDoContato(req, res, contato) {
  const vinculo = await prisma.vinculo.findUnique({
    where: { contatoId_pacienteId: { contatoId: contato.id, pacienteId: Number(req.params.pacienteId) } },
    include: { paciente: true },
  });
  if (!vinculo) res.status(404).json({ erro: "Paciente não encontrado neste contato." });
  return vinculo?.paciente ?? null;
}

// ✓ Conferir: os campos pedidos (ou todos os "a conferir") entram em conferidos
export async function conferir(req, res, { tabela, registro, campos, acao, detalhe }) {
  const pedidos = Array.isArray(req.body?.campos) ? req.body.campos.map(paraBanco) : null;
  const alvo = (pedidos ?? camposAConferir(registro, campos)).filter((c) => campos.includes(c));
  if (!alvo.length) return res.status(400).json({ erro: "Nada para conferir." });
  const conferidos = [...new Set([...(registro.conferidos ?? []), ...alvo])];
  await prisma[tabela].update({ where: { id: registro.id }, data: { conferidos } });
  await registrar(req.atendente.id, acao, { detalhe: `${detalhe}: ${listaDeCampos(alvo)}` });
  res.json({ ok: true });
}

// Usar ou Ignorar a sugestão de um campo. Usar = troca o valor e o campo vira conferido.
export async function decidirSugestao(req, res, { tabela, registro, campos, detalhe }) {
  const campo = paraBanco(req.params.campo);
  const sugestao = registro.sugestoesIA?.[campo];
  if (!campos.includes(campo) || !sugestao) return res.status(404).json({ erro: "Sugestão não encontrada." });
  const usar = req.body?.usar === true;
  const valor = campo === "dataNascimento" ? new Date(sugestao.valor) : sugestao.valor;
  const controle = controleAoEditar(registro, [campo]); // tira a sugestão (e, se usar, marca conferido)
  const data = usar
    ? { [campo]: valor, ...controle }
    : { sugestoesIA: controle.sugestoesIA }; // ignorar: só some a sugestão (o campo continua como estava)
  try {
    await prisma[tabela].update({ where: { id: registro.id }, data });
  } catch (e) {
    if (cpfRepetido(e)) return res.status(409).json({ erro: ERRO_CPF_REPETIDO });
    throw e;
  }
  await registrar(req.atendente.id, usar ? "usou_sugestao_ia" : "ignorou_sugestao_ia", {
    detalhe: `${detalhe}: ${listaDeCampos([campo])}`,
  });
  res.json({ ok: true });
}

rotasFichaContatos.post("/:id/conferir", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  await conferir(req, res, { tabela: "contato", registro: contato, campos: CAMPOS_CONTATO, acao: "conferiu_dados", detalhe: `contato ${contato.id}` });
});

rotasFichaContatos.post("/:id/sugestoes/:campo", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  await decidirSugestao(req, res, { tabela: "contato", registro: contato, campos: CAMPOS_CONTATO, detalhe: `contato ${contato.id}` });
});

rotasFichaContatos.post("/:id/pacientes/:pacienteId/conferir", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  const paciente = await pacienteDoContato(req, res, contato);
  if (!paciente) return;
  await conferir(req, res, {
    tabela: "paciente", registro: paciente, campos: CAMPOS_PACIENTE, acao: "conferiu_dados",
    detalhe: `contato ${contato.id}, paciente ${paciente.id}`,
  });
});

rotasFichaContatos.post("/:id/pacientes/:pacienteId/sugestoes/:campo", async (req, res) => {
  const contato = await buscarContatoEditavel(req, res);
  if (!contato) return;
  const paciente = await pacienteDoContato(req, res, contato);
  if (!paciente) return;
  await decidirSugestao(req, res, {
    tabela: "paciente", registro: paciente, campos: CAMPOS_PACIENTE,
    detalhe: `contato ${contato.id}, paciente ${paciente.id}`,
  });
});
