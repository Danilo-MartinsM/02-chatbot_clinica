// ============================================================
// atalhos.js — atalhos de teclado do painel (carregado por último no index.html).
//
//   Alt+↑ / Alt+↓   conversa anterior / próxima da lista
//   Ctrl+K ou /     abrir a Busca
//   Alt+A           assumir a conversa aberta
//   Alt+E           encerrar a conversa aberta (com a mesma confirmação do botão)
//   Esc             fechar o painel Dados, menus e esta janela de ajuda
//   ?               mostrar a lista de atalhos
//
// Regra de ouro: enquanto a pessoa DIGITA (busca, motivo, um campo qualquer), os atalhos
// não fazem nada, para não atrapalhar (só o Esc funciona). Uma exceção: o campo de
// mensagem VAZIO. Ao abrir uma conversa o cursor já vai para ele (focarParaResponder,
// no script.js); sem a exceção, o Alt+↓ só funcionaria uma vez seguida.
// Com texto no campo, nada muda: assim um atalho nunca faz perder o que foi digitado.
// ============================================================

(function () {
  const campoMensagem = document.querySelector("#campo_enviar");
  const lista = document.querySelector("#lista-conversas");

  // ---------- Janela "Atalhos de teclado" (abre com ?) ----------
  // Mesmo visual das outras janelas (classe .modal do ui.js), mas é uma janela própria:
  // a do ui.js devolve uma resposta (Confirmar/Cancelar), esta só mostra a lista.
  const ATALHOS = [
    [["Alt", "↑"], "Conversa anterior da lista"],
    [["Alt", "↓"], "Próxima conversa da lista"],
    [["Ctrl", "K"], "Abrir a busca (ou a tecla /)"],
    [["Alt", "A"], "Assumir a conversa aberta"],
    [["Alt", "E"], "Encerrar a conversa aberta (pede confirmação)"],
    [["Esc"], "Fechar o painel Dados, menus e janelas"],
    [["?"], "Mostrar esta lista"],
  ];

  const ajuda = document.createElement("dialog");
  ajuda.className = "modal";
  ajuda.setAttribute("aria-labelledby", "atalhos-titulo");
  const caixa = document.createElement("div");
  caixa.className = "modal__caixa";
  const titulo = document.createElement("h2");
  titulo.className = "modal__titulo";
  titulo.id = "atalhos-titulo";
  titulo.textContent = "Atalhos de teclado";
  const tabela = document.createElement("dl");
  tabela.className = "atalhos";
  for (const [teclas, oQueFaz] of ATALHOS) {
    const termo = document.createElement("dt");
    teclas.forEach((tecla, i) => {
      if (i > 0) termo.append(" + ");
      const kbd = document.createElement("kbd"); // <kbd> = "isto é uma tecla"
      kbd.textContent = tecla;
      termo.appendChild(kbd);
    });
    const descricao = document.createElement("dd");
    descricao.textContent = oQueFaz;
    tabela.append(termo, descricao);
  }
  const nota = document.createElement("p");
  nota.className = "modal__mensagem";
  nota.textContent =
    "Enquanto você digita num campo, os atalhos ficam desligados (menos o Esc). " +
    "No campo de mensagem, eles funcionam quando o campo está vazio.";
  const botoes = document.createElement("div");
  botoes.className = "modal__botoes";
  const fecharAjuda = document.createElement("button");
  fecharAjuda.className = "botao botao--principal";
  fecharAjuda.type = "button";
  fecharAjuda.textContent = "Fechar";
  fecharAjuda.addEventListener("click", () => ajuda.close());
  botoes.appendChild(fecharAjuda);
  caixa.append(titulo, tabela, nota, botoes);
  ajuda.appendChild(caixa);
  // Clicar no fundo escuro (fora da caixinha) fecha
  ajuda.addEventListener("click", (evento) => evento.target === ajuda && ajuda.close());
  document.body.appendChild(ajuda);

  // Abre a janela "Atalhos de teclado" (tecla ? ou o botão Atalhos)
  function mostrarAjuda() {
    if (ajuda.open) return;
    ajuda.showModal(); // o <dialog> já fecha sozinho com Esc
    // O navegador põe o foco no "Fechar" (lá embaixo) e, no celular, a janela rola até ele:
    // voltamos ao topo para o título aparecer
    ajuda.scrollTop = 0;
  }
  document.querySelector("#botao-atalhos")?.addEventListener("click", mostrarAjuda);

  // ---------- As ações ----------

  // Um botão que a pessoa consegue ver e clicar agora? (escondido ou desligado = não)
  const podeClicar = (botao) => botao && !botao.hidden && !botao.disabled && botao.offsetParent !== null;

  // passo = -1 (anterior) ou +1 (próxima). Sem conversa aberta: começa pela primeira.
  function irParaConversa(passo) {
    const itens = [...lista.querySelectorAll(".conversa-item")];
    if (itens.length === 0) return;
    const atual = itens.findIndex((item) => item.classList.contains("conversa-item--aberta"));
    // Math.min/max: na última, "próxima" fica nela (não dá a volta para não confundir)
    const destino = atual === -1 ? 0 : Math.min(Math.max(atual + passo, 0), itens.length - 1);
    if (destino === atual) return;
    itens[destino].click(); // o mesmo que clicar (abre e, na busca, vai até a mensagem achada)
    itens[destino].scrollIntoView({ block: "nearest" }); // mantém o item visível na lista
  }

  // Ctrl+K ou /: vai para a aba Busca e põe o cursor no campo
  function abrirBusca() {
    const abaBusca = document.querySelector('.aba-topo[data-grupo="BUSCA"]');
    if (abaBusca.classList.contains("aba-topo--ativa")) {
      // Já está na Busca: só põe o cursor no campo e seleciona o que estava escrito
      const campo = document.querySelector("#campo-busca");
      campo.focus();
      campo.select();
    } else {
      abaBusca.click(); // o script.js troca de aba e põe o cursor no campo
    }
  }

  // Esc: fecha tudo que estiver aberto por cima da conversa
  function fecharTudo() {
    document.querySelector(".drawer")?.classList.remove("drawer--aberto");
    if (typeof fecharMenuEtiquetas === "function") fecharMenuEtiquetas(); // etiquetas.js
    const respostas = document.querySelector("#lista-respostas");
    if (respostas) respostas.hidden = true;
    if (typeof fecharCaixaEmojis === "function") fecharCaixaEmojis(); // emojis.js
  }

  // ---------- Quem está com o foco? ----------
  // "Digitando" = num campo de texto (checkbox e botão não contam)
  function estaDigitando(alvo) {
    if (!alvo || alvo === document.body) return false;
    if (alvo.isContentEditable) return true;
    if (alvo.matches("textarea, select")) return true;
    return alvo.matches("input") && !["checkbox", "radio", "button", "submit", "range"].includes(alvo.type);
  }

  document.addEventListener("keydown", (evento) => {
    if (evento.defaultPrevented || evento.isComposing) return; // outro código já tratou (ex.: barra de "/respostas")
    // Com uma janela aberta (Confirmar, Transferir, esta ajuda...), quem cuida do teclado é ela
    if (document.querySelector("dialog[open]")) return;

    if (evento.key === "Escape") {
      fecharTudo(); // não usa preventDefault: o Esc de cada menu continua funcionando também
      return;
    }

    const digitando = estaDigitando(evento.target);
    const noCampoVazio = evento.target === campoMensagem && campoMensagem.value === "";
    if (digitando && !noCampoVazio) return;

    // Alt + tecla. evento.code ("KeyA") e não evento.key: com Alt, alguns teclados mudam a letra.
    if (evento.altKey && !evento.ctrlKey && !evento.metaKey) {
      const acao = {
        ArrowUp: () => irParaConversa(-1),
        ArrowDown: () => irParaConversa(+1),
        KeyA: () => {
          const botao = document.querySelector("#botao-assumir");
          if (podeClicar(botao)) botao.click();
        },
        KeyE: () => {
          const botao = document.querySelector("#botao-encerrar");
          if (podeClicar(botao)) botao.click(); // abre o "Encerrar atendimento?" do botão
        },
      }[evento.code];
      if (acao) {
        evento.preventDefault(); // não deixa o navegador usar o mesmo atalho (ex.: abrir menu)
        acao();
      }
      return;
    }

    // Ctrl+K funciona até no campo de mensagem vazio; "/" e "?" só fora dos campos
    // (no campo de mensagem, "/" abre as respostas rápidas e "?" é só um ponto de interrogação)
    if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === "k") {
      evento.preventDefault(); // Ctrl+K no navegador iria para a barra de endereço
      abrirBusca();
      return;
    }
    if (digitando || evento.ctrlKey || evento.metaKey || evento.altKey) return;
    if (evento.key === "/") {
      evento.preventDefault(); // senão a "/" seria escrita no campo de busca
      abrirBusca();
    } else if (evento.key === "?") {
      evento.preventDefault();
      mostrarAjuda();
    }
  });
})();
