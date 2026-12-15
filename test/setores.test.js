// ============================================================
// setores.test.js — vários setores e TRANSFERÊNCIA entre eles.
//
// O que precisa ser verdade:
//   - cada setor só vê as próprias conversas
//   - transferir tira a conversa de um setor e põe na FILA do outro
//   - o contato recebe um aviso, e o motivo fica só como nota interna
//   - depois de transferir, a mensagem nova do contato cai na MESMA conversa
//     (porque ele continua escrevendo para o mesmo número)
//   - só pode transferir quem tem direito (regras na rota)
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prepararBanco, ligarServidor, pedido, entrar, prisma, SENHA } from "./ajuda.js";

let url, fechar, central, financeiro;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});

// Banco limpo + um 2º setor (Financeiro) com a atendente "roberto"
beforeEach(async () => {
  central = await prepararBanco(); // "Setor de Teste": juliana (admin) e fernanda
  financeiro = await prisma.setor.create({
    data: { nome: "Financeiro", telefoneWhatsapp: "15550000002", whatsappPhoneNumberId: "888" },
  });
  await prisma.atendente.create({
    data: {
      nome: "Roberto",
      usuario: "roberto",
      senhaHash: await bcrypt.hash(SENHA, 4),
      setorId: financeiro.id,
    },
  });
});

// O contato escreve pelo simulador para o número da Central.
// Pedir "atendente" manda a conversa direto para a fila (AGUARDANDO), sem depender da IA.
async function conversaNaFila(cookie, telefone = "5511955550001") {
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie,
    corpo: { telefone, texto: "Quero falar com uma atendente sobre o boleto", nome: "Maria", setorId: central.id },
  });
  return prisma.atendimento.findFirst({ where: { contato: { telefone } } });
}

function transferir(cookie, id, corpo) {
  return pedido(url, `/api/atendimentos/${id}/transferir`, { metodo: "PATCH", cookie, corpo });
}

test("SETORES: a lista para transferir traz todos os setores e marca o meu", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, "/api/atendimentos/setores", { cookie: juliana });
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.dados.map((s) => [s.nome, s.meu]),
    [["Setor de Teste", true], ["Financeiro", false]]
  );
});

test("TRANSFERIR: da fila da Central para a fila do Financeiro", async () => {
  const fernanda = await entrar(url, "fernanda");
  const roberto = await entrar(url, "roberto");
  const a = await conversaNaFila(fernanda);
  assert.equal(a.status, "AGUARDANDO");

  // Antes: o Financeiro não enxerga a conversa
  assert.equal((await pedido(url, `/api/atendimentos/${a.id}`, { cookie: roberto })).status, 404);

  const r = await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "Assunto de boleto" });
  assert.equal(r.status, 200);

  const depois = await prisma.atendimento.findUnique({
    where: { id: a.id },
    include: { mensagens: { orderBy: { id: "asc" } } },
  });
  assert.equal(depois.setorId, financeiro.id); // quem cuida mudou
  assert.equal(depois.setorEntradaId, central.id); // o número de entrada NÃO muda
  assert.equal(depois.status, "AGUARDANDO");
  assert.equal(depois.atendenteId, null);

  // Nota interna com o motivo + aviso para o contato SEM o motivo
  const nota = depois.mensagens.find((m) => m.remetente === "SISTEMA");
  assert.match(nota.texto, /Fernanda transferiu de Setor de Teste para Financeiro\. Motivo: Assunto de boleto/);
  const aviso = depois.mensagens.at(-1);
  assert.equal(aviso.remetente, "IA");
  assert.match(aviso.texto, /encaminhada para o setor \*Financeiro\*/);
  assert.doesNotMatch(aviso.texto, /boleto/);

  // Agora: a Central não vê mais, o Financeiro vê na fila
  assert.equal((await pedido(url, `/api/atendimentos/${a.id}`, { cookie: fernanda })).status, 404);
  const fila = await pedido(url, "/api/atendimentos?status=AGUARDANDO", { cookie: roberto });
  assert.deepEqual(fila.dados.map((x) => x.id), [a.id]);

  // E fica no registro de acesso (LGPD)
  const registro = await prisma.registroAcesso.findFirst({ where: { acao: "transferiu" } });
  assert.equal(registro.detalhe, "Setor de Teste → Financeiro");
});

