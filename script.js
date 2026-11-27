// ============================================================
// script.js — o "cérebro" do painel
// Tudo que fizer a página reagir (cliques, envio, listas) mora aqui.
//
// Como testar: abra o index.html no navegador, aperte F12 e clique
// na aba "Console". Erro em vermelho? Veja o NOME DO ARQUIVO e a LINHA
// no fim da mensagem. Se não for script.js, é de extensão do navegador.
//
// Lembretes rápidos:
//   const  → valor que não muda        let → valor que pode mudar
//   console.log(x) → mostra x no console (como o print do Python)
//   return x       → devolve x para quem chamou a função
// ============================================================

// ============================================================
// Tarefa 2.1 — primeiros testes no console
// ============================================================

console.log("Painel carregado");

const atendenteLogado = "Danilo"; // usado também no autor dos balões (tarefa 2.4)
let quantidadeConversas = 5;
// Crase + ${ } coloca o valor de uma variável dentro do texto
console.log(`${atendenteLogado} tem ${quantidadeConversas} conversas`);

// Uma função só roda quando é CHAMADA: classificarEspera(12)
function classificarEspera(tempoEspera) {
  if (tempoEspera > 10) {
    return "Espera longa";
  } else {
    return "Espera normal";
  }
}

console.log(classificarEspera(12));

// ============================================================
// Tarefa 2.2 — abrir e fechar o drawer
// Ideia: o JS só coloca/tira a classe "drawer--aberto";
// quem decide como o drawer aparece é o CSS (style.css).
// ============================================================

// querySelector usa o mesmo seletor do CSS: "#id" ou ".classe"
// e devolve o PRIMEIRO elemento que encontrar.
const drawer = document.querySelector(".drawer");
const abrirDrawer = document.querySelector("#drawer_abrir");
const fecharDrawer = document.querySelector("#drawer_fechar");

// addEventListener("click", função): guarda a função e só roda no clique
abrirDrawer.addEventListener("click", function () {
  drawer.classList.add("drawer--aberto"); // add = coloca a classe
});
fecharDrawer.addEventListener("click", function () {
  drawer.classList.remove("drawer--aberto"); // remove = tira a classe
});

// ============================================================
// Tarefa 2.3 — clicar numa aba deixa só ela ativa
// Padrão "apaga todas, acende a clicada".
// ============================================================

// querySelectorAll pega TODOS os elementos (uma lista, como no Python)
const abas = document.querySelectorAll(".aba");

// for...of percorre a lista (igual ao "for aba in abas" do Python)
for (const aba of abas) {
  aba.addEventListener("click", function () {
    // 1. apaga todas: tira a classe ativa de cada aba
    for (const aba of abas) {
      aba.classList.remove("aba--ativa");
    }
    // 2. acende a clicada. Aqui "aba" volta a ser a do laço de fora,
    //    porque a do laço de dentro só existe entre as chaves dele (escopo).
    aba.classList.add("aba--ativa");
  });
}

// ============================================================
// Tarefa 2.4 — enviar mensagem cria um balão novo
// Receita para criar HTML pelo JS: CRIAR → PREENCHER → COLOCAR na página
// ============================================================

const formEnvio = document.querySelector("#form_enviar");
const campoEnvio = document.querySelector("#campo_enviar");
const areaMensagens = document.querySelector("#area_mensagens");

