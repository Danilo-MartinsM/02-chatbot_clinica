// ============================================================
// admin.test.js — administração de contas e proteções de segurança.
// No banco de teste: juliana é ADMIN, fernanda é atendente comum.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, entrar, prisma } from "./ajuda.js";
import { app } from "../src/app.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

const criarConta = (cookie, corpo) =>
  pedido(url, "/api/admin/atendentes", { metodo: "POST", cookie, corpo });

test("ADMIN: atendente comum não acessa a administração (403)", async () => {
  const fernanda = await entrar(url, "fernanda");
  const r = await pedido(url, "/api/admin/atendentes", { cookie: fernanda });
  assert.equal(r.status, 403);
});

test("ADMIN: a lista de contas nunca mostra o hash da senha", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await pedido(url, "/api/admin/atendentes", { cookie: juliana });
  assert.equal(r.status, 200);
  assert.equal(r.dados.itens.length, 2);
  assert.ok(r.dados.itens.every((a) => !("senhaHash" in a)));
});

test("ADMIN: valida usuário, senha fraca e usuário repetido", async () => {
  const juliana = await entrar(url, "juliana");
  let r = await criarConta(juliana, { nome: "X", usuario: "Com Espaço", senha: "senhaboa123" });
  assert.equal(r.status, 400);
  r = await criarConta(juliana, { nome: "X", usuario: "maria", senha: "curta" });
  assert.equal(r.status, 400);
  r = await criarConta(juliana, { nome: "X", usuario: "maria", senha: "maria12345" });
  assert.equal(r.status, 400); // senha contém o usuário
  r = await criarConta(juliana, { nome: "X", usuario: "fernanda", senha: "senhaboa123" });
  assert.equal(r.status, 409);
});

test("SENHA PROVISÓRIA: conta nova precisa trocar a senha antes de usar o painel", async () => {
  const juliana = await entrar(url, "juliana");
  const r = await criarConta(juliana, { nome: "Maria", usuario: "maria", senha: "provisoria1" });
  assert.equal(r.status, 201);

  const login = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario: "maria", senha: "provisoria1" },
  });
  assert.equal(login.dados.precisaTrocarSenha, true);
  const maria = login.cookie.split(";")[0];

  // Bloqueada no painel...
  let painel = await pedido(url, "/api/atendimentos/contagem", { cookie: maria });
  assert.equal(painel.status, 403);
  assert.equal(painel.dados.trocarSenha, true);

  // ...troca a senha (a atual errada é recusada)...
  let troca = await pedido(url, "/api/minha-senha", {
    metodo: "POST", cookie: maria, corpo: { senhaAtual: "errada", senhaNova: "novaSenhaForte1" },
  });
  assert.equal(troca.status, 400);
  troca = await pedido(url, "/api/minha-senha", {
    metodo: "POST", cookie: maria, corpo: { senhaAtual: "provisoria1", senhaNova: "novaSenhaForte1" },
  });
  assert.equal(troca.status, 200);

  // ...e com o cookie NOVO (que a troca devolveu) o painel libera
  const mariaNova = troca.cookie.split(";")[0];
  painel = await pedido(url, "/api/atendimentos/contagem", { cookie: mariaNova });
  assert.equal(painel.status, 200);

  // O login antigo (antes da troca) não vale mais
  painel = await pedido(url, "/api/eu", { cookie: maria });
  assert.equal(painel.status, 401);
});

test("DESATIVAR: o login de quem foi desativada cai na hora", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const { id } = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });

  assert.equal((await pedido(url, "/api/eu", { cookie: fernanda })).status, 200);
  const r = await pedido(url, `/api/admin/atendentes/${id}`, {
    metodo: "PATCH", cookie: juliana, corpo: { ativo: false },
  });
  assert.equal(r.status, 200);
  assert.equal((await pedido(url, "/api/eu", { cookie: fernanda })).status, 401);
});

