// ============================================================
// seed.js — coloca dados INICIAIS no banco ("semear").
//   - os 3 setores: Central de Atendimento, Enfermagem e Financeiro
//   - 5 atendentes (senha = SEED_SENHA do .env)
//   - alguns atendimentos FALSOS para o painel não começar vazio
//
// Rodar:  npm run db:seed
// Pode rodar de novo: ele não duplica setor nem atendentes,
// mas só cria os atendimentos falsos se o banco estiver sem nenhum.
//
// No MVP as contas são criadas aqui (o menu de administrador fica para a v2).
// ============================================================
import bcrypt from "bcryptjs";
import { prisma } from "../src/db.js";

// O seed tem senhas fixas e dados falsos: NUNCA em produção.
// Num servidor de verdade, use: npm run criar-admin
if (process.env.NODE_ENV === "production") {
  console.error("O seed não roda em produção. Use: npm run criar-admin -- usuario \"Nome\"");
  process.exit(1);
}

const senha = process.env.SEED_SENHA || "clinica123";
const senhaHash = await bcrypt.hash(senha, 10); // 10 = "custo" do hash (mais alto = mais lento de quebrar)

// ---------- Setores ----------
// Cada setor = um número de WhatsApp da clínica.
// A Central (o 1º setor) usa o número do .env (útil quando você pega o número de teste
// da Meta depois: é só rodar o seed de novo). Enfermagem e Financeiro ganham números
// de mentira por enquanto; quando a clínica ligar os números de verdade, troque
// telefoneWhatsapp e whatsappPhoneNumberId deles (GUIA.md, seção 3).
const dadosCentral = {
  telefoneWhatsapp: process.env.WHATSAPP_NUMERO_EXIBICAO || "numero-de-teste",
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || null,
};
const centralExistente = await prisma.setor.findFirst({ orderBy: { id: "asc" } });
const setor = centralExistente
  ? await prisma.setor.update({ where: { id: centralExistente.id }, data: dadosCentral })
  : await prisma.setor.create({ data: { nome: "Central de Atendimento", ...dadosCentral } });

// Os outros dois: só cria se ainda não existir um setor com esse nome
const setores = { central: setor };
for (const [chave, nome] of [["enfermagem", "Enfermagem"], ["financeiro", "Financeiro"]]) {
  setores[chave] =
    (await prisma.setor.findFirst({ where: { nome } })) ??
    (await prisma.setor.create({ data: { nome, telefoneWhatsapp: `numero-de-teste-${chave}` } }));
}

// ---------- Atendentes ----------
// Cada atendente trabalha em UM setor (decisão de 28/11/2026)
const pessoas = [
  { nome: "Danilo", usuario: "danilo", admin: true, setor: "central" },
  { nome: "Juliana", usuario: "juliana", admin: false, setor: "central" },
  { nome: "Fernanda", usuario: "fernanda", admin: false, setor: "central" },
  { nome: "Patrícia", usuario: "patricia", admin: false, setor: "enfermagem" },
  { nome: "Roberto", usuario: "roberto", admin: false, setor: "financeiro" },
];
const atendentes = {};
for (const { setor: chaveSetor, ...pessoa } of pessoas) {
  atendentes[pessoa.usuario] = await prisma.atendente.upsert({
    where: { usuario: pessoa.usuario },
    update: {},
    create: { ...pessoa, senhaHash, setorId: setores[chaveSetor].id },
  });
}

// ---------- Atendimentos falsos (só se o banco estiver vazio) ----------
const minutosAtras = (min) => new Date(Date.now() - min * 60 * 1000);

if ((await prisma.atendimento.count()) === 0) {
  // Os mesmos da tela que você montou no Bloco 1
  const exemplos = [
    {
      contato: { nome: "Maria Souza", telefone: "5511987654321", tipo: "FAMILIAR" },
      status: "AGUARDANDO", urgente: true, espera: 12,
      resumo: "Filha relata febre desde ontem e falta de ar hoje. Paciente consciente, mas cansado. Orientada a ligar 192 se piorar.",
      dados: { nomeContato: "Maria Souza", parentesco: "Filha", nomePaciente: "João Souza", carteirinha: "4471 2290", motivo: "Febre e falta de ar" },
      mensagens: [
        ["CONTATO", "Oi, boa tarde. Meu pai está com febre desde ontem e hoje começou com falta de ar."],
        ["IA", "⚠️ Se for grave, ligue AGORA para o SAMU (192). Já estou chamando uma atendente para você."],
      ],
    },
    {
      contato: { nome: "Dr. Carlos Lima", telefone: "5511912340001", tipo: "MEDICO" },
      status: "AGUARDANDO", urgente: false, espera: 8,
      resumo: "Médico quer confirmar os horários de visita da próxima semana.",
      dados: { nomeContato: "Dr. Carlos Lima", motivo: "Horários de visita" },
      mensagens: [
        ["CONTATO", "Boa tarde, aqui é o Dr. Carlos. Preciso confirmar meus horários da semana que vem."],
        ["IA", "Obrigada, Dr. Carlos. Vou passar para a equipe e uma atendente já te responde."],
      ],
    },
    {
      contato: { nome: "Ana Ribeiro", telefone: "5511912340002", tipo: "FAMILIAR" },
      status: "EM_ATENDIMENTO", urgente: false, espera: 5, atendente: "juliana",
      resumo: "Esposa pede segunda via do relatório de enfermagem.",
      dados: { nomeContato: "Ana Ribeiro", parentesco: "Esposa", nomePaciente: "Paulo Ribeiro", motivo: "Segunda via de relatório" },
      mensagens: [
        ["CONTATO", "Olá, preciso da segunda via do relatório de enfermagem do meu marido."],
        ["IA", "Certo! Vou passar para uma atendente."],
      ],
    },
    {
      contato: { nome: null, telefone: "5511912340003", tipo: null },
      status: "IA_ATENDENDO", urgente: false, espera: 1,
      dados: {},
      mensagens: [["CONTATO", "oi, bom dia"]],
    },
  ];

  for (const exemplo of exemplos) {
    const contato = await prisma.contato.create({ data: exemplo.contato });
    await prisma.atendimento.create({
      data: {
        setorId: setor.id,
        setorEntradaId: setor.id,
        contatoId: contato.id,
        status: exemplo.status,
        canal: "SIMULADOR", // exemplos: nada deles vai para o WhatsApp de verdade
        urgente: exemplo.urgente,
        resumoIA: exemplo.resumo ?? null,
        dadosColetados: exemplo.dados,
        criadoEm: minutosAtras(exemplo.espera + 3),
        aguardandoDesde: exemplo.status === "IA_ATENDENDO" ? null : minutosAtras(exemplo.espera),
        atendenteId: exemplo.atendente ? atendentes[exemplo.atendente].id : null,
        // "create" aninhado: cria as mensagens junto com o atendimento
        mensagens: {
          create: exemplo.mensagens.map(([remetente, texto], i) => ({
            remetente,
            texto,
            enviadaEm: minutosAtras(exemplo.espera + 3 - i),
          })),
        },
      },
    });
  }
  console.log(`Criados ${exemplos.length} atendimentos de exemplo.`);
}

console.log(
  'Pronto! Central: "danilo" (admin), "juliana", "fernanda" · Enfermagem: "patricia" · ' +
    'Financeiro: "roberto". Senha: a do SEED_SENHA.'
);
await prisma.$disconnect();