// "submit" = o formulário foi enviado. Pega o clique no botão E o Enter.
// (por isso o botão Enviar no HTML é type="submit")
formEnvio.addEventListener("submit", function (evento) {
  // Por padrão, enviar um form RECARREGA a página. Isto impede.
  evento.preventDefault();

  // .value = o que está digitado no campo
  // .trim() = tira os espaços das pontas ("  oi " → "oi", "   " → "")
  const texto = campoEnvio.value.trim();

  // Mensagem vazia (ou só espaços) não é enviada.
  // return sozinho sai da função: nada abaixo roda.
  if (texto === "") {
    // Limpa os espaços em branco antes de retornar
    campoEnvio.value = "";
    return;
  }

  // 1. CRIAR a caixa do balão: <div class="balao balao--atendente">
  const balao = document.createElement("div");
  balao.classList.add("balao", "balao--atendente");

  // 2. CRIAR e PREENCHER o autor: <span class="balao__autor">Danilo</span>
  const autor = document.createElement("span");
  autor.classList.add("balao__autor");
  autor.textContent = atendenteLogado;

  // 3. CRIAR e PREENCHER o texto: <p class="balao__texto">...</p>
  // Use SEMPRE textContent para o que a pessoa digitou (nunca innerHTML):
  // innerHTML executaria um código digitado no campo. Isso é uma falha de segurança.
  const mensagem = document.createElement("p");
  mensagem.classList.add("balao__texto");
  mensagem.textContent = texto;

  // 4. MONTAR: pai.appendChild(filho) coloca o filho dentro do pai
  balao.appendChild(autor);
  balao.appendChild(mensagem);

  // 5. COLOCAR na página: só aqui o balão aparece na tela
  areaMensagens.appendChild(balao);

  // 6. Limpar o campo para a próxima mensagem
  campoEnvio.value = "";

  // 7. Rolar a conversa até o fim, para o balão novo ficar visível
  areaMensagens.scrollTop = areaMensagens.scrollHeight;
});

// ============================================================
// Tarefa 2.5 — a lista de conversas vem dos DADOS, não do HTML
// ============================================================

// PASSO A — os dados: uma lista (array) de objetos.
// Cada objeto é UM atendimento (como a entidade Atendimento que você desenhou).
// Por enquanto são dados falsos; no Bloco 4 eles vão vir do servidor.

const atendimentos = [
  {
    id: 1,
    nome: "Maria Souza",
    perfil: "Familiar",
    atendente: "Juliana",
    status: "EM_ATENDIMENTO",
    urgente: true,
    minutosEspera: 12,
  },
  // TODO (você): escreva os outros 4 atendimentos, copiando o formato acima.
  // Os dados estão na lista do index.html (Dr. Carlos Lima, Ana Ribeiro, José Pereira, André Mendonça).
  // Atenção: entre um objeto e outro vai uma vírgula.
  {
    id: 2,
    nome: "Dr. Carlos Lima",
    perfil: "Médico",
    atendente: "Fernanda",
    status: "EM_ATENDIMENTO",
    urgente: false,
    minutosEspera: 8,
  },
  {
    id: 3,
    nome: "Ana Ribeiro",
    perfil: "Familiar",
    atendente: "Juliana",
    status: "EM_ATENDIMENTO",
    urgente: false,
    minutosEspera: 5,
  },
  {
    id: 4,
    nome: "José Pereira",
    perfil: "Paciente",
    atendente: "Fernanda",
    status: "EM_ATENDIMENTO",
    urgente: false,
    minutosEspera: 2,
  },
  {
    id: 5,
    nome: "André Mendonça",
    perfil: "Paciente",
    atendente: "Danilo",
    status: "EM_ATENDIMENTO",
    urgente: false,
    minutosEspera: 1,
  },
];

// TODO (você): teste no console:
//   1. mostre a lista inteira
//   2. mostre só o nome do PRIMEIRO atendimento (dica: a lista começa no 0, como no Python)
//   3. mostre quantos atendimentos existem (dica: em Python é len(lista); em JS é lista.???)
console.log(atendimentos);
console.log(atendimentos[0].nome);
console.log(atendimentos.length);
// PASSO B — uma função "ajudante" para criar elementos.
// Na tarefa 2.4 você repetiu 3 linhas para cada elemento (criar, classe, texto).
// Um item da lista tem 5 elementos... Em vez de repetir 15 linhas,
// juntamos as 3 linhas numa função e chamamos quantas vezes quiser.