test("TRANSFERIR: mensagem nova do contato cai na MESMA conversa (agora no Financeiro)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await transferir(fernanda, a.id, { setorId: financeiro.id });

  // O contato continua escrevendo para o número da Central
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { telefone: "5511955550001", texto: "Alguém aí?", setorId: central.id },
  });

  assert.equal(await prisma.atendimento.count(), 1); // não abriu outra conversa
  const ultima = await prisma.mensagem.findFirst({
    where: { atendimentoId: a.id, remetente: "CONTATO" },
    orderBy: { id: "desc" },
  });
  assert.equal(ultima.texto, "Alguém aí?");
  // Ela está na fila do Financeiro: recebe o aviso automático "Recebi sua mensagem 👍"
  const resposta = await prisma.mensagem.findFirst({ where: { atendimentoId: a.id }, orderBy: { id: "desc" } });
  assert.equal(resposta.remetente, "IA");
  assert.match(resposta.texto, /^Recebi sua mensagem/);
});

test("TRANSFERIR: o simulador (celular do contato) não mostra a nota interna", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "segredo interno" });

  const r = await pedido(url, `/api/simulador/conversa?telefone=5511955550001&setorId=${central.id}`, {
    cookie: fernanda,
  });
  assert.ok(r.dados.length > 0);
  assert.ok(r.dados.every((m) => m.remetente !== "SISTEMA"));
  assert.ok(r.dados.every((m) => !m.texto.includes("segredo interno")));
});

test("TRANSFERIR: em atendimento, só quem assumiu (ou admin) pode transferir", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana"); // admin
  const a = await conversaNaFila(fernanda);
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });

  // Outra atendente que não é admin: crio uma 3ª pessoa na Central
  await prisma.atendente.create({
    data: { nome: "Carla", usuario: "carla", senhaHash: await bcrypt.hash(SENHA, 4), setorId: central.id },
  });
  const carla = await entrar(url, "carla");
  assert.equal((await transferir(carla, a.id, { setorId: financeiro.id })).status, 409);

  // A admin pode
  assert.equal((await transferir(juliana, a.id, { setorId: financeiro.id })).status, 200);
});

test("TRANSFERIR: conversa ainda com a IA não pode ser transferida", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda);
  await prisma.atendimento.update({ where: { id: a.id }, data: { status: "IA_ATENDENDO" } });
  assert.equal((await transferir(fernanda, a.id, { setorId: financeiro.id })).status, 409);
});

test("TRANSFERIR: pedidos inválidos são recusados", async () => {
  const fernanda = await entrar(url, "fernanda");
  const roberto = await entrar(url, "roberto");
  const a = await conversaNaFila(fernanda);

  // Sem setor, setor que não existe, o próprio setor, motivo gigante
  assert.equal((await transferir(fernanda, a.id, {})).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: 9999 })).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: central.id })).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: financeiro.id, motivo: "x".repeat(501) })).status, 400);

  // Atendente de OUTRO setor não consegue nem ver (404), muito menos transferir
  assert.equal((await transferir(roberto, a.id, { setorId: financeiro.id })).status, 404);

  // Nada mudou
  const igual = await prisma.atendimento.findUnique({ where: { id: a.id } });
  assert.equal(igual.setorId, central.id);
});

