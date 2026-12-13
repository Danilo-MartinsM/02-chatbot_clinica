// ============================================================
// demo-popular.js — cria conversas de DEMONSTRAÇÃO (tudo inventado).
//
// Roda logo depois do demo-resetar.js:   npm run demo
//   (= zera o banco de desenvolvimento e cria tudo de novo, com as datas de HOJE)
//
// O que cria, na Central de Atendimento (o setor da conta "danilo"):
//   - Com a IA: 3 conversas no meio da triagem
//   - Aguardando: 5 na fila, com esperas de 3 a 48 min (cores normal, laranja e
//     vermelho), mensagens não lidas e 1 urgência
//   - Atendendo: 4 com o Danilo
//   - Resolvidos: ~120 encerradas nos últimos 30 dias, com etiquetas, notas internas,
//     reações, citações e avaliações (para as Métricas ficarem com cara de verdade)
//   - 2 conversas transferidas da Central para o Financeiro e para a Enfermagem
//   - 3 contatos com conversas anteriores (para mostrar o histórico)
//
// Nomes, telefones (5500...), carteirinhas e endereços são TODOS inventados.
// Nenhuma foto nem arquivo: só texto.
//
// Atenção: os telefones 5500... não existem. Se você responder uma dessas conversas
// durante a demonstração, o envio pelo WhatsApp vai falhar (aparece o aviso de erro).
// ============================================================
import { prisma } from "../src/db.js";
import { dadosDaClinica } from "../src/clinica.js";
import { PERGUNTA_AVALIACAO, AGRADECIMENTO_AVALIACAO } from "../src/regras.js";
import { motivoParaRecusar, CONTA_QUE_FICA } from "./demo-resetar.js";

const recusa = motivoParaRecusar(process.env.DATABASE_URL, process.env.NODE_ENV);
if (recusa) {
  console.error(`Recusado: ${recusa}`);
  process.exit(1);
}
if ((await prisma.atendimento.count()) > 0) {
  console.error("O banco já tem conversas. Rode \"npm run demo\" (ele zera antes de criar).");
  process.exit(1);
}

const CLINICA = dadosDaClinica().nome;
const AGORA = new Date();
const danilo = await prisma.atendente.findUnique({ where: { usuario: CONTA_QUE_FICA } });
const [central, enfermagem, financeiro] = await Promise.all([
  prisma.setor.findUniqueOrThrow({ where: { id: danilo.setorId } }),
  prisma.setor.findFirstOrThrow({ where: { nome: "Enfermagem" } }),
  prisma.setor.findFirstOrThrow({ where: { nome: "Financeiro" } }),
]);

// A Central pede a nota no fim (para a demonstração mostrar as avaliações)
await prisma.setor.update({ where: { id: central.id }, data: { pedirAvaliacao: true } });

// ---------- Etiquetas (só cria as que ainda não existem) ----------
const ETIQUETAS = {
  [central.id]: [
    ["Agendado", "verde"], ["Retorno", "azul"], ["Aguardando plano", "laranja"],
    ["Urgente revisado", "vermelho"], ["Orçamento", "roxo"], ["Materiais", "amarelo"],
  ],
  [financeiro.id]: [["Financeiro pendente", "laranja"], ["Boleto enviado", "verde"]],
  [enfermagem.id]: [["Escala", "azul"], ["Curativo", "rosa"]],
};
const etiquetaId = {}; // "setorId:nome" → id
for (const [setorId, lista] of Object.entries(ETIQUETAS)) {
  for (const [nome, cor] of lista) {
    const e = await prisma.etiqueta.upsert({
      where: { setorId_nome: { setorId: Number(setorId), nome } },
      update: {},
      create: { setorId: Number(setorId), nome, cor },
    });
    etiquetaId[`${setorId}:${nome}`] = e.id;
  }
}

// ---------- Ajudantes de data ----------
const minutosAtras = (n) => new Date(AGORA.getTime() - n * 60000);
// Uma data N minutos depois de outra
const somar = (data, minutos) => new Date(data.getTime() + minutos * 60000);
// "há N dias, às HH:MM" no relógio local
function diaHora(diasAtras, hora, minuto = 0) {
  const d = new Date(AGORA);
  d.setDate(d.getDate() - diasAtras);
  d.setHours(hora, minuto, 0, 0);
  return d;
}