test("REDEFINIR SENHA: a senha antiga e os logins antigos param de valer", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const { id } = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });

  const r = await pedido(url, `/api/admin/atendentes/${id}/senha`, {
    metodo: "POST", cookie: juliana, corpo: { senha: "outraSenha99" },
  });
  assert.equal(r.status, 200);
  assert.equal((await pedido(url, "/api/eu", { cookie: fernanda })).status, 401);
  const antiga = await pedido(url, "/api/login", {
    metodo: "POST", corpo: { usuario: "fernanda", senha: "senha-de-teste" },
  });
  assert.equal(antiga.status, 401);
});

test("ADMIN: não consegue tirar o próprio acesso (evita ficar sem admin)", async () => {
  const juliana = await entrar(url, "juliana");
  const { id } = await prisma.atendente.findUnique({ where: { usuario: "juliana" } });
  for (const corpo of [{ ativo: false }, { admin: false }]) {
    const r = await pedido(url, `/api/admin/atendentes/${id}`, { metodo: "PATCH", cookie: juliana, corpo });
    assert.equal(r.status, 400);
  }
});

test("LIMITE: 5 senhas erradas bloqueiam o usuário NAQUELE computador, mesmo acertando depois", async () => {
  for (let i = 0; i < 5; i++) {
    const r = await pedido(url, "/api/login", {
      metodo: "POST", corpo: { usuario: "fernanda", senha: "errada" + i },
    });
    assert.equal(r.status, 401);
  }
  const certa = await pedido(url, "/api/login", {
    metodo: "POST", corpo: { usuario: "fernanda", senha: "senha-de-teste" },
  });
  assert.equal(certa.status, 429);
  // Outra pessoa continua entrando normalmente
  assert.ok(await entrar(url, "juliana"));
});

test("LIMITE: 20 senhas erradas do mesmo IP (em usuários diferentes) bloqueiam aquele IP", async () => {
  // Cada usuário inventado erra 1 vez só: o limite por usuário (5) nunca é atingido.
  // Quem segura este ataque é o limite por IP.
  for (let i = 0; i < 20; i++) {
    const r = await pedido(url, "/api/login", { metodo: "POST", corpo: { usuario: `inventado${i}`, senha: "123456" } });
    assert.equal(r.status, 401);
  }
  const certa = await pedido(url, "/api/login", { metodo: "POST", corpo: { usuario: "juliana", senha: "senha-de-teste" } });
  assert.equal(certa.status, 429); // mesmo com a senha certa, este IP espera 15 minutos
});

test("REGISTRO (LGPD): login e ações ficam registrados para o admin ver", async () => {
  const juliana = await entrar(url, "juliana");
  await prisma.atendente.update({ where: { usuario: "fernanda" }, data: { email: "x@x" } });
  const r = await pedido(url, "/api/admin/registros", { cookie: juliana });
  assert.equal(r.status, 200);
  assert.ok(r.dados.itens.some((x) => x.acao === "login" && x.quem === "Juliana"));
});