function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag); // TODO: qual dos 3 parâmetros vai aqui?
  elemento.classList.add(classe); // TODO: e aqui?
  elemento.textContent = texto; // TODO: e aqui?
  return elemento; // TODO: o que a função devolve?
}
// TODO (você): teste a função no console. Crie um span com a classe "teste"
// e o texto "Olá" e mostre o resultado com console.log.
// Deve aparecer no console: <span class="teste">Olá</span>

console.log(criarElemento("span", "teste", "Olá"));

// PASSO C — uma função que monta UM item da lista a partir de UM atendimento.
// Ela recebe um objeto (ex.: atendimentos[0]) e devolve o <li> pronto.
// O HTML que ela precisa montar é este (igual ao do index.html):
//
// <li class="conversa-item conversa-item--urgente">       ← --urgente só se for urgente
//   <div class="conversa-item__linha">                    ← linha1
//     <span class="conversa-item__nome">Maria Souza</span>
//     <span class="conversa-item__tempo">12 min</span>
//   </div>
//   <div class="conversa-item__linha conversa-item__detalhe">   ← linha2
//     <span class="conversa-item__perfil">Familiar · com Juliana</span>
//     <span class="etiqueta-urgente">URGENTE</span>        ← só se for urgente
//   </div>
// </li>

function montarItem(atendimento) {
  const item = criarElemento("li", "conversa-item", "");

  // Linha 1: nome e tempo
  const linha1 = criarElemento("div", "conversa-item__linha", "");
  const nome = criarElemento("span", "conversa-item__nome", atendimento.nome); // TODO: o nome que está no objeto atendimento
  const tempo = criarElemento(
    "span",
    "conversa-item__tempo",
    `${atendimento.minutosEspera} min`,
  ); // TODO: texto "12 min" (dica: a crase com ${ } da tarefa 2.1)
  linha1.appendChild(nome);
  linha1.appendChild(tempo);

  // Linha 2: perfil + atendente (e a etiqueta, se for urgente)
  const linha2 = criarElemento("div", "conversa-item__linha", "");
  linha2.classList.add("conversa-item__detalhe"); // a linha 2 tem 2 classes
  const perfil = criarElemento(
    "span",
    "conversa-item__perfil",
    `${atendimento.perfil} · com ${atendimento.atendente}`,
  ); // TODO: "Familiar · com Juliana"
  linha2.appendChild(perfil);

  // TODO: SE o atendimento for urgente:
  //   1. coloque a classe "conversa-item--urgente" no item
  //   2. crie o span "etiqueta-urgente" com o texto "URGENTE" e coloque na linha2
  if (atendimento.urgente) {
    item.classList.add("conversa-item--urgente");
    const urgente = criarElemento("span", "etiqueta-urgente", "URGENTE");
    linha2.appendChild(urgente);
  }
  // TODO: coloque linha1 e linha2 dentro do item, e devolva o item
  item.appendChild(linha1);
  item.appendChild(linha2);

  return item;
}

// TODO (você): teste no console com o primeiro e com o segundo atendimento.
// O da Maria deve ter a etiqueta URGENTE; o do Dr. Carlos, não.
// Dica: no console, clique na setinha ▶ do resultado para ver o que tem dentro do <li>.

// PASSO D — colocar TODOS os itens na tela.
// Ideia: apagar os <li> que estão escritos à mão no HTML e, para cada
// atendimento da lista, montar um item (Passo C) e colocar dentro da <ul>.

const listaConversas = document.querySelector(".lista"); // TODO: o seletor da <ul> da lista (olhe a classe dela no index.html)

function mostrarLista(lista) {
  // Esvazia a <ul>. (innerHTML com texto vazio é seguro: não tem nada digitado por ninguém aqui)
  listaConversas.innerHTML = "";

  // TODO: percorra a lista com for...of (como as abas da tarefa 2.3) e, para cada atendimento:
  //   1. monte o item com montarItem
  //   2. coloque o item dentro da listaConversas
  for (const atendimento of atendimentos) {
    const item = montarItem(atendimento);
    listaConversas.appendChild(atendimento);
    return item
  }
}

mostrarLista(atendimentos); // chama a função uma vez, quando a página carrega
