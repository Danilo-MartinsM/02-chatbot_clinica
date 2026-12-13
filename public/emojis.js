// ============================================================
// emojis.js — o botão 😊 ao lado do 📎, no campo de escrever a mensagem.
//
// Abre uma caixinha com ~40 emojis em grupos (sem biblioteca de fora: é só uma lista).
//   - Clicar (ou Enter/Espaço) coloca o emoji ONDE O CURSOR ESTÁ no texto.
//   - Setas do teclado andam entre os emojis; Esc fecha e volta para o campo.
//   - Os 8 mais usados ficam no grupo "Mais usados" (guardados no localStorage).
// ============================================================
(function () {
  const GRUPOS = [
    { nome: "Rostos", emojis: ["😀", "😊", "🙂", "😉", "😍", "🥰", "😅", "😂", "🤗", "🤔", "😢", "😷"] },
    { nome: "Gestos", emojis: ["👍", "👏", "🙏", "👋", "🤝", "💪", "👌", "✌️"] },
    { nome: "Saúde e cuidado", emojis: ["💊", "🩺", "🩹", "💉", "🏥", "🚑", "🌡️", "🧑‍⚕️", "🛏️", "❤️‍🩹"] },
    { nome: "Agenda e avisos", emojis: ["❤️", "💚", "✅", "⚠️", "📅", "⏰", "📞", "📍", "🏠", "✨"] },
  ];
  const CHAVE_USO = "emojisUsados"; // localStorage: { "👍": 5, "😊": 2, ... }
  const QUANTOS_MAIS_USADOS = 8;

  const botao = document.querySelector("#botao-emoji");
  const caixa = document.querySelector("#caixa-emojis");
  const campo = document.querySelector("#campo_enviar");
  if (!botao || !caixa || !campo) return;

  // Lê do navegador quantas vezes cada emoji foi usado: { "😊": 5, "👍": 2 }
  function lerUso() {
    try {
      return JSON.parse(localStorage.getItem(CHAVE_USO)) || {};
    } catch {
      return {}; // o que estava guardado não era um JSON válido: começa do zero
    }
  }

  // Soma +1 no uso de um emoji (para a fileira "Mais usados")
  function contarUso(emoji) {
    const uso = lerUso();
    uso[emoji] = (uso[emoji] || 0) + 1;
    localStorage.setItem(CHAVE_USO, JSON.stringify(uso));
  }

  // Os emojis mais usados, do mais para o menos (no máximo QUANTOS_MAIS_USADOS)
  function maisUsados() {
    return Object.entries(lerUso())
      .sort((a, b) => b[1] - a[1]) // do mais usado para o menos usado
      .slice(0, QUANTOS_MAIS_USADOS)
      .map(([emoji]) => emoji);
  }

  // Monta a caixa toda de novo a cada abertura (assim o "Mais usados" está sempre em dia)
  function desenhar() {
    caixa.replaceChildren();
    const usados = maisUsados();
    const grupos = usados.length ? [{ nome: "Mais usados", emojis: usados }, ...GRUPOS] : GRUPOS;
    for (const grupo of grupos) {
      const titulo = document.createElement("p");
      titulo.className = "caixa-emojis__grupo";
      titulo.textContent = grupo.nome;
      const grade = document.createElement("div");
      grade.className = "caixa-emojis__grade";
      grade.setAttribute("role", "group");
      grade.setAttribute("aria-label", grupo.nome);
      for (const emoji of grupo.emojis) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "caixa-emojis__emoji";
        b.textContent = emoji;
        b.setAttribute("aria-label", `Inserir ${emoji}`);
        b.tabIndex = -1; // só o emoji "atual" entra no Tab (as setas andam entre eles)
        grade.append(b);
      }
      caixa.append(titulo, grade);
    }
  }

  // Todos os botões de emoji da caixa, na ordem da tela
  function todosOsEmojis() {
    return [...caixa.querySelectorAll(".caixa-emojis__emoji")];
  }

  // Põe o foco num emoji (setas do teclado). Só o focado fica "tabulável" (tabIndex 0).
  function focar(indice) {
    const lista = todosOsEmojis();
    const alvo = lista[Math.max(0, Math.min(indice, lista.length - 1))];
    for (const b of lista) b.tabIndex = b === alvo ? 0 : -1;
    alvo?.focus();
  }

  // Abre a caixa de emojis acima do campo
  function abrir() {
    // Segunda proteção: campo travado (conversa que não é minha) não abre a caixa
    if (botao.disabled || campo.disabled) return;
    desenhar();
    caixa.hidden = false;
    botao.setAttribute("aria-expanded", "true");
    focar(0);
  }

  // Fecha a caixa (e, normalmente, devolve o cursor ao campo de mensagem)
  function fechar(voltarParaCampo = true) {
    if (caixa.hidden) return;
    caixa.hidden = true;
    botao.setAttribute("aria-expanded", "false");
    if (voltarParaCampo) campo.focus();
  }
  // O Esc dos atalhos (atalhos.js) fecha a caixa mesmo com o foco fora dela
  window.fecharCaixaEmojis = () => fechar(false);

  // Coloca o emoji onde o cursor está (ou no lugar do texto selecionado)
  function inserir(emoji) {
    if (campo.disabled) return; // a conversa travou enquanto a caixa estava aberta
    const inicio = campo.selectionStart ?? campo.value.length;
    const fim = campo.selectionEnd ?? campo.value.length;
    campo.setRangeText(emoji, inicio, fim, "end"); // "end" = cursor logo depois do emoji
    // Avisa o resto do painel que o texto mudou (altura da caixa, barra "/" etc.)
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    contarUso(emoji);
  }

  botao.addEventListener("click", () => (caixa.hidden ? abrir() : fechar()));

  caixa.addEventListener("click", (evento) => {
    const b = evento.target.closest(".caixa-emojis__emoji");
    if (!b) return;
    inserir(b.textContent);
    fechar(); // volta para o campo, com o cursor depois do emoji
  });

  // Teclado dentro da caixa: setas andam (8 por linha na grade), Home/End, Esc fecha
  const POR_LINHA = 8;
  caixa.addEventListener("keydown", (evento) => {
    const lista = todosOsEmojis();
    const atual = lista.indexOf(document.activeElement);
    const passos = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: POR_LINHA, ArrowUp: -POR_LINHA };
    if (evento.key === "Escape") {
      evento.preventDefault();
      fechar();
    } else if (evento.key in passos && atual >= 0) {
      evento.preventDefault();
      focar(atual + passos[evento.key]);
    } else if (evento.key === "Home") {
      evento.preventDefault();
      focar(0);
    } else if (evento.key === "End") {
      evento.preventDefault();
      focar(lista.length - 1);
    }
  });

  // Clicar fora da caixa (e fora do botão) fecha, sem roubar o foco de onde a pessoa clicou
  document.addEventListener("click", (evento) => {
    if (!caixa.hidden && !caixa.contains(evento.target) && !botao.contains(evento.target)) fechar(false);
  });
})();