// ---------- Contatos (todos inventados) ----------
// tipo: FAMILIAR, PACIENTE ou MEDICO (profissional de saúde)
let ultimoTelefone = 0;
// Cria um contato fictício. O telefone começa com 5500 (número que não existe) e muda para cada um.
const C = (nome, perfil, tipo, extra = {}) => ({
  nome, perfil, tipo, primeiro: nome.split(" ")[0],
  telefone: `550099${String(1000000 + ++ultimoTelefone * 7919).slice(-7)}`, ...extra,
});
const contatos = {
  carla: C("Carla Mendonça", "Carla 🌻", "FAMILIAR", { paciente: "Zuleide Mendonça", lig: "filha da Dona Zuleide", parentesco: "filha", nasc: "1941-03-12" }),
  rogerio: C("Rogério Tavares", "Rogério T.", "FAMILIAR", { paciente: "Arlindo Tavares", lig: "filho do seu Arlindo", parentesco: "filho", nasc: "1938-07-02" }),
  helena: C("Helena Brandão", "Helena", "PACIENTE", { nasc: "1956-11-20" }),
  marcos: C("Marcos Vinícius Prado", "Marcos Prado", "FAMILIAR", { paciente: "Iolanda Prado", lig: "neto da Dona Iolanda", parentesco: "neto", nasc: "1935-01-28" }),
  dra_luiza: C("Luíza Fontenelle", "Dra. Luíza Fontenelle", "MEDICO", { paciente: "Ernesto Gouveia", profissao: "médica geriatra", registro: "CRM 000000" }),
  sonia: C("Sônia Aparecida Lima", "Sônia", "FAMILIAR", { paciente: "Benedito Lima", lig: "esposa do Benedito", parentesco: "esposa", nasc: "1947-05-09" }),
  wagner: C("Wagner Siqueira", "Wagner", "PACIENTE", { nasc: "1962-08-14" }),
  patricia: C("Patrícia Nogueira", "Paty Nogueira", "FAMILIAR", { paciente: "Olga Nogueira", lig: "filha da Dona Olga", parentesco: "filha", nasc: "1944-12-01" }),
  tec_jefferson: C("Jefferson Alves", "Jeff Alves", "MEDICO", { profissao: "técnico de enfermagem", registro: "COREN 000000" }),
  denise: C("Denise Carvalho", "Denise C.", "FAMILIAR", { paciente: "Antônio Carvalho", lig: "filha do seu Antônio", parentesco: "filha", nasc: "1940-04-17" }),
  gustavo: C("Gustavo Peixoto", "Gustavo", "FAMILIAR", { paciente: "Maria das Dores Peixoto", lig: "filho da Dona Maria das Dores", parentesco: "filho", nasc: "1939-09-23" }),
  lurdes: C("Maria de Lurdes Fagundes", "Lurdinha", "PACIENTE", { nasc: "1950-02-06" }),
  fisio_renata: C("Renata Quintela", "Renata Fisio", "MEDICO", { paciente: "Zuleide Mendonça", profissao: "fisioterapeuta", registro: "CREFITO 000000" }),
  claudio: C("Cláudio Bittencourt", "Cláudio B.", "FAMILIAR", { paciente: "Ivone Bittencourt", lig: "marido da Ivone", parentesco: "marido", nasc: "1958-10-30" }),
  aline: C("Aline Furtado", "Aline", "FAMILIAR", { paciente: "José Furtado", lig: "sobrinha do seu José", parentesco: "sobrinha", nasc: "1936-06-11" }),
  ricardo: C("Ricardo Albuquerque", "Ricardo A.", "PACIENTE", { nasc: "1968-03-03" }),
  vanessa: C("Vanessa Rocha", "Vanessa 💜", "FAMILIAR", { paciente: "Geraldo Rocha", lig: "filha do seu Geraldo", parentesco: "filha", nasc: "1945-08-08" }),
  edson: C("Edson Matos", "Edson", "FAMILIAR", { paciente: "Clarice Matos", lig: "filho da Dona Clarice", parentesco: "filho", nasc: "1942-12-25" }),
  tereza: C("Tereza Cristina Duarte", "Tereza", "PACIENTE", { nasc: "1953-07-19" }),
  dr_paulo: C("Paulo Henrique Sampaio", "Dr. Paulo Sampaio", "MEDICO", { paciente: "Iolanda Prado", profissao: "médico clínico", registro: "CRM 000000" }),
  fabiana: C("Fabiana Teles", "Fabi Teles", "FAMILIAR", { paciente: "Nair Teles", lig: "filha da Dona Nair", parentesco: "filha", nasc: "1937-04-04" }),
  joao: C("João Batista Moura", "João Moura", "PACIENTE", { nasc: "1959-01-15" }),
  simone: C("Simone Arruda", "Simone", "FAMILIAR", { paciente: "Osvaldo Arruda", lig: "filha do seu Osvaldo", parentesco: "filha", nasc: "1943-10-02" }),
  leandro: C("Leandro Pacheco", "Leandro", "FAMILIAR", { paciente: "Dirce Pacheco", lig: "filho da Dona Dirce", parentesco: "filho", nasc: "1946-03-27" }),
  beatriz: C("Beatriz Lacerda", "Bia Lacerda", "FAMILIAR", { paciente: "Hélio Lacerda", lig: "neta do seu Hélio", parentesco: "neta", nasc: "1934-11-11" }),
  nelson: C("Nelson Guimarães", "Nelson G.", "PACIENTE", { nasc: "1955-05-21" }),
  camila: C("Camila Freitas", "Camila", "FAMILIAR", { paciente: "Rosa Freitas", lig: "filha da Dona Rosa", parentesco: "filha", nasc: "1948-09-14" }),
  enf_marta: C("Marta Gusmão", "Marta Gusmão", "MEDICO", { paciente: "Benedito Lima", profissao: "enfermeira", registro: "COREN 000000" }),
  otavio: C("Otávio Rangel", "Otávio", "FAMILIAR", { paciente: "Lúcia Rangel", lig: "filho da Dona Lúcia", parentesco: "filho", nasc: "1949-02-19" }),
  priscila: C("Priscila Domingues", "Pri Domingues", "FAMILIAR", { paciente: "Augusto Domingues", lig: "filha do seu Augusto", parentesco: "filha", nasc: "1940-06-30" }),
};

const idDoContato = {};
const idDoPaciente = {};
const carteirinhaDoPaciente = {};
let carteirinha = 104512;
const RUAS = ["Rua das Acácias", "Rua dos Ipês", "Av. das Palmeiras", "Rua Jacarandá", "Rua dos Girassóis", "Travessa das Orquídeas"];
for (const [chave, c] of Object.entries(contatos)) {
  const contato = await prisma.contato.create({
    data: { nome: c.nome, nomePerfil: c.perfil, telefone: c.telefone, tipo: c.tipo, criadoEm: diaHora(40, 9) },
  });
  idDoContato[chave] = contato.id;
  // Paciente: o próprio contato (PACIENTE) ou quem ele cuida (familiar e alguns profissionais)
  const nomePaciente = c.tipo === "PACIENTE" ? c.nome : c.paciente;
  if (!nomePaciente) continue;
  c.paciente = nomePaciente;
  // Dois contatos podem cuidar do MESMO paciente (ex.: a filha e a fisioterapeuta): reaproveita
  c.carteirinha = carteirinhaDoPaciente[nomePaciente] ??= `LS-${carteirinha++}`;
  const endereco = `${RUAS[carteirinha % RUAS.length]}, ${100 + (carteirinha % 9) * 37} — Jardim Primavera`;
  const pacienteId =
    idDoPaciente[nomePaciente] ?? (await prisma.paciente.create({
      data: {
        nome: nomePaciente, numeroCarteirinha: c.carteirinha, endereco,
        dataNascimento: c.nasc ? new Date(`${c.nasc}T12:00:00`) : null,
      },
    })).id;
  idDoPaciente[nomePaciente] = pacienteId;
  await prisma.vinculo.create({
    data: {
      contatoId: contato.id, pacienteId,
      parentesco: c.tipo === "PACIENTE" ? "o próprio paciente" : c.parentesco ?? c.profissao,
    },
  });
}

// ---------- Triagem da IA (o começo de quase toda conversa) ----------
const pp = (c) => c.paciente?.split(" ")[0]; // primeiro nome do paciente
// "Dona Maria" / "seu José" — como a atendente fictícia se refere ao paciente
const tratamento = (c) => (/^(Zuleide|Iolanda|Olga|Maria|Nair|Dirce|Rosa|Lúcia|Clarice|Ivone)/.test(c.paciente ?? "") ? "Dona" : "seu");

