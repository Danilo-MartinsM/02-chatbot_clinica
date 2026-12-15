// ============================================================
// etiquetas.js — ETIQUETAS no painel (marcadores coloridos das conversas).
//
//   - pílulas coloridas no item da lista e no topo da conversa
//   - botão "Etiquetas" no topo da conversa e seção "Etiquetas" no drawer Dados:
//     uma caixinha de marcar para cada etiqueta do setor (marcar = aplicar, desmarcar = tirar)
//   - filtro "Etiqueta" acima da lista (vale em Abertas e Resolvidos), lembrado no navegador
//
// Quem CRIA as etiquetas é o admin, na página Configurações. Aqui só se usa.
// Carregado ANTES do script.js: aqui só ficam funções e cliques; quem chama
// carregarEtiquetas() no começo é o iniciar() do script.js.
// ============================================================

let etiquetasDoSetor = []; // [{ id, nome, cor }] — preenchida por carregarEtiquetas()

const filtroEtiqueta = document.querySelector("#filtro-etiqueta");
const caixaFiltroEtiqueta = document.querySelector("#filtro-etiqueta-caixa");
const botaoEtiquetas = document.querySelector("#botao-etiquetas");
const menuEtiquetas = document.querySelector("#menu-etiquetas");

// Pílulas: <span class="etiquetas"><span class="etiqueta etiqueta--azul">Orçamento</span>...</span>
// A cor vem por CLASSE (etiqueta--azul), e o tom de cada classe está no style.css.
function montarPilulas(etiquetas) {
  const caixa = document.createElement("span");
  caixa.className = "etiquetas";
  for (const etiqueta of etiquetas ?? []) {
    const pilula = document.createElement("span");
    pilula.className = `etiqueta etiqueta--${etiqueta.cor}`;
    pilula.textContent = etiqueta.nome; // textContent: o nome é seguro mesmo com "<" ou ">"
    caixa.appendChild(pilula);
  }
  return caixa;
}

// Busca as etiquetas do setor e atualiza o filtro (no começo e quando o admin muda alguma)
async function carregarEtiquetas() {
  etiquetasDoSetor = await api("/api/etiquetas");

  // Refaz as opções do filtro, mantendo a escolhida (se ela ainda existir)
  const escolhida = lerFiltroEtiqueta();
  filtroEtiqueta.replaceChildren(new Option("Todas", ""));
  // Quem atende em vários setores vê de qual setor é cada etiqueta: "Orçamento (Enfermagem)"
  const varios = eu?.setores?.length > 1;
  for (const etiqueta of etiquetasDoSetor) {
    const setor = varios ? eu.setores.find((s) => s.id === etiqueta.setorId)?.nome : "";
    filtroEtiqueta.appendChild(new Option(setor ? `${etiqueta.nome} (${setor})` : etiqueta.nome, etiqueta.id));
  }
  const aindaExiste = etiquetasDoSetor.some((e) => String(e.id) === escolhida);
  filtroEtiqueta.value = aindaExiste ? escolhida : "";
  if (!aindaExiste) guardarFiltroEtiqueta("");

  mostrarFiltroEtiqueta();
  // Setor sem etiquetas: o botão do topo da conversa não aparece (não teria o que marcar)
  botaoEtiquetas.hidden = etiquetasDoSetor.length === 0;
  if (etiquetasDoSetor.length === 0) fecharMenuEtiquetas();
}

// O filtro aparece em Abertas e Resolvidos (na Busca, não), e só se o setor tem etiquetas
function mostrarFiltroEtiqueta() {
  caixaFiltroEtiqueta.hidden = statusAtual === "BUSCA" || etiquetasDoSetor.length === 0;
}

// O pedaço do endereço que o script.js junta nas listas: "&etiqueta=7" (ou nada)
function parametroDoFiltroEtiqueta() {
  if (statusAtual === "BUSCA" || !filtroEtiqueta.value) return "";
  return `&etiqueta=${encodeURIComponent(filtroEtiqueta.value)}`;
}

