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

// ---------- DIA DAS MENSAGENS (como no WhatsApp) ----------
// Entre as mensagens de dias diferentes aparece uma "pílula" no meio com o dia:
//   "Hoje", "Ontem", o dia da semana (até 6 dias atrás) ou a data ("12/12/2026").
// Usado na conversa (script.js) e nos grupos (grupos.js).

// Chave do dia LOCAL (não UTC): "2026-12-18". Serve para comparar duas mensagens.
function chaveDoDia(data) {
  const d = new Date(data);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// O texto da pílula
function textoDoDia(data) {
  const d = new Date(data);
  const meiaNoite = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  // Quantos dias atrás (Math.round evita erro de 1 hora no horário de verão)
  const dias = Math.round((meiaNoite(new Date()) - meiaNoite(d)) / 86_400_000);
  if (dias === 0) return "Hoje";
  if (dias === 1) return "Ontem";
  if (dias > 1 && dias < 7) {
    const semana = d.toLocaleDateString("pt-BR", { weekday: "long" }); // "segunda-feira"
    return semana.charAt(0).toUpperCase() + semana.slice(1);
  }
  return d.toLocaleDateString("pt-BR"); // "12/12/2026"
}

// Cria a pílula. data-dia guarda a chave, para saber depois qual foi o último dia da tela.
function separadorDeDia(data) {
  const separador = document.createElement("div");
  separador.className = "dia-mensagens";
  separador.dataset.dia = chaveDoDia(data);
  const texto = document.createElement("span");
  texto.textContent = textoDoDia(data);
  separador.appendChild(texto);
  return separador;
}

// Monta a lista de balões com as pílulas no meio. "montar" é a função que cria o balão.
// Ex.: caixa.replaceChildren(...comSeparadoresDeDia(mensagens, montarBalao))
function comSeparadoresDeDia(mensagens, montar) {
  const itens = [];
  let diaAnterior = null;
  for (const mensagem of mensagens) {
    const dia = chaveDoDia(mensagem.enviadaEm);
    if (dia !== diaAnterior) itens.push(separadorDeDia(mensagem.enviadaEm));
    diaAnterior = dia;
    itens.push(montar(mensagem));
  }
  return itens;
}

// Antes de colocar um balão NOVO no fim (ex.: a mensagem que a atendente acabou de mandar):
// se o último dia na tela não é hoje, põe a pílula "Hoje" antes.
function separadorSeDiaNovo(caixa, data) {
  const pilulas = caixa.querySelectorAll(".dia-mensagens");
  const ultimo = pilulas[pilulas.length - 1];
  if (ultimo?.dataset.dia !== chaveDoDia(data)) caixa.appendChild(separadorDeDia(data));
}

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

// Os dados chegaram (ou deu erro): tira o aviso de "carregando" do leitor de tela.
// "Carregar e revelar": se a caixa ESTAVA com o esqueleto, os itens novos aparecem com um
// leve deslize, um depois do outro (CSS .revelar). Nas atualizações automáticas não tem
// esqueleto, então a lista não fica "dançando" a cada 30 s.
function terminarEsqueleto(caixa) {
  if (!caixa.hasAttribute("aria-busy")) return;
  caixa.removeAttribute("aria-busy");
  caixa.classList.add("revelar");
  setTimeout(() => caixa.classList.remove("revelar"), 700);
}

// ---------- BOTÃO VIRA PROGRESSO ----------
// Para ações que demoram (salvar, gerar arquivo, a IA reler a conversa): o PRÓPRIO botão mostra
// uma rodinha girando enquanto espera e um "✓" verde rápido quando dá certo. Assim a atendente
// vê que o clique "pegou" e não clica de novo.
//   await comProgresso(botao, () => api(...), { texto: "Salvando…", textoOk: "Salvo" })
// Devolve o que a tarefa devolveu. Se a tarefa der erro, o botão volta ao normal e o erro
// segue para quem chamou (que mostra o aviso vermelho, como antes).
async function comProgresso(botao, tarefa, { texto = "Salvando…", textoOk = "Pronto" } = {}) {
  const original = [...botao.childNodes]; // guarda o conteúdo (texto e ícones) para devolver
  // Trava a largura: o botão não "pula" de tamanho quando o texto muda
  botao.style.minWidth = `${botao.offsetWidth}px`;
  const trocarTexto = (classe, conteudo) => {
    botao.classList.remove("botao--carregando", "botao--feito");
    if (classe) botao.classList.add(classe);
    botao.replaceChildren(...conteudo);
  };
  const rodinha = document.createElement("span");
  rodinha.className = "rodinha";
  rodinha.setAttribute("aria-hidden", "true");

  botao.disabled = true;
  botao.setAttribute("aria-busy", "true");
  trocarTexto("botao--carregando", [rodinha, document.createTextNode(texto)]);
  const voltar = () => {
    trocarTexto(null, original);
    botao.disabled = false;
    botao.removeAttribute("aria-busy");
    botao.style.minWidth = "";
  };
  try {
    const resultado = await tarefa();
    trocarTexto("botao--feito", [document.createTextNode(`✓ ${textoOk}`)]);
    setTimeout(voltar, 1200); // mostra o ✓ por pouco mais de 1 s
    return resultado;
  } catch (erro) {
    voltar();
    throw erro;
  }
}

// ---------- SEGURAR PARA CONFIRMAR ----------
// Em ações que não têm volta (ex.: Encerrar atendimento), no lugar da janela "Tem certeza?":
// a pessoa SEGURA o botão com o mouse (ou o dedo) e ele vai enchendo; soltou antes, nada acontece.
// É mais rápido que a janela e evita encerrar sem querer com um clique perdido.
//   segurarParaConfirmar(botao, { aoConfirmar, aoUsarTeclado, dica: "Segure para encerrar" })
// Pelo TECLADO (Enter, espaço ou atalho que chama botao.click()) não dá para "segurar":
// aí roda aoUsarTeclado (ex.: abre a janela de confirmação de sempre).
function segurarParaConfirmar(botao, { aoConfirmar, aoUsarTeclado, dica, ms = 800 }) {
  botao.classList.add("botao--segurar");
  botao.style.setProperty("--segurar-ms", `${ms}ms`);
  botao.title = `${dica} (ou use o teclado)`;
  let timer = null;
  let inicio = 0;

  const comecar = (evento) => {
    if (evento.button !== 0 || botao.disabled) return; // só o botão esquerdo
    inicio = Date.now();
    botao.classList.add("botao--segurando"); // o CSS faz a barra encher em "ms"
    timer = setTimeout(() => {
      timer = null;
      botao.classList.remove("botao--segurando");
      aoConfirmar();
    }, ms);
  };
  const parar = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    botao.classList.remove("botao--segurando");
    // Clique rápido: ensina o jeito certo (só uma vez a cada 3 s, sem encher de avisos)
    if (Date.now() - inicio < 300 && Date.now() - (botao._ultimaDica ?? 0) > 3000) {
      botao._ultimaDica = Date.now();
      mostrarToast(`${dica}.`, "info", 2500);
    }
  };

  botao.addEventListener("pointerdown", comecar);
  botao.addEventListener("pointerup", parar);
  botao.addEventListener("pointerleave", parar);
  botao.addEventListener("pointercancel", parar);
  // No celular, segurar o dedo abre o menu do navegador: aqui não
  botao.addEventListener("contextmenu", (evento) => evento.preventDefault());
  // detail === 0: o "clique" veio do teclado ou de um atalho (botao.click()), não do mouse
  botao.addEventListener("click", (evento) => {
    if (evento.detail === 0) aoUsarTeclado?.();
  });
}