// As primeiras mensagens de uma conversa: o contato chega e a IA faz a triagem.
// Cada passo é [quem, texto, minutos depois do anterior].
function triagem(c, primeiraMensagem, motivo) {
  const passos = [
    ["c", primeiraMensagem, 0],
    ["ia", `Olá! Eu sou a assistente virtual da ${CLINICA} 😊 Para te encaminhar à pessoa certa, me conta: qual é o seu nome? Você é o paciente, um familiar ou um profissional de saúde?`, 0.3],
  ];
  if (c.tipo === "PACIENTE") {
    passos.push(["c", `Sou o próprio paciente, ${c.nome}`, 2]);
    passos.push(["ia", `Obrigada, ${c.primeiro}! Você tem o número da sua carteirinha do plano? Se não tiver em mãos, pode seguir sem.`, 0.2]);
    passos.push(["c", c.carteirinha, 3]);
  } else if (c.tipo === "MEDICO") {
    passos.push(["c", `${c.nome}, ${c.profissao}${c.paciente ? ` que acompanha o paciente ${c.paciente}` : ""}`, 2]);
    passos.push(["ia", `Obrigada, ${c.primeiro}. Pode me dizer o seu registro profissional e, em poucas palavras, o que você precisa?`, 0.2]);
    passos.push(["c", `${c.registro}. ${motivo}`, 3]);
  } else {
    passos.push(["c", `Sou ${c.nome}, ${c.lig}`, 2]);
    passos.push(["ia", `Obrigada, ${c.primeiro}! Qual é o número da carteirinha de ${tratamento(c) === "Dona" ? "Dona" : "seu"} ${pp(c)}? Se não tiver em mãos, pode pular.`, 0.2]);
    passos.push(["c", `${c.carteirinha}`, 4]);
  }
  passos.push(["ia", `Perfeito, ${c.primeiro}. Já passei as informações para a nossa equipe. Em instantes uma atendente continua por aqui. 🙏`, 0.2]);
  passos.push(["fila", 0]);
  return passos;
}

// O que a IA anotou (aparece no painel ao lado da conversa)
function dadosDa(c, motivo) {
  return {
    nomeContato: c.nome, parentesco: c.tipo === "FAMILIAR" ? c.parentesco : "",
    nomePaciente: c.paciente ?? "", carteirinha: c.carteirinha ?? "", cpf: "", dataNascimento: "",
    endereco: "", motivo, profissao: c.profissao ?? "", registroProfissional: c.registro ?? "",
  };
}

