// ============================================================
// limite-login.test.js — senhas erradas bloqueiam o IP (guardado no banco).
// No banco de teste: juliana é ADMIN, fernanda é atendente comum (senha "senha-de-teste").
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prepararBanco, ligarServidor, pedido, prisma, SENHA } from "./ajuda.js";
import { app } from "../src/app.js";

let url, fechar;
before(async () => {
  ({ url, fechar } = await ligarServidor());
  // Igual à produção (CONFIAR_PROXY="1"): o IP vem do X-Forwarded-For que o "Caddy" manda.
  // Assim cada teste consegue fingir pedidos de computadores diferentes.
  app.set("trust proxy", 1);
});
after(async () => {
  app.set("trust proxy", false);
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

// Login vindo do IP indicado (como se o Caddy tivesse informado esse endereço)
const login = (ip, usuario, senha) =>
  pedido(url, "/api/login", { metodo: "POST", corpo: { usuario, senha }, headers: { "X-Forwarded-For": ip } });
const situacao = (ip) => pedido(url, "/api/login/situacao", { headers: { "X-Forwarded-For": ip } });

const RECEPCAO = "198.51.100.7";
const ESTRANHO = "203.0.113.9";

test("LIMITE: 5 senhas erradas bloqueiam o IP, mesmo acertando a senha depois", async () => {
  for (let i = 0; i < 4; i++) {
    const r = await login(ESTRANHO, "fernanda", "errada" + i);
    assert.equal(r.status, 401);
    assert.equal(r.dados.restantes, 4 - i); // a tela avisa quantas chances faltam
  }
  // O 5º erro já bloqueia e diz até quando
  const quinta = await login(ESTRANHO, "fernanda", "errada4");
  assert.equal(quinta.status, 429);
  assert.ok(new Date(quinta.dados.liberaEm) > new Date());
  // Senha certa: continua bloqueado por 15 minutos
  assert.equal((await login(ESTRANHO, "fernanda", SENHA)).status, 429);
});

test("LIMITE: trocar o nome de usuário não escapa do bloqueio (é por IP)", async () => {
  // Cada erro num usuário diferente: antes (bloqueio por usuário + IP) isso passava
  for (let i = 0; i < 4; i++) assert.equal((await login(ESTRANHO, `inventado${i}`, "123456")).status, 401);
  assert.equal((await login(ESTRANHO, "juliana", "123456")).status, 429);
  assert.equal((await login(ESTRANHO, "juliana", SENHA)).status, 429);
});

test("LIMITE: atualizar a página continua mostrando o bloqueio (a tela pergunta ao servidor)", async () => {
  assert.deepEqual((await situacao(ESTRANHO)).dados, { bloqueado: false, restantes: 5 });
  for (let i = 0; i < 5; i++) await login(ESTRANHO, "fernanda", "x" + i);
  const r = await situacao(ESTRANHO);
  assert.equal(r.dados.bloqueado, true);
  assert.ok(new Date(r.dados.liberaEm) > new Date());
  // Outro computador não está bloqueado
  assert.equal((await situacao(RECEPCAO)).dados.bloqueado, false);
});

test("LIMITE: o bloqueio fica no BANCO (reiniciar o servidor não zera)", async () => {
  for (let i = 0; i < 5; i++) await login(ESTRANHO, "fernanda", "x" + i);
  const linha = await prisma.tentativaLogin.findUnique({ where: { chave: `ip:${ESTRANHO}` } });
  assert.equal(linha.falhas, 5);
  assert.ok(linha.bloqueadoAte > new Date());
});

test("LIMITE: passados os 15 minutos, o IP volta a entrar", async () => {
  for (let i = 0; i < 5; i++) await login(ESTRANHO, "fernanda", "x" + i);
  // "Volta no tempo": o bloqueio acabou 1 segundo atrás
  await prisma.tentativaLogin.update({
    where: { chave: `ip:${ESTRANHO}` },
    data: { bloqueadoAte: new Date(Date.now() - 1000) },
  });
  assert.equal((await login(ESTRANHO, "fernanda", SENHA)).status, 200);
});

test("LIMITE: um estranho errando a senha de alguém de propósito NÃO trava a conta dessa pessoa", async () => {
  for (let i = 0; i < 5; i++) await login(ESTRANHO, "fernanda", "chute" + i);
  assert.equal((await login(ESTRANHO, "fernanda", SENHA)).status, 429); // ele fica bloqueado...
  assert.equal((await login(RECEPCAO, "fernanda", SENHA)).status, 200); // ...a Fernanda entra
});

test("LIMITE: quem acerta a senha recupera as chances que ELA gastou (as dos outros continuam)", async () => {
  // Na recepção (mesmo IP): alguém erra 2 vezes a senha da Juliana, a Fernanda erra 2 a dela
  await login(RECEPCAO, "juliana", "a");
  await login(RECEPCAO, "juliana", "b");
  await login(RECEPCAO, "fernanda", "c");
  await login(RECEPCAO, "fernanda", "d");
  assert.equal((await situacao(RECEPCAO)).dados.restantes, 1);
  // A Fernanda acerta: os 2 erros DELA voltam; os 2 da conta da Juliana continuam contando.
  // (Quem tem uma conta não consegue "zerar" o IP para ficar chutando a senha dos outros.)
  assert.equal((await login(RECEPCAO, "fernanda", SENHA)).status, 200);
  assert.equal((await situacao(RECEPCAO)).dados.restantes, 3);
});

test("LIMITE: IP falso no X-Forwarded-For não escapa do bloqueio", async () => {
  // O espertinho escreve um IP inventado no cabeçalho; o Caddy acrescenta o verdadeiro no FIM.
  // Com "trust proxy" = 1, o servidor usa só o último (o que o Caddy pôs).
  for (let i = 0; i < 5; i++) {
    await pedido(url, "/api/login", {
      metodo: "POST",
      corpo: { usuario: "fernanda", senha: "x" + i },
      headers: { "X-Forwarded-For": `10.9.9.${i}, ${ESTRANHO}` },
    });
  }
  assert.equal((await login(ESTRANHO, "fernanda", SENHA)).status, 429);
});

test("LIMITE: ataque de muitos computadores contra a mesma conta é bloqueado (100 erradas no total)", async () => {
  // 100 erradas, cada uma de um IP diferente (nenhum IP chega ao limite dele)
  for (let i = 0; i < 100; i++) await login(`10.0.${Math.floor(i / 250)}.${i % 250}`, "fernanda", "x" + i);
  const r = await login(RECEPCAO, "fernanda", SENHA);
  assert.equal(r.status, 429);
  assert.match(r.dados.erro, /nesta conta/);
});