test("TRANSFERIR PARA ATENDENTE: vai direto para o Atendendo dela (mesmo setor ou outro)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  const roberto = await prisma.atendente.findUnique({ where: { usuario: "roberto" } });

  // A lista do menu: só ativas, sem eu mesma
  const lista = await pedido(url, "/api/atendimentos/atendentes", { cookie: fernanda });
  assert.deepEqual(lista.dados.map((p) => p.nome), ["Juliana", "Roberto"]);

  // Para uma colega do MESMO setor: fica no setor, em atendimento com ela, sem aviso ao contato
  const a = await conversaNaFila(fernanda, "5511955550101");
  const enviadasAntes = await prisma.mensagem.count({ where: { atendimentoId: a.id, remetente: "IA" } });
  const r = await transferir(fernanda, a.id, { setorId: central.id, atendenteId: juliana.id, motivo: "Ela conhece o caso" });
  assert.equal(r.status, 200);
  let depois = await prisma.atendimento.findUnique({ where: { id: a.id } });
  assert.equal(depois.status, "EM_ATENDIMENTO");
  assert.equal(depois.atendenteId, juliana.id);
  assert.equal(depois.setorId, central.id);
  assert.equal(await prisma.mensagem.count({ where: { atendimentoId: a.id, remetente: "IA" } }), enviadasAntes);
  const nota = await prisma.mensagem.findFirst({ where: { atendimentoId: a.id, remetente: "SISTEMA" } });
  assert.match(nota.texto, /Fernanda passou a conversa para Juliana\. Motivo: Ela conhece o caso/);

  // Para uma atendente de OUTRO setor: muda de setor e já fica com ela
  const b = await conversaNaFila(fernanda, "5511955550102");
  assert.equal((await transferir(fernanda, b.id, { setorId: financeiro.id, atendenteId: roberto.id })).status, 200);
  depois = await prisma.atendimento.findUnique({ where: { id: b.id } });
  assert.deepEqual([depois.status, depois.setorId, depois.atendenteId], ["EM_ATENDIMENTO", financeiro.id, roberto.id]);
  const registro = await prisma.registroAcesso.findFirst({ where: { atendimentoId: b.id, acao: "transferiu" } });
  assert.match(registro.detalhe, /\(Roberto\)$/);
});

test("TRANSFERIR PARA ATENDENTE: desativada, de outro setor ou eu mesma são recusadas", async () => {
  const fernanda = await entrar(url, "fernanda");
  const eu = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  const juliana = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  const roberto = await prisma.atendente.findUnique({ where: { usuario: "roberto" } });
  const a = await conversaNaFila(fernanda, "5511955550103");

  // Roberto é do Financeiro: não pode receber "no setor Central"
  assert.equal((await transferir(fernanda, a.id, { setorId: central.id, atendenteId: roberto.id })).status, 400);
  assert.equal((await transferir(fernanda, a.id, { setorId: central.id, atendenteId: eu.id })).status, 400);
  // Desativada: some do menu e é recusada
  await prisma.atendente.update({ where: { id: juliana.id }, data: { ativo: false } });
  const lista = await pedido(url, "/api/atendimentos/atendentes", { cookie: fernanda });
  assert.ok(!lista.dados.some((p) => p.id === juliana.id));
  assert.equal((await transferir(fernanda, a.id, { setorId: central.id, atendenteId: juliana.id })).status, 400);

  // Nada mudou
  const igual = await prisma.atendimento.findUnique({ where: { id: a.id } });
  assert.deepEqual([igual.status, igual.atendenteId], ["AGUARDANDO", null]);
});

test("SETORES: o mesmo contato escrevendo para 2 números diferentes = 2 conversas", async () => {
  const fernanda = await entrar(url, "fernanda");
  await conversaNaFila(fernanda);
  await pedido(url, "/api/simulador/mensagem", {
    metodo: "POST",
    cookie: fernanda,
    corpo: { telefone: "5511955550001", texto: "oi", setorId: financeiro.id },
  });
  const conversas = await prisma.atendimento.findMany({ orderBy: { id: "asc" } });
  assert.deepEqual(
    conversas.map((c) => [c.setorId, c.setorEntradaId]),
    [[central.id, central.id], [financeiro.id, financeiro.id]]
  );
});

// ============================================================
// ADMIN: cadastro de setores e contas em qualquer setor
// ============================================================

test("ADMIN SETORES: atendente comum não acessa o cadastro de setores (403)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, "/api/admin/setores", { cookie: fernanda });
  assert.equal(r.status, 403);
});

