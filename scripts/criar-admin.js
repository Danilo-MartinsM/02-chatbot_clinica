// ============================================================
// scripts/criar-admin.js — cria o PRIMEIRO administrador num servidor novo.
//
// Uso:  npm run criar-admin -- usuario "Nome Completo"
//   ex: npm run criar-admin -- danilo "Danilo Martins"
//
// - Cria o setor (com os dados do .env) se ainda não existir.
// - Gera uma senha provisória ALEATÓRIA e mostra UMA vez no terminal.
// - No primeiro acesso, a pessoa é obrigada a trocar a senha.
// Diferente do seed (prisma/seed.js), não cria dados falsos nem senhas fixas:
// é o jeito certo de começar em produção.
// ============================================================
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../src/db.js";

const [usuarioBruto, ...partesNome] = process.argv.slice(2);
const usuario = (usuarioBruto ?? "").toLowerCase();
const nome = partesNome.join(" ").trim();

if (!/^[a-z0-9._-]{3,30}$/.test(usuario) || !nome) {
  console.error('Uso: npm run criar-admin -- usuario "Nome Completo"');
  process.exit(1);
}

if (await prisma.atendente.findUnique({ where: { usuario } })) {
  console.error(`O usuário "${usuario}" já existe.`);
  process.exit(1);
}

// Setor: usa o que existe ou cria um com os dados do .env
let setor = await prisma.setor.findFirst({ orderBy: { id: "asc" } });
if (!setor) {
  setor = await prisma.setor.create({
    data: {
      nome: process.env.SETOR_NOME || "Central de Atendimento",
      telefoneWhatsapp: process.env.WHATSAPP_NUMERO_EXIBICAO || "a-definir",
      whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || null,
    },
  });
  console.log(`Setor criado: ${setor.nome}`);
}

// 12 caracteres aleatórios (letras e números), fáceis de digitar
const senha = crypto.randomBytes(9).toString("base64url");

await prisma.atendente.create({
  data: {
    nome,
    usuario,
    admin: true,
    precisaTrocarSenha: true,
    senhaHash: await bcrypt.hash(senha, 10),
    setorId: setor.id,
  },
});

console.log("\nAdministrador criado!");
console.log(`  usuário: ${usuario}`);
console.log(`  senha provisória: ${senha}`);
console.log("Anote agora: ela não será mostrada de novo. No primeiro acesso, crie uma senha própria.\n");
await prisma.$disconnect();
