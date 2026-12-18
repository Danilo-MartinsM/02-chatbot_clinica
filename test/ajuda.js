// ============================================================
// test/ajuda.js — funções de apoio usadas por todos os testes.
// (Não é um teste: os testes são os arquivos *.test.js)
// ============================================================
import bcrypt from "bcryptjs";
import { prisma } from "../src/db.js";
import { app } from "../src/app.js";
import { zerarTentativas } from "../src/auth.js";
import { aguardarFilas } from "../src/conversa.js";

export const SENHA = "senha-de-teste";

// Segurança: os testes APAGAM o banco. Só aceitamos rodar no banco de teste.
if (!process.env.DATABASE_URL?.includes("clinica_teste")) {
  throw new Error("Os testes só podem rodar no banco clinica_teste (use: npm test).");
}

// Apaga tudo e cria o básico: 1 setor e 2 atendentes (juliana = admin, fernanda = atendente)
export async function prepararBanco() {
  // Os webhooks respondem "ok" na hora e processam DEPOIS: espera terminar antes de apagar tudo
  await aguardarFilas();
  await zerarTentativas(); // o limite de senhas erradas (no banco) começa do zero em cada teste
  // TRUNCATE = esvazia as tabelas de uma vez; RESTART IDENTITY = os ids voltam para 1
  await prisma.$executeRawUnsafe(
    'TRUNCATE "AtendimentoEtiqueta", "Etiqueta", "RegistroAcesso", "RespostaRapida", "Mensagem", "Atendimento", "Vinculo", "PacienteProfissional", "Profissional", "Paciente", "Contato", "Atendente", "Setor" RESTART IDENTITY CASCADE'
  );
  const setor = await prisma.setor.create({
    data: { nome: "Setor de Teste", telefoneWhatsapp: "15550000000", whatsappPhoneNumberId: "999" },
  });
  const senhaHash = await bcrypt.hash(SENHA, 4); // custo baixo: teste mais rápido
  for (const [nome, usuario, admin] of [["Juliana", "juliana", true], ["Fernanda", "fernanda", false]]) {
    await prisma.atendente.create({ data: { nome, usuario, admin, senhaHash, setorId: setor.id } });
  }
  return setor;
}

// Liga o app numa porta livre (porta 0 = "o sistema escolhe") e devolve o endereço
export function ligarServidor() {
  return new Promise((resolve) => {
    const servidor = app.listen(0, () => {
      const url = `http://localhost:${servidor.address().port}`;
      resolve({ url, fechar: () => new Promise((r) => servidor.close(r)) });
    });
  });
}

// Faz um pedido ao servidor. Devolve { status, dados, cookie }
export async function pedido(url, caminho, { metodo = "GET", corpo, cookie, headers = {} } = {}) {
  const resposta = await fetch(url + caminho, {
    method: metodo,
    headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }), ...headers },
    body: typeof corpo === "string" ? corpo : corpo && JSON.stringify(corpo),
  });
  const texto = await resposta.text();
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    dados = texto;
  }
  return { status: resposta.status, dados, cookie: resposta.headers.get("set-cookie") };
}

// Entra como uma atendente e devolve só o cookie ("sessao=...")
export async function entrar(url, usuario) {
  const { cookie } = await pedido(url, "/api/login", {
    metodo: "POST",
    corpo: { usuario, senha: SENHA },
  });
  return cookie.split(";")[0];
}

// Os webhooks respondem 200 NA HORA e processam depois. Isto espera até a
// condição ficar verdadeira (ou desiste depois de 3 segundos).
export async function esperarAte(condicao, limiteMs = 3000) {
  const inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    const resultado = await condicao();
    if (resultado) return resultado;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Tempo esgotado esperando a condição do teste.");
}

export { prisma };
