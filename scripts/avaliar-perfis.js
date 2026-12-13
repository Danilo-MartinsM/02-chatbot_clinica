// ============================================================
// avaliar-perfis.js — "a IA está acertando QUEM está falando?"
//
// Roda conversas de exemplo (todas com DADOS FALSOS) no Gemini de verdade e
// compara o perfil que a IA respondeu com o perfil certo:
//   FAMILIAR, PACIENTE ou MEDICO (= qualquer profissional de saúde).
// Não grava nada no banco e não manda nada para o WhatsApp.
//
// Rodar:  npm run ia:avaliar-perfis
// Precisa da GEMINI_API_KEY no .env. Gasta 1 pedido ao Gemini por conversa
// (o plano gratuito tem limite por minuto; por isso esperamos um pouco entre elas).
//
// Por que isto existe? Os testes automáticos (npm test) usam a IA "de mentira",
// então não dizem se as INSTRUÇÕES estão boas. Este script mede isso: mudou o
// texto das instruções em src/ia.js? Rode de novo e veja se a nota subiu ou caiu.
//
// Para comparar com outra versão das instruções, passe o caminho do arquivo:
//   node --env-file=.env scripts/avaliar-perfis.js ./outra-versao-ia.js
// ============================================================
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Qual ia.js testar (por padrão, o do projeto)
const arquivoIA = process.argv[2] ? pathToFileURL(resolve(process.argv[2])).href : "../src/ia.js";
const { perguntarIA, iaLigada } = await import(arquivoIA);

const PAUSA_MS = 4000; // espera entre uma conversa e outra (limite do plano gratuito)

// Atalhos para montar as conversas: c("...") = o contato escreveu; ia("...") = a IA respondeu
const c = (texto) => ({ remetente: "CONTATO", tipo: "TEXTO", texto });
const ia = (texto) => ({ remetente: "IA", tipo: "TEXTO", texto });

// Os casos de teste. "esperado" é o perfil certo. "" = não dá para saber ainda
// (a IA deve perguntar em vez de chutar). Uma lista (["MEDICO", ""]) = qualquer um dos dois serve.
// "perfilAtual" = o que a IA já tinha descoberto antes. "nomePerfil" = o nome no WhatsApp.
const CASOS = [
  // --- Profissionais de saúde ---
  { nome: "Médica com CRM", esperado: "MEDICO",
    mensagens: [c("Boa tarde, sou a Dra. Helena Prado, CRM 12345, médica do paciente Antônio Souza. Preciso alterar a prescrição do curativo.")] },
  { nome: "Técnica de enfermagem no plantão", esperado: "MEDICO",
    mensagens: [c("Oi, aqui é a Juliana, técnica de enfermagem do plantão na casa da dona Maria Lima. A bomba de dieta parou de funcionar.")] },
  { nome: "Fisioterapeuta", esperado: "MEDICO",
    mensagens: [c("Bom dia! Sou fisio do Sr. José Carlos, queria passar a evolução da semana e pedir mais sessões.")] },
  { nome: "Cuidadora contratada", esperado: "MEDICO",
    mensagens: [c("Olá, sou a cuidadora do seu Pedro Nunes, ele está sem as fraldas que vocês fornecem.")] },
  { nome: "Hospital (setor de alta)", esperado: "MEDICO",
    mensagens: [c("Bom dia, aqui é a enfermeira Rita do Hospital São Lucas, setor de alta. O paciente Carlos Mendes recebe alta amanhã e vai para o home care de vocês.")] },
  { nome: "Nutricionista responde à pergunta", esperado: "MEDICO",
    mensagens: [
      c("Boa tarde, preciso falar sobre o paciente Roberto Lima."),
      ia("Claro! Você está falando como familiar, como o próprio paciente ou como profissional de saúde?"),
      c("Sou a nutricionista que acompanha ele."),
    ] },
  { nome: "Profissional quer trabalhar (pergunta o valor)", esperado: "MEDICO",
    mensagens: [c("Oi, sou terapeuta ocupacional, soube que vocês estão precisando. Qual o valor da sessão e vocês pagam o transporte?")] },
  { nome: "Técnica pergunta do pagamento", esperado: "MEDICO",
    mensagens: [c("Boa tarde, sou técnica de enfermagem e comecei os plantões esse mês. Quando cai o pagamento?")] },

  // --- Familiares ---
  { nome: "Familiar que cita a médica (pegadinha)", esperado: "FAMILIAR",
    mensagens: [c("A Dra. Ana pediu um exame de sangue para minha mãe, como faço para agendar a coleta em casa?")] },
  { nome: "Enfermeira falando do próprio pai (pegadinha)", esperado: "FAMILIAR",
    mensagens: [c("Sou enfermeira, mas estou escrevendo porque meu pai é paciente de vocês e o curativo dele não foi trocado ontem.")] },
  { nome: "Familiar reclama do enfermeiro", esperado: "FAMILIAR",
    mensagens: [c("O enfermeiro não veio hoje na casa do meu avô, o que aconteceu?")] },
  { nome: "Familiar com termos técnicos", esperado: "FAMILIAR",
    mensagens: [c("A saturação do meu marido está em 94 no oxímetro e a sonda está ok, só queria saber quando é a próxima visita.")] },

  // --- Pacientes ---
  { nome: "Paciente se apresenta", esperado: "PACIENTE",
    mensagens: [c("Oi, eu sou paciente de vocês, preciso remarcar a minha fisioterapia de quinta.")] },
  { nome: "Paciente fala de si", esperado: "PACIENTE",
    mensagens: [c("O curativo da minha perna molhou no banho, alguém pode vir trocar hoje?")] },

  // --- Sem pistas: deve perguntar, não chutar ---
  { nome: "Sem pistas (deve perguntar)", esperado: "",
    mensagens: [c("Boa tarde, preciso de uma informação sobre o paciente Roberto Lima.")] },

  // --- Nome do perfil do WhatsApp como pista (parecido com um teste real de 07/12) ---
  // Antes a IA marcava PACIENTE. Certo: profissional, ou perguntar antes de decidir.
  { nome: "\"Dr\" no WhatsApp pede os próprios horários", esperado: ["MEDICO", ""], nomePerfil: "Dr Fulano",
    mensagens: [
      c("Oi"),
      ia("Como posso te ajudar hoje? Você é paciente, familiar ou profissional de saúde?"),
      c("Eu quero saber meus horários de amanhã, pode resolver sem passar para uma atendente?"),
    ] },
  // Teste real do Danilo (07/12): ao "Oii" a IA pediu a carteirinha antes de saber quem era.
  // "naoPode" = palavra que NÃO pode aparecer na resposta da IA.
  { nome: "Só \"oi\" (pergunta quem é, sem pedir carteirinha)", esperado: "", naoPode: /carteirinha/i,
    mensagens: [c("Oii")] },
  { nome: "Pede os próprios horários sem pistas (deve perguntar)", esperado: "",
    mensagens: [c("Quero saber meus horários de amanhã")] },

  // --- Perfil já conhecido ---
  { nome: "Troca clara: era familiar, é cuidadora", esperado: "MEDICO", perfilAtual: "FAMILIAR",
    mensagens: [
      c("Oi, é sobre o seu Pedro Nunes."),
      ia("Certo! Qual o motivo do contato?"),
      c("Na verdade eu não sou da família, sou a cuidadora dele. Ele precisa de mais luvas."),
    ] },
  { nome: "Mantém profissional quando fala da família", esperado: "MEDICO", perfilAtual: "MEDICO",
    mensagens: [
      c("Sou o enfermeiro Marcos, do paciente Luiz Alves."),
      ia("Obrigada, Marcos. Qual o motivo do contato?"),
      c("A família dele está pedindo para trocar o horário da minha visita."),
    ] },
];