test("ADMIN SETORES: cria setor (limpa o número) e recusa nome/número repetido ou inválido", async () => {
  const juliana = await entrar(url, "juliana");
  const criar = (corpo) => pedido(url, "/api/admin/setores", { metodo: "POST", cookie: juliana, corpo });

  const ok = await criar({ nome: "Enfermagem", telefoneWhatsapp: "+55 (11) 98888-7777", whatsappPhoneNumberId: "" });
  assert.equal(ok.status, 201);
  assert.equal(ok.dados.telefoneWhatsapp, "5511988887777"); // só os números
  assert.equal(ok.dados.whatsappPhoneNumberId, null); // vazio = não ligado

  assert.equal((await criar({ nome: "enfermagem", telefoneWhatsapp: "5511900000000" })).status, 409); // nome repetido
  assert.equal((await criar({ nome: "Outro", telefoneWhatsapp: "5511988887777" })).status, 409); // número repetido
  assert.equal((await criar({ nome: "Outro", telefoneWhatsapp: "1234" })).status, 400); // número curto
  assert.equal((await criar({ nome: "", telefoneWhatsapp: "5511900000000" })).status, 400); // sem nome

  const lista = await pedido(url, "/api/admin/setores", { cookie: juliana });
  assert.deepEqual(lista.dados.map((s) => s.nome), ["Setor de Teste", "Financeiro", "Enfermagem"]);
  assert.equal(lista.dados[1].atendentesAtivas, 1); // o roberto
});

test("ADMIN SETORES: editar muda só o que veio; ID da Meta não pode ser de outro setor", async () => {
  const juliana = await entrar(url, "juliana");
  const editar = (id, corpo) =>
    pedido(url, `/api/admin/setores/${id}`, { metodo: "PATCH", cookie: juliana, corpo });

  const r = await editar(financeiro.id, { nome: "Financeiro e Faturamento" });
  assert.equal(r.status, 200);
  assert.equal(r.dados.nome, "Financeiro e Faturamento");
  assert.equal(r.dados.telefoneWhatsapp, "15550000002"); // não mudou

  // "999" já é o ID da Meta do Setor de Teste
  assert.equal((await editar(financeiro.id, { whatsappPhoneNumberId: "999" })).status, 409);
  // Salvar o próprio nome de novo não é "repetido"
  assert.equal((await editar(financeiro.id, { nome: "Financeiro e Faturamento" })).status, 200);
  assert.equal((await editar(9999, { nome: "X" })).status, 404);
});

test("ADMIN CONTAS: cria conta em outro setor e a lista mostra todos os setores", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, "/api/admin/atendentes", {
    metodo: "POST",
    cookie: juliana,
    corpo: { nome: "Bia", usuario: "bia", senha: "provisoria-123", setorId: financeiro.id },
  });
  assert.equal(r.status, 201);
  assert.equal(r.dados.setor, "Financeiro");

  const lista = await pedido(url, "/api/admin/atendentes", { cookie: juliana });
  assert.deepEqual(
    lista.dados.itens.map((a) => [a.usuario, a.setor]),
    [["fernanda", "Setor de Teste"], ["juliana", "Setor de Teste"], ["bia", "Financeiro"], ["roberto", "Financeiro"]]
  );

  // Setor que não existe: recusado
  const ruim = await pedido(url, "/api/admin/atendentes", {
    metodo: "POST",
    cookie: juliana,
    corpo: { nome: "Zé", usuario: "ze", senha: "provisoria-123", setorId: 9999 },
  });
  assert.equal(ruim.status, 400);
});

