// ============================================================
// ui.js — MODAIS e TOASTS no lugar do alert / confirm / prompt do navegador.
// É carregado ANTES do script.js e do conta.js, que usam estas funções:
//
//   mostrarToast("Atendimento assumido")             → aviso verde no canto
//   mostrarToast("Algo deu errado", "erro")          → aviso vermelho
//
//   if (await confirmar({ titulo, mensagem })) {...} → modal "Cancelar / Confirmar"
//   const texto = await pedirTexto({ titulo, ... })  → modal com campo (null = cancelou)
//   const r = await escolherOpcao({ titulo, opcoes }) → modal com menu + campo opcional
//                                                       ({ opcao, texto } ou null = cancelou)
//
// Por que "await"? O alert/confirm do navegador TRAVA a página até a pessoa
// clicar. O nosso modal não trava: a função devolve uma Promise, que só
// "resolve" quando a pessoa escolhe. O await espera essa escolha.
//
// O modal usa o elemento <dialog> do próprio HTML: ele já escurece o fundo,
// prende o foco dentro da caixinha e fecha com a tecla Esc.
// ============================================================

// ---------- ESQUELETO DE CARREGAMENTO ----------
// Enquanto os dados não chegam, blocos cinza no FORMATO do que vem (como no WhatsApp e no
// Instagram): a pessoa já vê onde as coisas vão aparecer, em vez de um "Carregando…" solto.
//   mostrarEsqueleto(listaConversas, "lista")      → itens com bolinha + 2 linhas
//   mostrarEsqueleto(areaMensagens, "mensagens")   → balões alternando de lado
//   mostrarEsqueleto(tbody, "tabela", 4)           → linhas de tabela (colspan = nº de colunas)
//   mostrarEsqueleto(caixa, "numeros", 4)          → quadrinhos de número (Métricas)
// O "brilho" que passa por cima está no CSS (.esqueleto) e some com "reduzir movimento".
// aria-busy="true" avisa o leitor de tela que a área está carregando.
function mostrarEsqueleto(caixa, formato, quantos) {
  caixa.innerHTML = "";
  caixa.setAttribute("aria-busy", "true");
  // Um bloco cinza do esqueleto (span dentro de tabela, div no resto)
  const bloco = (classe) => {
    const b = document.createElement(formato === "tabela" ? "span" : "div");
    b.className = `esqueleto ${classe}`;
    b.setAttribute("aria-hidden", "true");
    return b;
  };
  if (formato === "lista") {
    for (let i = 0; i < (quantos ?? 5); i++) {
      const li = document.createElement("li");
      li.className = "esqueleto-item";
      li.appendChild(bloco("esqueleto--avatar"));
      const linhas = document.createElement("div");
      linhas.className = "esqueleto-item__linhas";
      linhas.appendChild(bloco("esqueleto--linha esqueleto--larga"));
      linhas.appendChild(bloco("esqueleto--linha esqueleto--media"));
      li.appendChild(linhas);
      caixa.appendChild(li);
    }
  } else if (formato === "mensagens") {
    for (let i = 0; i < (quantos ?? 5); i++) {
      // Alterna esquerda (contato) e direita (nossas), com larguras diferentes
      caixa.appendChild(bloco(`esqueleto--balao ${i % 2 ? "esqueleto--direita" : ""} esqueleto--tam${i % 3}`));
    }
  } else if (formato === "tabela") {
    const colunas = caixa.closest("table")?.querySelectorAll("thead th").length || 3;
    for (let i = 0; i < (quantos ?? 4); i++) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = colunas;
      td.appendChild(bloco("esqueleto--linha"));
      tr.appendChild(td);
      caixa.appendChild(tr);
    }
  } else if (formato === "numeros") {
    for (let i = 0; i < (quantos ?? 4); i++) caixa.appendChild(bloco("esqueleto--numero"));
  }
}

// Os dados chegaram (ou deu erro): tira o aviso de "carregando" do leitor de tela
function terminarEsqueleto(caixa) {
  caixa.removeAttribute("aria-busy");
}

// ---------- TOAST ----------
// Uma "pilha" no canto da tela onde os avisos aparecem e somem sozinhos
const pilhaToasts = document.createElement("div");
pilhaToasts.className = "toasts";
// aria-live: leitores de tela (para pessoas cegas) anunciam o aviso
pilhaToasts.setAttribute("aria-live", "polite");
document.body.appendChild(pilhaToasts);

