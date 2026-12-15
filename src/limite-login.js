// ============================================================
// limite-login.js — LIMITE de senhas erradas no login (guardado no banco).
//
// A regra (15/12/2026, pedido do Danilo):
// - 5 senhas erradas vindas do MESMO endereço (IP) bloqueiam aquele IP por 15 minutos,
//   em QUALQUER usuário. Atualizar a página ou trocar o nome de usuário não adianta:
//   quem conta é o servidor, e ele guarda a contagem no banco (tabela TentativaLogin),
//   então nem reiniciar o servidor zera.
// - 100 senhas erradas numa conta, somando TODOS os IPs, bloqueiam a conta por 15 minutos
//   (ataque vindo de muitos computadores ao mesmo tempo). Um estranho sozinho não chega lá:
//   o IP dele trava no 5º erro. Assim ninguém consegue travar a conta da Maria de propósito
//   (era o problema que a revisão de segurança de 13/12 apontou no bloqueio por usuário).
// - Quando alguém ACERTA a senha, os erros que ELA cometeu naquele IP são devolvidos.
//   Exemplo: na recepção (todos com o mesmo IP), a Maria erra 3 vezes e depois acerta:
//   a recepção volta a ter 5 chances. Mas os erros de OUTRAS contas continuam contando:
//   quem tem uma conta não consegue "zerar" o IP para ficar chutando a senha dos outros.
//
// Os nomes das chaves estão explicados no prisma/schema.prisma (model TentativaLogin).
// ============================================================
import { prisma } from "./db.js";

export const LIMITE_IP = 5; // erros por IP (qualquer usuário)
export const LIMITE_USUARIO = 100; // erros por conta, somando todos os IPs
export const JANELA_MS = 15 * 60 * 1000; // 15 minutos

// As 3 chaves de um pedido de login. O usuário é cortado em 100 letras: sem isso, alguém
// poderia mandar um "usuário" enorme e encher o banco.
export function chavesDoLogin(usuario, ip) {
  const u = String(usuario).slice(0, 100);
  return { ip: `ip:${ip}`, usuario: `usuario:${u}`, dupla: `dupla:${u}|${ip}` };
}

// Condição (para o Prisma) de "linha vencida": o bloqueio já acabou, ou nunca bloqueou
// e o 1º erro foi há mais de 15 minutos. Linhas vencidas não contam mais nada.
function condicaoVencida(agora) {
  return {
    OR: [
      { bloqueadoAte: { lte: agora } },
      { bloqueadoAte: null, desde: { lt: new Date(agora.getTime() - JANELA_MS) } },
    ],
  };
}

// A mesma regra, para uma linha já lida do banco
function estaVencida(linha, agora) {
  if (linha.bloqueadoAte) return linha.bloqueadoAte <= agora;
  return agora - linha.desde > JANELA_MS;
}

// Como está esta chave agora?
// Devolve { bloqueado: true, liberaEm } ou { bloqueado: false, restantes }.
export async function situacao(chave, limite) {
  const agora = new Date();
  const linha = await prisma.tentativaLogin.findUnique({ where: { chave } });
  if (!linha || estaVencida(linha, agora)) return { bloqueado: false, restantes: limite };
  if (linha.bloqueadoAte) return { bloqueado: true, liberaEm: linha.bloqueadoAte };
  return { bloqueado: false, restantes: Math.max(0, limite - linha.falhas) };
}

// Soma 1 erro na chave. Se chegar no limite, marca "bloqueado até daqui a 15 minutos"
// (os 15 minutos contam a partir do ÚLTIMO erro, o que bloqueou).
// limite = null: só anota, nunca bloqueia (é o caso da "dupla").
// Devolve a mesma resposta da situacao().
export async function anotarErro(chave, limite) {
  const agora = new Date();
  await faxina(agora);
  // Contagem vencida desta chave: apaga, para recomeçar do 1
  await prisma.tentativaLogin.deleteMany({ where: { chave, ...condicaoVencida(agora) } });
  // upsert = "cria se não existe, senão atualiza". O increment é feito pelo próprio banco,
  // então dois erros ao mesmo tempo contam 2 (e não 1).
  let linha = await prisma.tentativaLogin.upsert({
    where: { chave },
    create: { chave, falhas: 1, desde: agora },
    update: { falhas: { increment: 1 } },
  });
  if (limite && linha.falhas >= limite && !linha.bloqueadoAte) {
    linha = await prisma.tentativaLogin.update({
      where: { chave },
      data: { bloqueadoAte: new Date(agora.getTime() + JANELA_MS) },
    });
  }
  if (limite && linha.bloqueadoAte) return { bloqueado: true, liberaEm: linha.bloqueadoAte };
  return { bloqueado: false, restantes: limite ? Math.max(0, limite - linha.falhas) : null };
}

// Senha certa: devolve ao IP (e à conta) os erros que ESTA pessoa cometeu neste IP.
export async function devolverErros(chaves) {
  const dupla = await prisma.tentativaLogin.findUnique({ where: { chave: chaves.dupla } });
  await prisma.tentativaLogin.deleteMany({ where: { chave: chaves.dupla } });
  if (!dupla || estaVencida(dupla, new Date())) return;
  for (const chave of [chaves.ip, chaves.usuario]) {
    const linha = await prisma.tentativaLogin.findUnique({ where: { chave } });
    // Já bloqueado não é desfeito aqui (nem dá para acertar a senha bloqueado)
    if (!linha || linha.bloqueadoAte) continue;
    await prisma.tentativaLogin.update({
      where: { chave },
      data: { falhas: Math.max(0, linha.falhas - dupla.falhas) },
    });
  }
}

// Faxina: apaga as linhas vencidas de todo mundo, no máximo 1 vez por minuto,
// para a tabela não crescer para sempre.
let ultimaFaxina = 0;
async function faxina(agora) {
  if (agora - ultimaFaxina < 60 * 1000) return;
  ultimaFaxina = agora.getTime();
  await prisma.tentativaLogin.deleteMany({ where: condicaoVencida(agora) });
}

// Usado pelos testes automáticos para começar do zero
export async function zerarTentativas() {
  ultimaFaxina = 0;
  await prisma.tentativaLogin.deleteMany({});
}