// ---------- Roteiros (o que acontece depois da triagem) ----------
// Cada passo: [quem, texto, minutos depois do anterior, opções]
//   quem: "c" contato · "ia" robô · "d" Danilo · "n" nota interna
//   marcos: ["fila"] entrou na fila · ["assumiu"] Danilo assumiu · ["fechou"] encerrou
//   opções: { reacao: "🙏", deContato: true }  · { cita: 1 } responde citando a mensagem N para trás
const ROTEIROS = {
  curativo: (c) => ({
    motivo: `Curativo de lesão por pressão (${pp(c)})`,
    resumo: `${c.primeiro} (${c.parentesco}) pede visita de enfermagem para curativo de lesão por pressão no calcanhar de ${pp(c)}. Curativo atual feito há 3 dias.`,
    etiquetas: ["Agendado"],
    passos: [
      ...triagem(c, `Olá! Preciso de alguém para fazer o curativo da ferida do calcanhar ${tratamento(c) === "Dona" ? "da minha mãe" : "do meu pai"}`, "curativo"),
      ["assumiu", 6],
      ["d", `Olá, ${c.primeiro}! Aqui é o Danilo. Vou ver a agenda da enfermagem para o curativo de ${tratamento(c)} ${pp(c)}. O último curativo foi quando?`, 0.5],
      ["c", "Foi na segunda, a técnica disse que precisava trocar a cada 3 dias", 3],
      ["d", "Certo! Consigo uma visita amanhã entre 9h e 11h. Pode ser?", 4],
      ["c", "Pode sim, perfeito", 2],
      ["d", "Agendado ✅ A técnica leva o material do curativo. Qualquer mudança na ferida (vermelhidão, cheiro ou secreção), avise a gente por aqui.", 1, { cita: 1 }],
      ["c", "Muito obrigada!!", 2, { reacao: "🙏", deContato: true, emQual: 1 }],
      ["fechou", 2],
    ],
  }),
  sonda: (c) => ({
    motivo: "Troca de sonda vesical de demora",
    resumo: `Troca de sonda vesical de ${pp(c)} vence esta semana. ${c.primeiro} pede agendamento com a enfermeira.`,
    etiquetas: ["Agendado"],
    passos: [
      ...triagem(c, "Oi, bom dia. A sonda vence sexta, quem vem trocar?", "troca de sonda"),
      ["assumiu", 11],
      ["d", `Olá, ${c.primeiro}! Danilo aqui. A troca da sonda de ${tratamento(c)} ${pp(c)} fica com a enfermeira. Ela tem horário na quinta às 14h ou na sexta às 8h30.`, 1],
      ["c", "Sexta 8h30 é melhor, estou em casa", 5],
      ["d", "Combinado: sexta às 8h30 ✅ Deixem separada a bolsa coletora nova que chegou no último kit, por favor.", 1],
      ["n", "Confirmar com a Enfermagem se o kit de sonda nº 16 está no estoque do paciente.", 1],
      ["c", "Tá separada sim. Obrigado", 3],
      ["fechou", 1],
    ],
  }),
  fisio: (c) => ({
    motivo: "Reagendar sessão de fisioterapia",
    resumo: `${c.primeiro} quer mudar a sessão de fisioterapia motora de terça para quinta por causa de uma consulta.`,
    etiquetas: ["Agendado"],
    passos: [
      ...triagem(c, "Olá, preciso remarcar a fisioterapia de terça", "reagendar fisioterapia"),
      ["assumiu", 4],
      ["d", `Olá, ${c.primeiro}! Sem problema. Para quando você prefere?`, 0.5],
      ["c", "Pode ser quinta à tarde? Na terça tenho consulta no cardiologista", 2],
      ["d", "Quinta às 15h está livre com a mesma fisioterapeuta. Já deixei marcado 👍", 6],
      ["c", "Ótimo, obrigado!", 1, { reacao: "👍", deContato: true, emQual: 1 }],
      ["fechou", 1],
    ],
  }),
  medicacao: (c) => ({
    motivo: "Dúvida sobre horário de antibiótico",
    resumo: `${c.primeiro} tem dúvida se pode dar o antibiótico de ${pp(c)} junto com o leite. Encaminhar para orientação da enfermagem.`,
    etiquetas: ["Retorno"],
    passos: [
      ...triagem(c, "Olá, tenho uma dúvida sobre o remédio novo que o médico passou", "dúvida de medicação"),
      ["assumiu", 3],
      ["d", `Olá, ${c.primeiro}! Pode me contar qual é a dúvida?`, 0.5],
      ["c", "O antibiótico é de 8 em 8 horas. Posso dar junto com o leite da manhã?", 2],
      ["n", "Orientação de medicação: passar para a enfermeira responsável antes de responder.", 1],
      ["d", "Boa pergunta! Alguns antibióticos não podem ser tomados com leite. Já pedi para a nossa enfermeira te ligar ainda hoje para orientar certinho, combinado?", 4, { cita: 2 }],
      ["c", "Combinado, fico aguardando", 2],
      ["d", "A enfermeira já te ligou e anotou no prontuário: dar 1 hora antes do leite. Qualquer coisa, estamos por aqui.", 70],
      ["c", "Isso, ela me explicou tudo. Obrigada!", 5],
      ["fechou", 1],
    ],
  }),
  plano: (c) => ({
    motivo: "Autorização do plano para home care",
    resumo: `${c.primeiro} pergunta sobre a autorização do plano para iniciar o home care de ${pp(c)} após a alta hospitalar.`,
    etiquetas: ["Aguardando plano"],
    passos: [
      ...triagem(c, "Olá, o plano já autorizou o home care?", "autorização do plano"),
      ["assumiu", 8],
      ["d", `Olá, ${c.primeiro}! Danilo aqui. O pedido foi enviado ao plano na quarta. O prazo deles é de até 5 dias úteis.`, 1],
      ["c", "Nossa, ainda tudo isso? A alta é na segunda", 3],
      ["d", "Entendo a preocupação. Vou ligar no plano hoje pedindo prioridade por causa da alta, e te aviso aqui assim que tiver resposta.", 2],
      ["n", "Ligar para a central de autorizações do plano e pedir urgência (alta prevista para segunda).", 1],
      ["c", "Obrigada, fico no aguardo", 4],
      ["fechou", 3],
    ],
  }),
  relatorio: (c) => ({
    motivo: `Relatório de evolução do paciente ${c.paciente ?? ""}`.trim(),
    resumo: `${c.profissao} ${c.nome} solicita o relatório de evolução de enfermagem dos últimos 15 dias para a consulta de retorno.`,
    etiquetas: ["Retorno"],
    passos: [
      ...triagem(c, "Olá. Preciso do relatório de evolução de enfermagem do paciente", "Preciso do relatório de evolução dos últimos 15 dias para o retorno."),
      ["assumiu", 9],
      ["d", `Olá, ${c.primeiro}! Vou pedir à enfermagem o relatório dos últimos 15 dias. Envio em PDF por aqui até amanhã às 12h, pode ser?`, 1],
      ["c", "Pode sim. Se puder incluir sinais vitais e balanço hídrico, ajuda bastante", 4],
      ["d", "Incluo sim. Obrigado!", 1],
      ["n", "Pedir à enfermeira de referência o relatório com sinais vitais + balanço hídrico.", 1],
      ["fechou", 2],
    ],
  }),
  orcamento: (c) => ({
    motivo: "Orçamento de cuidadora 12h",
    resumo: `${c.primeiro} quer orçamento de cuidadora 12 horas (diurno) para ${pp(c)}, a partir do mês que vem.`,
    etiquetas: ["Orçamento"],
    passos: [
      ...triagem(c, "Oi! Vocês têm cuidadora de 12 horas? Queria um orçamento", "orçamento de cuidadora"),
      ["assumiu", 5],
      ["d", `Oi, ${c.primeiro}! Temos sim. Para montar o orçamento: seria de segunda a sexta ou todos os dias? E em que horário?`, 0.5],
      ["c", "Segunda a sábado, das 7h às 19h", 3],
      ["d", "Perfeito. Nossa comercial vai te enviar o orçamento por e-mail até amanhã. Qual e-mail posso passar?", 2],
      ["c", "Pode mandar por aqui mesmo", 2],
      ["d", "Combinado, mando por aqui 😊", 1, { reacao: "❤️", deContato: false, emQual: 1 }],
      ["fechou", 1],
    ],
  }),
  materiais: (c) => ({
    motivo: "Entrega de materiais atrasada",
    resumo: `A entrega mensal de fraldas e luvas para ${pp(c)} não chegou. ${c.primeiro} pede previsão.`,
    etiquetas: ["Materiais"],
    passos: [
      ...triagem(c, "Olá, a entrega das fraldas não chegou ainda", "entrega de materiais"),
      ["assumiu", 14],
      ["d", `Olá, ${c.primeiro}! Peço desculpas pelo atraso. Vou verificar com a logística agora.`, 1],
      ["d", "A entrega saiu hoje cedo e deve chegar até as 16h. São 3 pacotes de fralda G e 2 caixas de luvas.", 12],
      ["c", "Ah que bom, obrigado. Tô quase sem", 3],
      ["fechou", 2],
    ],
  }),
  fono: (c) => ({
    motivo: "Avaliação de fonoaudiologia (engasgos)",
    resumo: `${pp(c)} está engasgando com líquidos. ${c.primeiro} pede avaliação de fonoaudiologia.`,
    etiquetas: ["Agendado", "Retorno"],
    passos: [
      ...triagem(c, "Olá, minha mãe tem engasgado quando toma água. Vocês têm fono?", "avaliação de fonoaudiologia"),
      ["assumiu", 7],
      ["d", `Olá, ${c.primeiro}! Temos sim. Enquanto isso, ofereça líquidos devagar, com ela bem sentada. Consigo a avaliação da fono na quarta às 10h.`, 1],
      ["c", "Pode marcar. Ela precisa de pedido médico?", 4],
      ["d", "Para o plano autorizar, sim. Se tiver o pedido, me manda foto por aqui. Se não tiver, a nossa médica faz na visita.", 2],
      ["c", "Vou ver com o médico dela e te mando", 3],
      ["fechou", 30],
    ],
  }),
  alta: (c) => ({
    motivo: "Início de home care após alta hospitalar",
    resumo: `${pp(c)} recebe alta na sexta. ${c.primeiro} quer saber como funciona o início do home care e quais documentos levar.`,
    etiquetas: ["Orçamento", "Aguardando plano"],
    passos: [
      ...triagem(c, "Olá, meu pai vai ter alta e o médico indicou home care. Como funciona?", "início de home care após alta"),
      ["assumiu", 10],
      ["d", `Olá, ${c.primeiro}! Funciona assim: 1) nossa enfermeira faz uma visita de avaliação, 2) montamos o plano de cuidados e 3) enviamos ao plano de saúde para autorizar.`, 1],
      ["c", "E o que eu preciso mandar?", 3],
      ["d", "O relatório de alta, a prescrição médica e a carteirinha. Pode mandar foto por aqui quando tiver.", 1],
      ["c", "Ok, assim que sair a alta eu mando", 4],
      ["fechou", 2],
    ],
  }),
  boleto: (c) => ({
    motivo: "Segunda via de boleto",
    resumo: `${c.primeiro} pede a segunda via do boleto deste mês.`,
    etiquetas: ["Retorno"],
    passos: [
      ...triagem(c, "Olá, preciso da segunda via do boleto", "segunda via de boleto"),
      ["assumiu", 4],
      ["d", `Olá, ${c.primeiro}! O Financeiro já gerou a segunda via, com vencimento para o dia 20 sem juros. Vou te mandar o código de barras aqui.`, 3],
      ["c", "Obrigado!", 2],
      ["fechou", 1],
    ],
  }),
  escala: (c) => ({
    motivo: "Confirmação de escala de plantão",
    resumo: `${c.profissao} ${c.nome} confirma a escala de plantão do fim de semana.`,
    etiquetas: ["Retorno"],
    passos: [
      ...triagem(c, "Olá, queria confirmar meu plantão de sábado", "Confirmar escala de sábado."),
      ["assumiu", 3],
      ["d", `Olá, ${c.primeiro}! Confirmado: sábado das 7h às 19h no paciente do Jardim Primavera.`, 1],
      ["c", "Show, obrigado", 1],
      ["fechou", 1],
    ],
  }),
};