const ICONES_TOAST = { sucesso: "✓", erro: "!", info: "i" };

// Mostra um aviso no canto da tela que some sozinho. tipo: "sucesso" (padrão), "info" ou "erro".
// Erros ficam 2 s a mais na tela (dá tempo de ler).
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
    <select class="login__campo modal__selecao"></select>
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
const modalSelecao = modal.querySelector(".modal__selecao");
const modalErro = modal.querySelector(".modal__erro");
const botaoCancelar = modal.querySelector('button[value="cancelar"]');
const botaoOk = modal.querySelector('button[value="ok"]');

// Abre o modal e devolve uma Promise com a escolha da pessoa.
// opcoes.campo = { tipo, placeholder, minimo, exigir } → mostra um campo de texto
// opcoes.selecao = [{ valor, texto }] → mostra um menu de escolha (<select>)
function abrirModal({
  titulo,
  mensagem = "",
  textoBotao = "Confirmar",
  perigo = false,
  campo = null,
  selecao = null,
}) {
  modalTitulo.textContent = titulo;
  modalMensagem.textContent = mensagem;
  modalMensagem.hidden = !mensagem;
  botaoOk.textContent = textoBotao;
  botaoOk.classList.toggle("botao--perigo-cheio", perigo); // vermelho em ações perigosas
  modalErro.hidden = true;

  modalCampo.hidden = !campo;
  modalCampo.value = campo?.inicial ?? ""; // "inicial": o campo já abre preenchido (ex.: editar)
  if (campo) {
    modalCampo.type = campo.tipo ?? "text";
    modalCampo.placeholder = campo.placeholder ?? "";
  }

  // Menu de escolha: monta um <option> para cada opção (com textContent, seguro)
  modalSelecao.hidden = !selecao;
  modalSelecao.innerHTML = "";
  for (const opcao of selecao ?? []) {
    const item = document.createElement("option");
    item.value = opcao.valor;
    item.textContent = opcao.texto;
    modalSelecao.appendChild(item);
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
        // Com menu, devolvemos as duas coisas: o que escolheu e o que digitou
        terminar(selecao ? { opcao: modalSelecao.value, texto: valor } : valor);
      } else if (selecao) {
        terminar({ opcao: modalSelecao.value, texto: "" });
      } else {
        terminar(true);
      }
    };
    const aoCancelar = () => terminar(campo || selecao ? null : false);
    // Esc ou clicar fora: o <dialog> dispara "cancel"
    const aoEsc = (evento) => {
      evento.preventDefault();
      aoCancelar();
    };
    // Clicar no fundo escuro (fora da caixinha) também cancela
    const aoClicarFora = (evento) => {
      if (evento.target === modal) aoCancelar();
    };

    // Fecha a janela e limpa os "ouvintes" (senão eles se acumulariam a cada janela aberta)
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
    // Onde o cursor começa: no menu, no campo ou no botão (em ação perigosa, no Cancelar)
    (selecao ? modalSelecao : campo ? modalCampo : perigo ? botaoCancelar : botaoOk).focus();
  });
}

// Mostra o erro DENTRO da janela (ex.: "campo obrigatório") e devolve o cursor ao campo
function mostrarErroModal(texto) {
  modalErro.textContent = texto;
  modalErro.hidden = false;
  modalCampo.focus();
}

// "Tem certeza?" → true (confirmou) ou false (cancelou)
function confirmar({ titulo, mensagem, textoBotao, perigo }) {
  return abrirModal({ titulo, mensagem, textoBotao, perigo });
}

// Escolher uma opção de um menu (+ um texto opcional) → { opcao, texto }, ou null se cancelou
// Ex.: escolherOpcao({ titulo: "Transferir", opcoes: [{ valor: 2, texto: "Enfermagem" }],
//                      placeholder: "Motivo (opcional)" })
function escolherOpcao({ titulo, mensagem, textoBotao, opcoes, placeholder }) {
  return abrirModal({
    titulo,
    mensagem,
    textoBotao,
    selecao: opcoes,
    campo: placeholder ? { placeholder } : null,
  });
}

// Pede um texto → o texto digitado, ou null se cancelou
function pedirTexto({ titulo, mensagem, textoBotao, perigo, tipo, placeholder, minimo, exigir, inicial }) {
  return abrirModal({
    titulo,
    mensagem,
    textoBotao,
    perigo,
    campo: { tipo, placeholder, minimo, exigir, inicial },
  });
}