test("SEGURANÇA: as páginas saem com os cabeçalhos de proteção", async () => {
  const resposta = await fetch(url + "/login.html");
  assert.match(resposta.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(resposta.headers.get("x-frame-options"), "DENY");
  assert.equal(resposta.headers.get("x-content-type-options"), "nosniff");
  assert.equal(resposta.headers.get("x-powered-by"), null);
  // Só o microfone (para gravar áudio) fica liberado, e só para o próprio site
  assert.match(resposta.headers.get("permissions-policy"), /microphone=\(self\), camera=\(\)/);
});

// ---------- Revisão de segurança (13/12/2026) ----------

// Finge pedidos vindos de computadores diferentes: com "trust proxy", o servidor usa o IP
// que o cabeçalho X-Forwarded-For informa (em produção, quem manda esse cabeçalho é o Caddy).
async function deOutroIp(ip, corpo) {
  return pedido(url, "/api/login", { metodo: "POST", corpo, headers: { "X-Forwarded-For": ip } });
}

test("LIMITE: um estranho errando a senha de alguém de propósito NÃO trava a conta dessa pessoa", async () => {
  app.set("trust proxy", 1);
  try {
    // O "atacante" (IP 203.0.113.9) erra 5 vezes a senha da Fernanda: ele fica bloqueado...
    for (let i = 0; i < 5; i++) await deOutroIp("203.0.113.9", { usuario: "fernanda", senha: "chute" + i });
    const atacante = await deOutroIp("203.0.113.9", { usuario: "fernanda", senha: "senha-de-teste" });
    assert.equal(atacante.status, 429);
    // ...mas a Fernanda, do computador dela, entra normalmente
    const fernanda = await deOutroIp("198.51.100.7", { usuario: "fernanda", senha: "senha-de-teste" });
    assert.equal(fernanda.status, 200);
  } finally {
    app.set("trust proxy", false);
  }
});

test("LIMITE: ataque de muitos computadores contra a mesma conta é bloqueado (100 erradas no total)", async () => {
  app.set("trust proxy", 1);
  try {
    // 100 erradas, cada uma de um IP diferente (nenhum IP chega ao limite dele)
    for (let i = 0; i < 100; i++) await deOutroIp(`10.0.${Math.floor(i / 250)}.${i % 250}`, { usuario: "fernanda", senha: "x" + i });
    const r = await deOutroIp("198.51.100.7", { usuario: "fernanda", senha: "senha-de-teste" });
    assert.equal(r.status, 429);
  } finally {
    app.set("trust proxy", false);
  }
});

test("SAIR: depois do Sair, o cookie antigo não vale mais (nem se alguém tiver copiado)", async () => {
  const cookie = await entrar(url, "fernanda");
  assert.equal((await pedido(url, "/api/eu", { cookie })).status, 200);
  const sair = await pedido(url, "/api/logout", { metodo: "POST", cookie });
  assert.equal(sair.status, 200);
  assert.equal((await pedido(url, "/api/eu", { cookie })).status, 401);
  // E dá para entrar de novo normalmente
  const nova = await entrar(url, "fernanda");
  assert.equal((await pedido(url, "/api/eu", { cookie: nova })).status, 200);
  // Um cookie que JÁ era antigo, ao clicar em Sair, não derruba o login novo
  await pedido(url, "/api/logout", { metodo: "POST", cookie });
  assert.equal((await pedido(url, "/api/eu", { cookie: nova })).status, 200);
});

test("SAIR: sem cookie (ou com cookie falso) responde ok e não quebra", async () => {
  assert.equal((await pedido(url, "/api/logout", { metodo: "POST" })).status, 200);
  assert.equal((await pedido(url, "/api/logout", { metodo: "POST", cookie: "sessao=falso" })).status, 200);
});

test("TEMPO REAL: desativar a conta fecha o painel que já estava aberto ouvindo o setor", async () => {
  const juliana = await entrar(url, "juliana");
  const fernanda = await entrar(url, "fernanda");
  const resposta = await fetch(url + "/api/eventos", { headers: { Cookie: fernanda } });
  assert.equal(resposta.status, 200);
  const leitor = resposta.body.getReader();
  const conta = await prisma.atendente.findUnique({ where: { usuario: "fernanda" } });
  await pedido(url, `/api/admin/atendentes/${conta.id}`, { metodo: "PATCH", cookie: juliana, corpo: { ativo: false } });
  // A conexão termina (done = true) em vez de ficar aberta para sempre
  const fim = await Promise.race([
    (async () => {
      for (;;) if ((await leitor.read()).done) return "fechou";
    })(),
    new Promise((ok) => setTimeout(() => ok("continuou aberta"), 2000)),
  ]);
  assert.equal(fim, "fechou");
});
