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