// (Os cumprimentos são neutros, "Olá"/"Oi": a demonstração pode ser criada a qualquer hora.)

// ---------- Cria UMA conversa no banco ----------
// cfg: contato, roteiro (ou passos), status, setor, quando (Date do 1º passo)
//      ou ancoraFila (Date em que entrou na fila) ou ancoraFim (Date do último passo)
async function criarConversa(cfg) {
  const c = contatos[cfg.contato];
  const r = cfg.roteiro ? ROTEIROS[cfg.roteiro](c) : { motivo: cfg.motivo, resumo: cfg.resumo, etiquetas: cfg.etiquetas ?? [], passos: cfg.passos };
  const passos = cfg.passos ?? r.passos;
  if (cfg.extra) passos.push(...cfg.extra);

  // 1º: calcula os horários relativos (minutos desde o começo)
  let t = 0;
  const linha = passos.map(([quem, texto, depois, opcoes]) => {
    if (typeof texto === "number") [depois, texto] = [texto, ""]; // marcos: ["fila", 5]
    t += depois ?? 0;
    return { quem, texto, t, opcoes: opcoes ?? {} };
  });
  // 2º: ancora no relógio de verdade
  let inicio = cfg.quando;
  if (cfg.ancoraFila) inicio = somar(cfg.ancoraFila, -linha.find((p) => p.quem === "fila").t);
  if (cfg.ancoraFim) inicio = somar(cfg.ancoraFim, -linha.at(-1).t);
  // em(p) = a data de verdade de um passo; marco("fila") = acha um passo especial pelo nome
  const em = (p) => somar(inicio, p.t);
  const marco = (nome) => linha.find((p) => p.quem === nome);

  const status = cfg.status;
  const fechou = marco("fechou");
  const nota = status === "FECHADO" ? cfg.avaliacao : null;
  const atendimento = await prisma.atendimento.create({
    data: {
      status,
      setorId: (cfg.setor ?? central).id,
      setorEntradaId: (cfg.entrada ?? cfg.setor ?? central).id,
      contatoId: idDoContato[cfg.contato],
      pacienteId: c.paciente && status !== "IA_ATENDENDO" ? idDoPaciente[c.paciente] : null,
      atendenteId: marco("assumiu") && status !== "AGUARDANDO" ? danilo.id : null,
      canal: "WHATSAPP",
      urgente: Boolean(cfg.urgente),
      resumoIA: status === "IA_ATENDENDO" ? null : r.resumo,
      dadosColetados: status === "IA_ATENDENDO" ? null : dadosDa(c, r.motivo),
      triagem: status === "IA_ATENDENDO" ? null : cfg.triagem ?? "CONCLUIDA",
      criadoEm: em(linha[0]),
      aguardandoDesde: marco("fila") ? em(marco("fila")) : null,
      assumidoEm: marco("assumiu") ? em(marco("assumiu")) : null,
      fechadoEm: fechou ? em(fechou) : null,
      naoLidas: cfg.naoLidas ?? 0,
      avaliacaoPedidaEm: nota ? em(fechou) : null,
      avaliacao: nota ?? null,
      avaliadoEm: nota ? somar(em(fechou), 6) : null,
    },
  });

  // Mensagens (os marcos não viram mensagem)
  const criadas = [];
  const remetente = { c: "CONTATO", ia: "IA", d: "ATENDENTE", n: "SISTEMA" };
  for (const p of linha) {
    if (!remetente[p.quem]) continue;
    const doPainel = p.quem === "d" || p.quem === "ia";
    const ultima = p === linha.at(-1);
    const m = await prisma.mensagem.create({
      data: {
        atendimentoId: atendimento.id,
        remetente: remetente[p.quem],
        atendenteId: p.quem === "d" || p.quem === "n" ? danilo.id : null,
        texto: p.texto,
        enviadaEm: em(p),
        statusEntrega: doPainel ? (ultima && status !== "FECHADO" ? "ENTREGUE" : "LIDA") : null,
        respondeAId: p.opcoes.cita ? criadas[criadas.length - p.opcoes.cita]?.id : null,
      },
    });
    criadas.push(m);
    // Reação: em qual mensagem (N para trás, contando esta como 0)
    if (p.opcoes.reacao) {
      const alvo = criadas[criadas.length - 1 - (p.opcoes.emQual ?? 0)];
      await prisma.reacao.create({
        data: {
          mensagemId: alvo.id, emoji: p.opcoes.reacao, deContato: p.opcoes.deContato,
          atendenteId: p.opcoes.deContato ? null : danilo.id, criadoEm: em(p),
        },
      });
    }
  }
  // A avaliação: o robô pergunta ao encerrar e o contato responde
  if (nota) {
    await prisma.mensagem.createMany({
      data: [
        { atendimentoId: atendimento.id, remetente: "IA", texto: PERGUNTA_AVALIACAO, enviadaEm: em(fechou), statusEntrega: "LIDA" },
        { atendimentoId: atendimento.id, remetente: "CONTATO", texto: String(nota), enviadaEm: somar(em(fechou), 6) },
        { atendimentoId: atendimento.id, remetente: "IA", texto: AGRADECIMENTO_AVALIACAO, enviadaEm: somar(em(fechou), 6.1), statusEntrega: "LIDA" },
      ],
    });
  }
  // Etiquetas (as do setor onde a conversa está)
  for (const nome of cfg.etiquetas ?? r.etiquetas ?? []) {
    const id = etiquetaId[`${(cfg.setor ?? central).id}:${nome}`];
    if (id) await prisma.atendimentoEtiqueta.create({ data: { atendimentoId: atendimento.id, etiquetaId: id, aplicadaEm: em(linha.at(-1)) } });
  }
  return atendimento;
}