test("ADMIN CONTAS: mudar de setor derruba o login; bloqueado se ela está atendendo alguém", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const fernandaId = (await prisma.atendente.findUnique({ where: { usuario: "fernanda" } })).id;
  const mudar = () =>
    pedido(url, `/api/admin/atendentes/${fernandaId}`, {
      metodo: "PATCH",
      cookie: juliana,
      corpo: { setorId: financeiro.id },
    });

  // Fernanda assume uma conversa → não pode mudar de setor agora
  const a = await conversaNaFila(fernanda);
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const bloqueado = await mudar();
  assert.equal(bloqueado.status, 409);
  assert.match(bloqueado.dados.erro, /Devolva ou encerre/);

  // Devolve → agora pode
  await pedido(url, `/api/atendimentos/${a.id}/devolver`, { metodo: "PATCH", cookie: fernanda });
  assert.equal((await mudar()).status, 200);

  // O login antigo caiu; o novo já é do Financeiro e não vê a conversa da Central
  assert.equal((await pedido(url, "/api/eu", { cookie: fernanda })).status, 401);
  const nova = await entrar(url, "fernanda");
  assert.equal((await pedido(url, "/api/eu", { cookie: nova })).dados.setor, "Financeiro");
  assert.equal((await pedido(url, `/api/atendimentos/${a.id}`, { cookie: nova })).status, 404);
});

test("ADMIN CONTAS: a lista vem em páginas de 10, sem repetir nem pular ninguém", async () => {
  const juliana = await entrar(url, "juliana");
  // Já existem 3 (juliana, fernanda, roberto): criamos mais 20 = 23 no total = 3 páginas
  const senhaHash = await bcrypt.hash(SENHA, 4);
  await prisma.atendente.createMany({
    data: Array.from({ length: 20 }, (_, i) => ({
      nome: "Pessoa", // nomes IGUAIS de propósito: testa o desempate pelo id
      usuario: `pessoa${i}`,
      senhaHash,
      setorId: central.id,
    })),
  });

  const pagina = (n) => pedido(url, `/api/admin/atendentes?pagina=${n}`, { cookie: juliana });
  const p1 = await pagina(1);
  assert.equal(p1.dados.itens.length, 10);
  assert.equal(p1.dados.total, 23);
  assert.equal(p1.dados.totalPaginas, 3);
  const p3 = await pagina(3);
  assert.equal(p3.dados.itens.length, 3);

  // Juntando as 3 páginas: 23 pessoas diferentes (ninguém repetido, ninguém faltando)
  const todos = [...p1.dados.itens, ...(await pagina(2)).dados.itens, ...p3.dados.itens];
  assert.equal(new Set(todos.map((a) => a.id)).size, 23);

  // Página que não existe (99, -1, "abc"): volta para a última ou a primeira, sem erro
  assert.equal((await pagina(99)).dados.pagina, 3);
  assert.equal((await pagina(-1)).dados.pagina, 1);
  assert.equal((await pagina("abc")).dados.pagina, 1);
});

test("REGISTRO (LGPD): vem em páginas de 20 e conta só as ações do meu setor", async () => {
  const juliana = await entrar(url, "juliana"); // gera 1 registro "login" (Setor de Teste)
  const fernandaId = (await prisma.atendente.findUnique({ where: { usuario: "fernanda" } })).id;
  const robertoId = (await prisma.atendente.findUnique({ where: { usuario: "roberto" } })).id;
  // +24 ações da Fernanda (meu setor) e 5 do Roberto (Financeiro: NÃO entram na conta)
  await prisma.registroAcesso.createMany({
    data: [
      ...Array.from({ length: 24 }, (_, i) => ({ atendenteId: fernandaId, acao: "abriu_conversa", detalhe: `n${i}` })),
      ...Array.from({ length: 5 }, () => ({ atendenteId: robertoId, acao: "abriu_conversa" })),
    ],
  });

  const pagina = (n) => pedido(url, `/api/admin/registros?pagina=${n}`, { cookie: juliana });
  const p1 = await pagina(1);
  assert.equal(p1.dados.total, 25); // 1 login + 24 da Fernanda
  assert.equal(p1.dados.totalPaginas, 2);
  assert.equal(p1.dados.itens.length, 20);
  assert.equal(p1.dados.itens[0].detalhe, "n23"); // a mais recente primeiro
  assert.ok(p1.dados.itens.every((r) => r.quem !== "Roberto"));

  const p2 = await pagina(2);
  assert.equal(p2.dados.itens.length, 5);
  assert.equal(p2.dados.itens.at(-1).acao, "login"); // a mais antiga por último
});

