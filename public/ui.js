// ============================================================
// ui.js — MODAIS e TOASTS no lugar do alert / confirm / prompt do navegador.
// É carregado ANTES do script.js e do conta.js, que usam estas funções:
//
//   mostrarToast("Atendimento assumido")             → aviso verde no canto
//   mostrarToast("Algo deu errado", "erro")          → aviso vermelho
//
//   if (await confirmar({ titulo, mensagem })) {...} → modal "Cancelar / Confirmar"
//   const texto = await pedirTexto({ titulo, ... })  → modal com campo (null = cancelou)
//
// Por que "await"? O alert/confirm do navegador TRAVA a página até a pessoa
// clicar. O nosso modal não trava: a função devolve uma Promise, que só
// "resolve" quando a pessoa escolhe. O await espera essa escolha.
//
// O modal usa o elemento <dialog> do próprio HTML: ele já escurece o fundo,
// prende o foco dentro da caixinha e fecha com a tecla Esc.
// ============================================================

// ---------- TOAST ----------
// Uma "pilha" no canto da tela onde os avisos aparecem e somem sozinhos
const pilhaToasts = document.createElement("div");
pilhaToasts.className = "toasts";
// aria-live: leitores de tela (para pessoas cegas) anunciam o aviso
pilhaToasts.setAttribute("aria-live", "polite");
document.body.appendChild(pilhaToasts);

const ICONES_TOAST = { sucesso: "✓", erro: "!", info: "i" };

function mostrarToast(texto, tipo = "sucesso", duracaoMs = 4000) {
  const toast = document.createElement("div");
  toast.className = `toast toast--${tipo}`;
  toast.setAttribute("role", tipo === "erro" ? "alert" : "status");

  const icone = document.createElement("span");
  icone.className = "toast__icone";
  icone.textContent = ICONES_TOAST[tipo] ?? "i";

  const mensagem = document.createElement("span");
  mensagem.className = "toast__texto";
  mensagem.textContent = texto; // textContent: seguro, como sempre

  const fechar = document.createElement("button");
  fechar.className = "toast__fechar";
  fechar.type = "button";
  fechar.setAttribute("aria-label", "Fechar aviso");
  fechar.textContent = "×";

  toast.append(icone, mensagem, fechar);
  pilhaToasts.appendChild(toast);

  // Some sozinho depois de alguns segundos (erros ficam um pouco mais)
  const sumir = () => {
    toast.classList.add("toast--saindo"); // animação de saída (CSS)
    setTimeout(() => toast.remove(), 250);
  };
  const timer = setTimeout(sumir, tipo === "erro" ? duracaoMs + 2000 : duracaoMs);
  fechar.addEventListener("click", () => {
    clearTimeout(timer);
    sumir();
  });
}

// ---------- MODAL ----------
// Um só <dialog>, reaproveitado por confirmar() e pedirTexto()
const modal = document.createElement("dialog");
modal.className = "modal";
modal.innerHTML = `
  <form method="dialog" class="modal__caixa">
    <h2 class="modal__titulo"></h2>
    <p class="modal__mensagem"></p>
    <input class="login__campo modal__campo" autocomplete="off" />
    <p class="modal__erro" hidden></p>
    <div class="modal__botoes">
      <button class="botao" type="button" value="cancelar">Cancelar</button>
      <button class="botao botao--principal" type="submit" value="ok">Confirmar</button>
    </div>
  </form>`;
// (innerHTML aqui é seguro: o texto é fixo, escrito por nós. Os textos que mudam
//  entram depois com textContent.)
document.body.appendChild(modal);

const modalTitulo = modal.querySelector(".modal__titulo");
const modalMensagem = modal.querySelector(".modal__mensagem");
const modalCampo = modal.querySelector(".modal__campo");
const modalErro = modal.querySelector(".modal__erro");
const botaoCancelar = modal.querySelector('button[value="cancelar"]');
const botaoOk = modal.querySelector('button[value="ok"]');

// Abre o modal e devolve uma Promise com a escolha da pessoa.
// opcoes.campo = { tipo, placeholder, minimo, exigir } → mostra um campo de texto
function abrirModal({ titulo, mensagem = "", textoBotao = "Confirmar", perigo = false, campo = null }) {
  modalTitulo.textContent = titulo;
  modalMensagem.textContent = mensagem;
  modalMensagem.hidden = !mensagem;
  botaoOk.textContent = textoBotao;
  botaoOk.classList.toggle("botao--perigo-cheio", perigo); // vermelho em ações perigosas
  modalErro.hidden = true;

  modalCampo.hidden = !campo;
  modalCampo.value = "";
  if (campo) {
    modalCampo.type = campo.tipo ?? "text";
    modalCampo.placeholder = campo.placeholder ?? "";
  }

  return new Promise((resolver) => {
    // Clicou em Confirmar (ou apertou Enter no campo)
    const aoConfirmar = (evento) => {
      evento.preventDefault();
      if (campo) {
        const valor = modalCampo.value;
        // Validação dentro do próprio modal: mostra o erro sem fechar
        if (campo.exigir && valor !== campo.exigir) {
          return mostrarErroModal(`Digite exatamente ${campo.exigir} para confirmar.`);
        }
        if (campo.minimo && valor.length < campo.minimo) {
          return mostrarErroModal(`Mínimo de ${campo.minimo} caracteres.`);
        }
        terminar(valor);
      } else {
        terminar(true);
      }
    };
    const aoCancelar = () => terminar(campo ? null : false);
    // Esc ou clicar fora: o <dialog> dispara "cancel"
    const aoEsc = (evento) => {
      evento.preventDefault();
      aoCancelar();
    };
    // Clicar no fundo escuro (fora da caixinha) também cancela
    const aoClicarFora = (evento) => {
      if (evento.target === modal) aoCancelar();
    };

    function terminar(resultado) {
      modal.querySelector("form").removeEventListener("submit", aoConfirmar);
      botaoCancelar.removeEventListener("click", aoCancelar);
      modal.removeEventListener("cancel", aoEsc);
      modal.removeEventListener("click", aoClicarFora);
      modal.close();
      resolver(resultado);
    }

    modal.querySelector("form").addEventListener("submit", aoConfirmar);
    botaoCancelar.addEventListener("click", aoCancelar);
    modal.addEventListener("cancel", aoEsc);
    modal.addEventListener("click", aoClicarFora);

    modal.showModal(); // abre como modal (escurece o fundo, prende o foco)
    (campo ? modalCampo : perigo ? botaoCancelar : botaoOk).focus(); // em ação perigosa, o foco fica no Cancelar
  });
}

function mostrarErroModal(texto) {
  modalErro.textContent = texto;
  modalErro.hidden = false;
  modalCampo.focus();
}

// "Tem certeza?" → true (confirmou) ou false (cancelou)
function confirmar({ titulo, mensagem, textoBotao, perigo }) {
  return abrirModal({ titulo, mensagem, textoBotao, perigo });
}

// Pede um texto → o texto digitado, ou null se cancelou
function pedirTexto({ titulo, mensagem, textoBotao, perigo, tipo, placeholder, minimo, exigir }) {
  return abrirModal({
    titulo,
    mensagem,
    textoBotao,
    perigo,
    campo: { tipo, placeholder, minimo, exigir },
  });
}