// Lembrar o filtro no navegador (localStorage), como o "Só as minhas"
function lerFiltroEtiqueta() {
  try {
    return localStorage.getItem("filtroEtiqueta") ?? "";
  } catch {
    return ""; // sem localStorage: começa em "Todas"
  }
}
// Lembra o filtro de etiqueta escolhido (continua o mesmo ao recarregar a página)
function guardarFiltroEtiqueta(valor) {
  try {
    localStorage.setItem("filtroEtiqueta", valor);
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
}

filtroEtiqueta.addEventListener("change", () => {
  guardarFiltroEtiqueta(filtroEtiqueta.value);
  carregarLista({ esqueleto: true }).catch(console.error);
});

// ---------- Aplicar / tirar ----------
// Uma caixinha de marcar por etiqueta do setor, já marcada se a conversa tem a etiqueta.
// Usado no menu do botão "Etiquetas" e na seção do drawer (os dois ficam iguais).
function montarEscolhaDeEtiquetas(lugar, atendimento) {
  lugar.replaceChildren();
  if (etiquetasDaConversa(atendimento).length === 0) {
    lugar.appendChild(criarElemento("p", "drawer__ajuda", "Nenhuma etiqueta no setor. O admin cria no menu lateral, em Etiquetas."));
    return;
  }
  const temNaConversa = new Set((atendimento.etiquetas ?? []).map((e) => e.id));
  for (const etiqueta of etiquetasDaConversa(atendimento)) {
    const rotulo = criarElemento("label", "escolha-etiqueta", "");
    const caixa = document.createElement("input");
    caixa.type = "checkbox";
    caixa.checked = temNaConversa.has(etiqueta.id);
    caixa.addEventListener("change", () => mudarEtiqueta(atendimento.id, etiqueta, caixa));
    rotulo.appendChild(caixa);
    rotulo.appendChild(montarPilulas([etiqueta]));
    lugar.appendChild(rotulo);
  }
}

// Marcou → PUT (aplica). Desmarcou → DELETE (tira). Depois atualiza lista e conversa.
async function mudarEtiqueta(atendimentoId, etiqueta, caixa) {
  const aplicar = caixa.checked;
  caixa.disabled = true; // evita clique duplo enquanto o servidor responde
  try {
    await api(`/api/atendimentos/${atendimentoId}/etiquetas/${etiqueta.id}`, { method: aplicar ? "PUT" : "DELETE" });
    await atualizarTudo();
  } catch (erro) {
    caixa.checked = !aplicar; // não deu: volta a caixinha como estava
    mostrarToast(erro.message, "erro");
  } finally {
    caixa.disabled = false;
  }
}

// As etiquetas que dá para pôr nesta conversa: só as do setor DELA
// (quem atende em vários setores recebe as etiquetas de todos)
function etiquetasDaConversa(atendimento) {
  return etiquetasDoSetor.filter((e) => e.setorId === undefined || e.setorId === atendimento.setorId);
}

// Chamado pelo carregarConversa (script.js) sempre que a conversa é desenhada
function mostrarEtiquetasDaConversa(atendimento) {
  // Setor da conversa sem etiquetas: o botão do topo não aparece (não teria o que marcar)
  botaoEtiquetas.hidden = etiquetasDaConversa(atendimento).length === 0;
  document.querySelector("#conversa-etiquetas").replaceChildren(montarPilulas(atendimento.etiquetas));
  montarEscolhaDeEtiquetas(menuEtiquetas, atendimento);
  montarEscolhaDeEtiquetas(document.querySelector("#drawer-etiquetas"), atendimento);
}

// ---------- Menu do botão "Etiquetas" (topo da conversa) ----------
function fecharMenuEtiquetas() {
  menuEtiquetas.hidden = true;
  botaoEtiquetas.setAttribute("aria-expanded", "false");
}
botaoEtiquetas.addEventListener("click", () => {
  const abrir = menuEtiquetas.hidden;
  menuEtiquetas.hidden = !abrir;
  botaoEtiquetas.setAttribute("aria-expanded", String(abrir));
  if (abrir) menuEtiquetas.querySelector("input")?.focus(); // teclado: já cai na 1ª caixinha
});
// Clicar fora fecha; Esc fecha e volta para o botão
document.addEventListener("click", (evento) => {
  if (!menuEtiquetas.hidden && !menuEtiquetas.contains(evento.target) && !botaoEtiquetas.contains(evento.target)) {
    fecharMenuEtiquetas();
  }
});
menuEtiquetas.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape") {
    fecharMenuEtiquetas();
    botaoEtiquetas.focus();
  }
});