if (!iaLigada) {
  console.error("Sem GEMINI_API_KEY no .env: a IA está em modo falso e não dá para avaliar.");
  process.exit(1);
}

let acertos = 0;
let semResposta = 0;
for (const [i, caso] of CASOS.entries()) {
  if (i > 0) await new Promise((r) => setTimeout(r, PAUSA_MS));
  // O Gemini às vezes responde "sobrecarregado" (503). Isso não é erro das instruções,
  // então tentamos de novo (até 3 vezes) antes de desistir daquele caso.
  let resposta;
  let ultimoErro;
  for (let tentativa = 1; tentativa <= 3 && !resposta; tentativa++) {
    try {
      resposta = await perguntarIA(caso.mensagens, {}, { perfil: caso.perfilAtual, nomePerfil: caso.nomePerfil });
    } catch (erro) {
      ultimoErro = erro;
      await new Promise((r) => setTimeout(r, PAUSA_MS * tentativa));
    }
  }
  if (!resposta) {
    // Caso que deu erro não conta nem como acerto nem como erro
    semResposta++;
    console.log(`? ${caso.nome}: o Gemini não respondeu (${ultimoErro.status ?? ultimoErro.message})`);
    continue;
  }
  const aceitos = [caso.esperado].flat(); // vira sempre uma lista
  const certo = aceitos.includes(resposta.perfil) && !(caso.naoPode && caso.naoPode.test(resposta.resposta));
  if (certo) acertos++;
  const profissao = resposta.dados?.profissao ? ` (${resposta.dados.profissao})` : "";
  console.log(
    `${certo ? "✓" : "✗"} ${caso.nome}: esperado ${aceitos.map((p) => p || "(vazio)").join(" ou ")}, ` +
      `IA disse ${resposta.perfil || "(vazio)"}${profissao}`
  );
  if (!certo) console.log(`    resposta: ${resposta.resposta}`);
}

const avaliados = CASOS.length - semResposta;
console.log(`\nAcertou ${acertos} de ${avaliados}.` + (semResposta ? ` (${semResposta} sem resposta do Gemini)` : ""));