// =====================================================================
// RESOLVIDOS: ~30 conversas encerradas nos últimos 30 dias
// [dias atrás, hora, minuto, contato, roteiro, nota (ou null), triagem]
// =====================================================================
const ENCERRADAS = [
  [29, 9, 12, "gustavo", "orcamento", 5], [29, 14, 40, "aline", "materiais", null],
  [28, 10, 5, "sonia", "sonda", 5], [27, 16, 20, "ricardo", "fisio", null],
  [26, 8, 45, "carla", "curativo", 5], [26, 11, 30, "dr_paulo", "relatorio", null],
  [25, 15, 10, "vanessa", "plano", 3, "PEDIU_HUMANO"], [22, 9, 50, "edson", "materiais", 4],
  [22, 13, 15, "tereza", "fisio", 5], [21, 10, 40, "fabiana", "fono", null],
  [20, 17, 5, "joao", "boleto", 4], [19, 9, 25, "simone", "alta", 5, "PEDIU_HUMANO"],
  [19, 14, 0, "leandro", "curativo", null], [18, 11, 20, "beatriz", "orcamento", 4],
  [15, 8, 35, "nelson", "medicacao", 5], [15, 15, 45, "camila", "sonda", 2],
  [14, 10, 10, "enf_marta", "relatorio", null], [13, 9, 0, "otavio", "plano", 4],
  [12, 16, 30, "priscila", "sonda", 5], [11, 10, 55, "claudio", "materiais", null],
  [8, 9, 15, "denise", "alta", 5], [8, 14, 20, "lurdes", "fisio", null, "PEDIU_HUMANO"],
  [7, 11, 0, "rogerio", "medicacao", 4], [6, 10, 30, "carla", "materiais", 5],
  [5, 15, 15, "helena", "boleto", null], [5, 9, 40, "tec_jefferson", "escala", null],
  [4, 13, 5, "gustavo", "curativo", 5], [1, 10, 20, "sonia", "plano", 4],
  [1, 15, 50, "fisio_renata", "relatorio", null], [0, 8, 30, "aline", "orcamento", 5],
];
for (const [dias, h, m, contato, roteiro, nota, triagemFim] of ENCERRADAS) {
  await criarConversa({
    contato, roteiro, status: "FECHADO", quando: diaHora(dias, h, m),
    avaliacao: nota, triagem: triagemFim ?? "CONCLUIDA",
  });
}

// Mais conversas encerradas, espalhadas nos dias úteis, para o gráfico "Conversas por dia"
// ter altos e baixos de verdade. Cada contato só recebe roteiros que combinam com ele
// (ex.: "meu pai teve alta" só para quem cuida de um senhor).
function roteirosQueCombinam(c) {
  if (c.tipo === "PACIENTE") return ["fisio", "medicacao", "boleto", "plano"];
  if (c.tipo === "MEDICO") return c.profissao === "técnico de enfermagem" ? ["escala"] : ["relatorio"];
  const lista = ["curativo", "sonda", "plano", "orcamento", "materiais", "medicacao", "boleto"];
  lista.push(tratamento(c) === "Dona" ? "fono" : "alta");
  return lista;
}
const POR_DIA = [3, 4, 2, 5, 3, 6, 4, 2, 5, 3]; // quantas a mais em cada dia útil (vai girando)
const NOTAS = [5, 4, null, 5, 5, null, 4, 3, 5, null, 4, 5]; // a maioria 4 e 5; null = não respondeu
const HORAS = [8, 9, 10, 11, 13, 14, 15, 16, 17];
const chaves = Object.keys(contatos);
let n = 0;
for (let dias = 29; dias >= 1; dias--) {
  const semana = diaHora(dias, 12).getDay(); // 0 = domingo, 6 = sábado
  const quantas = semana === 0 ? 0 : semana === 6 ? 1 : POR_DIA[dias % POR_DIA.length];
  for (let i = 0; i < quantas; i++, n++) {
    const contato = chaves[(n * 7) % chaves.length];
    const opcoes = roteirosQueCombinam(contatos[contato]);
    await criarConversa({
      contato, roteiro: opcoes[n % opcoes.length], status: "FECHADO",
      quando: diaHora(dias, HORAS[(n * 5 + i) % HORAS.length], (n * 13) % 60),
      avaliacao: NOTAS[n % NOTAS.length], triagem: n % 9 === 4 ? "PEDIU_HUMANO" : "CONCLUIDA",
    });
  }
}

// Uma urgência antiga, já resolvida (etiqueta "Urgente revisado")
const urgenciaAntiga = contatos.marcos;
await criarConversa({
  contato: "marcos", status: "FECHADO", quando: diaHora(10, 21, 10), urgente: true, triagem: "URGENTE", avaliacao: 5,
  motivo: "Queda em casa", etiquetas: ["Urgente revisado"],
  resumo: `URGENTE: ${urgenciaAntiga.primeiro} relata que ${pp(urgenciaAntiga)} caiu no banheiro e bateu a cabeça. Orientado a ligar 192.`,
  passos: [
    ["c", "Minha avó caiu no banheiro e bateu a cabeça, o que eu faço??", 0],
    ["ia", "Isso pode ser uma emergência. Ligue AGORA para o SAMU (192) ou leve ao pronto-socorro mais próximo. Já avisei a nossa equipe com prioridade.", 0.2],
    ["fila", 0],
    ["assumiu", 2],
    ["d", `${urgenciaAntiga.primeiro}, aqui é o Danilo. Vocês conseguiram falar com o SAMU? Ela está acordada e respondendo?`, 0.5],
    ["c", "Sim, o SAMU já está vindo. Ela tá acordada mas com um corte na testa", 2],
    ["d", "Ótimo que estão a caminho. Mantenha ela deitada e pressione o corte com um pano limpo. Me avise para qual hospital ela vai, por favor.", 1],
    ["n", "Avisada a enfermeira de plantão. Acompanhar a alta para reavaliar o plano de cuidados.", 2],
    ["c", "Vão levar para o Hospital Municipal. Obrigado pela ajuda", 25],
    ["d", "Estamos à disposição. Amanhã a enfermeira liga para saber como ela está. 🙏", 2],
    ["fechou", 3],
  ],
});