test("ABAS: 'Só as minhas' em Atendendo e a Busca acha abertas e resolvidas", async () => {
  const fernanda = await entrar(url, "fernanda");
  const juliana = await entrar(url, "juliana");
  const minha = await conversaNaFila(fernanda, "5511955550010");
  const outra = await conversaNaFila(fernanda, "5511955550011");
  await pedido(url, `/api/atendimentos/${minha.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  await pedido(url, `/api/atendimentos/${outra.id}/assumir`, { metodo: "PATCH", cookie: juliana });
  await pedido(url, `/api/atendimentos/${outra.id}/fechar`, { metodo: "PATCH", cookie: juliana });

  const todas = await pedido(url, "/api/atendimentos?status=EM_ATENDIMENTO", { cookie: juliana });
  const soMinhas = await pedido(url, "/api/atendimentos?status=EM_ATENDIMENTO&minhas=1", { cookie: juliana });
  assert.deepEqual(todas.dados.map((a) => a.id), [minha.id]); // a da Fernanda
  assert.deepEqual(soMinhas.dados, []); // a Juliana não tem nenhuma em atendimento

  // Busca: acha a aberta E a resolvida pelo telefone; menos de 2 letras não busca
  const achou = await pedido(url, "/api/atendimentos/busca?texto=55119555500", { cookie: fernanda });
  assert.deepEqual(achou.dados.itens.map((a) => a.status).sort(), ["EM_ATENDIMENTO", "FECHADO"]);
  assert.deepEqual((await pedido(url, "/api/atendimentos/busca?texto=5", { cookie: fernanda })).dados.itens, []);
  // Outro setor não aparece na busca
  const roberto = await entrar(url, "roberto");
  assert.deepEqual((await pedido(url, "/api/atendimentos/busca?texto=55119555500", { cookie: roberto })).dados.itens, []);
});

test("AÇÕES na API oficial (Meta): reagir e responder sim; editar e apagar não", async () => {
  const fernanda = await entrar(url, "fernanda");
  const a = await conversaNaFila(fernanda, "5511955550020");
  await pedido(url, `/api/atendimentos/${a.id}/assumir`, { metodo: "PATCH", cookie: fernanda });
  const r = await pedido(url, `/api/atendimentos/${a.id}/mensagens`, { metodo: "POST", cookie: fernanda, corpo: { texto: "oi" } });
  const msgs = (await pedido(url, `/api/atendimentos/${a.id}/mensagens`, { cookie: fernanda })).dados;
  assert.deepEqual(msgs.find((m) => m.id === r.dados.id).pode, { reagir: true, responder: true, editar: false, apagar: false });
  assert.equal((await pedido(url, `/api/mensagens/${r.dados.id}`, { metodo: "PATCH", cookie: fernanda, corpo: { texto: "x" } })).status, 403);
  assert.equal((await pedido(url, `/api/mensagens/${r.dados.id}`, { metodo: "DELETE", cookie: fernanda })).status, 403);
  // /api/eu avisa o painel
  const eu = (await pedido(url, "/api/eu", { cookie: fernanda })).dados;
  assert.equal(eu.recursos.editar, false);
  assert.equal(eu.recursos.anexos, true);
});

// Seção "WhatsApp" da página Configurações no provedor da Meta: não há QR Code (o número é ligado
// no site da Meta), então a lista avisa e os botões recusam
test("SETORES: na Meta, a seção WhatsApp avisa que não há QR Code e não conecta", async () => {
  const juliana = await entrar(url, "juliana");
  const lista = await pedido(url, "/api/admin/whatsapp", { cookie: juliana });
  assert.equal(lista.status, 200);
  assert.equal(lista.dados.modoWeb, false);
  assert.deepEqual(lista.dados.setores.map((s) => s.nome), ["Setor de Teste", "Financeiro"]);
  const r = await pedido(url, `/api/admin/whatsapp/${central.id}/conectar`, { metodo: "POST", cookie: juliana });
  assert.equal(r.status, 409);
  assert.match(r.dados.erro, /WhatsApp Web/);
});
