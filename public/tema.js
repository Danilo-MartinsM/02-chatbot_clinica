// ============================================================
// tema.js — modo CLARO / ESCURO / AUTOMÁTICO (segue o Windows ou o celular).
//
// Fica no <head> de todas as páginas, ANTES do CSS ser desenhado: assim a página já
// nasce com o tema certo, sem "piscar" branco antes de escurecer.
// (Não pode ser um <script> escrito dentro do HTML: a nossa CSP — a regra de segurança
//  do app.js — só aceita arquivos .js do próprio site. Por isso é um arquivo pequeno.)
//
// Como funciona: escolhe "claro" ou "escuro" e coloca no <html data-tema="...">.
// O style.css troca as cores quando vê data-tema="escuro" (seção 0b).
// A escolha fica guardada no navegador (localStorage, chave "tema").
// ============================================================
(function () {
  const OPCOES = ["auto", "claro", "escuro"]; // a ordem em que o botão vai trocando
  const NOMES = { auto: "automático", claro: "claro", escuro: "escuro" };
  // "O sistema está no modo escuro?" — e avisa quando a pessoa muda no Windows
  const sistemaEscuro = window.matchMedia("(prefers-color-scheme: dark)");

  // A escolha salva ("auto", "claro" ou "escuro"); sem nada salvo, "auto" (segue o Windows)
  function lerEscolha() {
    try {
      const salvo = localStorage.getItem("tema");
      return OPCOES.includes(salvo) ? salvo : "auto";
    } catch {
      return "auto"; // navegador bloqueou o localStorage
    }
  }

  // Aplica o tema na página (atributo data-tema no <html>, que o CSS usa) e atualiza o botão
  function aplicar(escolha) {
    const escuro = escolha === "escuro" || (escolha === "auto" && sistemaEscuro.matches);
    document.documentElement.dataset.tema = escuro ? "escuro" : "claro";
    const botao = document.querySelector("#botao-tema");
    // No menu lateral o texto fica no <span class="menu__rotulo"> (ao lado do ícone)
    const rotulo = botao?.querySelector(".menu__rotulo") ?? botao;
    if (rotulo) rotulo.textContent = `Tema: ${NOMES[escolha]}`;
  }

  // 1º: já aplica agora (o <body> ainda nem existe; o <html> já)
  aplicar(lerEscolha());

  // De carona: o MENU LATERAL (menu.js) aberto ou fechado. Fica aqui porque este arquivo
  // roda antes de a página aparecer: assim o menu já nasce do tamanho certo, sem "pular".
  try {
    document.documentElement.dataset.menu = localStorage.getItem("menuAberto") === "sim" ? "aberto" : "fechado";
  } catch {
    document.documentElement.dataset.menu = "fechado";
  }

  // Mudou o tema do Windows com a página aberta? No "automático", acompanha.
  sistemaEscuro.addEventListener("change", () => aplicar(lerEscolha()));

  // 2º: quando a página terminar de montar, liga o botão "Tema" (se esta página tiver um)
  document.addEventListener("DOMContentLoaded", () => {
    const botao = document.querySelector("#botao-tema");
    aplicar(lerEscolha()); // escreve o nome no botão
    if (!botao) return;
    botao.addEventListener("click", () => {
      // automático → claro → escuro → automático...
      const proxima = OPCOES[(OPCOES.indexOf(lerEscolha()) + 1) % OPCOES.length];
      try {
        localStorage.setItem("tema", proxima);
      } catch {
        // sem localStorage: vale só até recarregar
      }
      aplicar(proxima);
    });
  });
})();