// Uma em que o Danilo assumiu antes de a IA terminar
await criarConversa({
  contato: "wagner", status: "FECHADO", quando: diaHora(3, 11, 5), triagem: "INTERROMPIDA", avaliacao: 5,
  motivo: "Remarcar visita médica", etiquetas: ["Agendado"],
  resumo: "",
  passos: [
    ["c", "Oi, preciso remarcar a visita da médica de amanhã", 0],
    ["ia", `Olá! Eu sou a assistente virtual da ${CLINICA} 😊 Qual é o seu nome? Você é o paciente, um familiar ou um profissional de saúde?`, 0.3],
    ["assumiu", 1],
    ["d", "Oi, Wagner! Aqui é o Danilo, vi sua mensagem. A médica pode passar na sexta às 10h, fica bom?", 0.5],
    ["c", "Fica ótimo, obrigado", 3],
    ["fechou", 1],
  ],
});

// =====================================================================
// ATENDENDO: 4 conversas com o Danilo agora
// =====================================================================
await criarConversa({
  contato: "patricia", motivo: "Curativo soltou", resumo: "O curativo da lesão no calcanhar de Dona Olga soltou e há um pouco de secreção. Patrícia pede visita ainda hoje.", status: "EM_ATENDIMENTO", ancoraFim: minutosAtras(2), naoLidas: 1,
  passos: [
    ...triagem(contatos.patricia, "Olá, o curativo da minha mãe soltou, alguém pode vir hoje?", "curativo soltou"),
    ["assumiu", 5],
    ["d", "Olá, Patrícia! Danilo aqui. Vou ver se a técnica que está na região consegue passar ainda hoje.", 0.5],
    ["c", "Por favor, está saindo um pouco de secreção", 2],
    ["n", "Técnica Josiane está a 15 min do endereço: verificar se ela encaixa a visita depois das 16h.", 1],
    ["d", "Consegui um encaixe hoje às 16h30. Enquanto isso, cubra com uma gaze limpa e não aperte. Pode ser?", 6],
    ["c", "Pode sim! Muito obrigada, vou deixar o portão aberto", 2],
  ],
  etiquetas: ["Agendado"],
});
await criarConversa({
  contato: "denise", roteiro: "plano", status: "EM_ATENDIMENTO", ancoraFim: minutosAtras(14),
  passos: [
    ...triagem(contatos.denise, "Oi, alguma novidade da autorização do plano do meu pai?", "autorização do plano"),
    ["assumiu", 3],
    ["d", "Oi, Denise! Ainda não. Liguei agora e o protocolo está em análise técnica. Me pediram o relatório médico atualizado.", 1],
    ["c", "Ah, o relatório eu tenho, foi feito semana passada. Te mando a foto?", 3, { cita: 1 }],
    ["d", "Manda sim, por favor. Assim que chegar, eu já encaminho ao plano. 👍", 1, { cita: 1 }],
  ],
  etiquetas: ["Aguardando plano"],
});
await criarConversa({
  contato: "dra_luiza", motivo: "Evolução de enfermagem para ajuste de dieta", resumo: "Médica geriatra Luíza Fontenelle pede a evolução de enfermagem do Sr. Ernesto Gouveia para ajustar a dieta enteral.", status: "EM_ATENDIMENTO", ancoraFim: minutosAtras(35), triagem: "CONCLUIDA",
  passos: [
    ...triagem(contatos.dra_luiza, "Olá. Preciso da evolução de enfermagem do Sr. Ernesto para ajustar a dieta", "Evolução de enfermagem para ajuste da dieta enteral."),
    ["assumiu", 6],
    ["d", "Olá, Dra. Luíza! Já pedi à enfermeira de referência. Precisa de alguma informação específica além da aceitação da dieta?", 1],
    ["c", "Glicemias capilares da última semana e se teve episódio de diarreia", 4],
    ["d", "Anotado. Envio até as 17h.", 1, { reacao: "👍", deContato: true, emQual: 0 }],
  ],
  etiquetas: ["Retorno"],
});
await criarConversa({
  contato: "claudio", motivo: "Dificuldade para engolir comprimidos", resumo: "Ivone tem dificuldade para engolir comprimidos grandes. Cláudio quer saber quais podem ser triturados.", status: "EM_ATENDIMENTO", ancoraFim: minutosAtras(6), naoLidas: 2,
  passos: [
    ...triagem(contatos.claudio, "Olá. Minha esposa está com dificuldade para engolir os comprimidos", "dificuldade para engolir"),
    ["assumiu", 9],
    ["d", "Olá, Cláudio! Danilo aqui. Ela consegue tomar líquidos normalmente ou engasga também?", 1],
    ["c", "Líquido vai bem, o problema é comprimido grande", 4],
    ["c", "O médico falou que dá pra amassar alguns, mas não sei quais", 1],
  ],
});

