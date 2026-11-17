// ============================================================
// script.js — o "cérebro" do painel
// Tudo que fizer a página reagir (cliques, envio, listas) vai morar aqui.
// Para ver o resultado: abra o index.html no navegador, aperte F12
// e clique na aba "Console".
// ============================================================

console.log("Painel carregado");

const atendenteLogado = "Danilo";
let quantidadeConversas = 5;
console.log(`${atendenteLogado} tem ${quantidadeConversas} conversas`);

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
// ============================================================

const drawer = document.querySelector(".drawer");
const abrirDrawer = document.querySelector("#drawer_abrir");
const fecharDrawer = document.querySelector("#drawer_fechar");

abrirDrawer.addEventListener("click", function () {
  drawer.classList.add("drawer--aberto");
});
fecharDrawer.addEventListener("click", function () {
  drawer.classList.remove("drawer--aberto");
});

const abas = document.querySelectorAll(".aba");

for (const aba of abas) {
  aba.addEventListener("click", function () {
    for (const aba of abas) {
      aba.classList.remove("aba--ativa");
    }
    aba.classList.add("aba--ativa");
  });
}