// ---------- ABA DESLIZANTE ----------
// Uma barrinha verde embaixo da aba escolhida que DESLIZA até a nova aba quando ela muda
// (em vez de sumir de uma e aparecer na outra). Ajuda o olho a seguir a troca.
// Não mexe em quem troca as abas: só "observa" a classe de aba ativa mudar.
//   ligarAbaDeslizante(document.querySelector("#sub-abas"), "aba--ativa")
function ligarAbaDeslizante(barra, classeAtiva) {
  const indicador = document.createElement("span");
  indicador.className = "abas__indicador";
  indicador.setAttribute("aria-hidden", "true");
  barra.appendChild(indicador);
  barra.classList.add("abas--deslizante");

  const posicionar = () => {
    const ativa = barra.querySelector(`.${classeAtiva}`);
    indicador.hidden = !ativa || !ativa.offsetWidth;
    if (indicador.hidden) return;
    indicador.style.width = `${ativa.offsetWidth}px`;
    indicador.style.transform = `translateX(${ativa.offsetLeft}px)`;
  };
  // MutationObserver: avisa quando a classe de alguma aba muda (trocou de aba)
  new MutationObserver(posicionar).observe(barra, { subtree: true, attributes: true, attributeFilter: ["class"] });
  // ResizeObserver: avisa quando a largura muda (arrastar a divisória, janela menor, aba que reaparece)
  new ResizeObserver(posicionar).observe(barra);
  posicionar();
  // Só depois de achar o lugar inicial liga o deslize (senão ele "voa" da esquerda ao abrir a página)
  requestAnimationFrame(() => indicador.classList.add("abas__indicador--pronto"));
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