// =====================================================================
// AGUARDANDO: 5 na fila (esperas de 3 a 48 min) e 1 URGENTE
// =====================================================================
await criarConversa({
  contato: "otavio", status: "AGUARDANDO", ancoraFila: minutosAtras(3), naoLidas: 1, motivo: "Cadeira de banho", resumo: "Otávio pergunta se a clínica entrega cadeira de banho para Dona Lúcia.",
  passos: [
    ...triagem(contatos.otavio, "Olá, vocês entregam cadeira de banho?", "cadeira de banho"),
    ["c", "É para a minha mãe, ela não consegue mais ficar em pé no banho", 3],
  ],
  etiquetas: [],
});
await criarConversa({
  contato: "simone", status: "AGUARDANDO", ancoraFila: minutosAtras(12), naoLidas: 2, etiquetas: ["Aguardando plano"],
  motivo: "Negativa do plano para fisioterapia", resumo: "O plano negou a fisioterapia do seu Osvaldo. Simone recebeu a carta de negativa e quer saber como recorrer.",
  passos: [
    ...triagem(contatos.simone, "Oi, o plano negou a fisioterapia do meu pai, o que eu faço?", "negativa do plano para fisioterapia"),
    ["c", "Recebi a carta da negativa hoje", 4],
  ],
});
await criarConversa({
  contato: "fabiana", status: "AGUARDANDO", ancoraFila: minutosAtras(27), naoLidas: 3, triagem: "PEDIU_HUMANO",
  motivo: "Cuidadora da noite não vem", resumo: "Fabiana pediu atendente: a cuidadora noturna de Dona Nair não vai poder vir hoje.",
  passos: [
    ["c", "Quero falar com uma atendente", 0],
    ["ia", `Claro! Antes, me diz o seu nome e se você é o paciente, um familiar ou profissional de saúde? Assim eu já adianto para a equipe.`, 0.3],
    ["c", "Fabiana, filha da Dona Nair. É sobre a cuidadora da noite", 3],
    ["ia", "Obrigada, Fabiana! Já passei para a equipe. Em instantes uma atendente continua por aqui. 🙏", 0.2],
    ["fila", 0],
    ["c", "A cuidadora de hoje não vai poder vir", 6],
    ["c", "Alguém consegue me responder?", 12],
  ],
});
await criarConversa({
  contato: "leandro", status: "AGUARDANDO", ancoraFila: minutosAtras(48), naoLidas: 1,
  motivo: "Sonda saiu", resumo: "A sonda de alimentação de Dona Dirce saiu sozinha. Leandro pede orientação e visita da enfermagem.",
  passos: [
    ...triagem(contatos.leandro, "Olá, a sonda da minha mãe saiu sozinha", "sonda saiu"),
    ["c", "Ela está bem, mas está sem se alimentar desde cedo", 3],
  ],
});
// A urgência (topo da fila, com destaque vermelho)
await criarConversa({
  contato: "camila", status: "AGUARDANDO", ancoraFila: minutosAtras(1), naoLidas: 2, urgente: true, triagem: "URGENTE",
  motivo: "Falta de ar", etiquetas: [],
  resumo: "URGENTE: Dona Rosa com falta de ar e lábios arroxeados desde a manhã. Orientado ligar 192; família pede orientação da equipe.",
  passos: [
    ["c", "Minha mãe está com muita falta de ar e os lábios estão roxos", 0],
    ["ia", "Isso pode ser uma emergência. Ligue AGORA para o SAMU (192) ou leve ao pronto-socorro mais próximo. Já avisei a nossa equipe com prioridade.", 0.2],
    ["fila", 0],
    ["c", "Já liguei, estão vindo. O oxigênio dela está ligado no 2, pode aumentar?", 1],
  ],
});

// =====================================================================
// COM A IA: 3 conversas no meio da triagem
// =====================================================================
await criarConversa({
  contato: "beatriz", status: "IA_ATENDENDO", ancoraFim: minutosAtras(1),
  passos: [
    ["c", "Oi, boa tarde! Queria saber sobre fisioterapia respiratória", 0],
    ["ia", `Olá! Eu sou a assistente virtual da ${CLINICA} 😊 Para te encaminhar à pessoa certa, me conta: qual é o seu nome? Você é o paciente, um familiar ou um profissional de saúde?`, 0.3],
    ["c", "Sou a Beatriz, neta do seu Hélio", 1],
  ],
});
await criarConversa({
  contato: "nelson", status: "IA_ATENDENDO", ancoraFim: minutosAtras(4),
  passos: [
    ["c", "Olá", 0],
    ["ia", `Olá! Eu sou a assistente virtual da ${CLINICA} 😊 Para te encaminhar à pessoa certa, me conta: qual é o seu nome? Você é o paciente, um familiar ou um profissional de saúde?`, 0.3],
  ],
});
await criarConversa({
  contato: "lurdes", status: "IA_ATENDENDO", ancoraFim: minutosAtras(2),
  passos: [
    ["c", "Olá, quero agendar a coleta de sangue em casa", 0],
    ["ia", `Olá! Eu sou a assistente virtual da ${CLINICA} 😊 Qual é o seu nome? Você é o paciente, um familiar ou um profissional de saúde?`, 0.3],
    ["c", "Maria de Lurdes, sou a paciente", 2],
    ["ia", "Obrigada, Maria de Lurdes! Você tem o pedido médico do exame? Pode me dizer quais exames são?", 0.2],
  ],
});

// =====================================================================
// TRANSFERÊNCIAS: da Central para o Financeiro e para a Enfermagem
// (saem do painel da Central e ficam na fila do outro setor)
// =====================================================================
const transferencia = (para, motivo) => [
  ["n", `Danilo transferiu de ${central.nome} para ${para.nome}. Motivo: ${motivo}`, 1],
  ["ia", `Sua conversa foi encaminhada para o setor *${para.nome}*. Em breve uma atendente de lá vai te responder por aqui mesmo.`, 0.1],
];
await criarConversa({
  contato: "edson", status: "AGUARDANDO", setor: financeiro, entrada: central, ancoraFila: minutosAtras(25),
  motivo: "Boleto com valor errado", resumo: "Edson diz que o boleto veio com valor diferente do contrato.",
  etiquetas: ["Financeiro pendente"],
  passos: [
    ...triagem(contatos.edson, "Olá, o boleto veio com valor diferente do combinado", "boleto com valor errado"),
    ["assumiu", 4],
    ["d", "Olá, Edson! Vou passar para o Financeiro, que consegue conferir os valores e emitir o boleto certo.", 1],
    ...transferencia(financeiro, "boleto com valor diferente do contrato"),
  ],
});
await criarConversa({
  contato: "tec_jefferson", status: "AGUARDANDO", setor: enfermagem, entrada: central, ancoraFila: minutosAtras(9),
  motivo: "Troca de plantão", resumo: "Técnico de enfermagem Jefferson Alves quer trocar o plantão de domingo com uma colega.",
  etiquetas: ["Escala"],
  passos: [
    ...triagem(contatos.tec_jefferson, "Olá, posso trocar meu plantão de domingo com a Kátia?", "troca de plantão"),
    ["assumiu", 2],
    ["d", "Olá, Jefferson! Troca de plantão é com a coordenação de Enfermagem, vou te passar para lá.", 1],
    ...transferencia(enfermagem, "troca de plantão de técnico"),
  ],
});

// ---------- Resumo ----------
const porStatus = await prisma.atendimento.groupBy({ by: ["setorId", "status"], _count: true });
console.log("Demonstração criada:");
for (const s of [central, enfermagem, financeiro]) {
  const deste = Object.fromEntries(porStatus.filter((p) => p.setorId === s.id).map((p) => [p.status, p._count]));
  console.log(`  ${s.nome}:`, deste);
}
console.log(`  Contatos: ${await prisma.contato.count()} · Mensagens: ${await prisma.mensagem.count()}`);
await prisma.$disconnect();
