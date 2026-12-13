// ============================================================
// acoes.js — AÇÕES nas mensagens, como no WhatsApp Web:
//   ▾ menu em cada balão (ou botão direito): reagir, responder, copiar,
//     encaminhar, selecionar, editar e apagar
//   barra "Respondendo a..." em cima do campo de texto
//   modo "Selecionar": marcar várias e copiar/encaminhar de uma vez
//
// Carregado DEPOIS do script.js: usa as funções e variáveis dele (api, criarElemento,
// atendimentoAberto, estouAtendendo, mensagensNaTela, carregarConversa...).
// Cada mensagem vem do servidor com "pode" = { reagir, responder, editar, apagar }:
// o servidor decide (prazos, provedor, de quem é a mensagem); aqui só mostramos.
// ============================================================

const EMOJIS_RAPIDOS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

// ---------- Desenho: citação e reações ----------

// O quadrinho da mensagem citada, dentro da resposta. Clicar leva até a original.
function montarCitacao(citada) {
  const caixa = criarElemento("button", "citacao", "");
  caixa.type = "button";
  caixa.title = "Ir até a mensagem";
  caixa.appendChild(criarElemento("span", "citacao__autor", citada.autor));
  const resumo = citada.texto || { IMAGEM: "📷 Foto", AUDIO: "🎤 Áudio", VIDEO: "🎬 Vídeo", DOCUMENTO: "📄 Documento", FIGURINHA: "Figurinha" }[citada.tipo] || "";
  caixa.appendChild(criarElemento("span", "citacao__texto", resumo));
  caixa.addEventListener("click", (evento) => {
    evento.stopPropagation();
    irParaMensagem(citada.id);
  });
  return caixa;
}

// suave: false = pula direto (usado pela busca: a conversa acabou de abrir e pode se
// atualizar sozinha logo em seguida; com a rolagem suave ainda andando, ela voltaria para o fim)
function irParaMensagem(id, { suave = true } = {}) {
  const balao = areaMensagens.querySelector(`.balao[data-id="${id}"]`);
  if (!balao) return mostrarToast("A mensagem original não está nesta conversa.", "info");
  balao.scrollIntoView({ behavior: suave ? "smooth" : "auto", block: "center" });
  balao.classList.add("balao--destaque"); // pisca para a pessoa achar
  setTimeout(() => balao.classList.remove("balao--destaque"), 1600);
}

// "Selinho" com as reações: a do contato e a da clínica
function montarReacoes(reacoes) {
  const caixa = criarElemento("div", "reacoes", "");
  for (const r of reacoes) {
    const item = criarElemento("span", "reacoes__item", r.emoji);
    item.title = r.deContato ? "Reação do contato" : "Reação da clínica";
    caixa.appendChild(item);
  }
  return caixa;
}

// ---------- Menu de ações (▾) ----------

const menu = criarElemento("div", "menu-mensagem", "");
menu.setAttribute("role", "menu");
menu.hidden = true;
document.body.appendChild(menu);

// Coloca a setinha ▾ no balão (aparece ao passar o mouse) e o botão direito do mouse
function prepararMenu(balao, mensagem) {
  // id negativo = balão provisório (ainda enviando): sem menu
  if (mensagem.remetente === "SISTEMA" || modoSelecao || mensagem.id < 0) return;
  const seta = criarElemento("button", "balao__menu", "▾");
  seta.type = "button";
  seta.title = "Mais opções";
  seta.setAttribute("aria-label", "Mais opções");
  seta.setAttribute("aria-haspopup", "menu");
  seta.addEventListener("click", (evento) => {
    evento.stopPropagation();
    abrirMenu(mensagem, seta.getBoundingClientRect());
  });
  balao.appendChild(seta);
  balao.addEventListener("contextmenu", (evento) => {
    evento.preventDefault(); // não abre o menu do navegador
    abrirMenu(mensagem, { left: evento.clientX, right: evento.clientX, top: evento.clientY, bottom: evento.clientY });
  });
}

// Cria um item (botão) do menu ▾. perigo=true pinta de vermelho (ex.: Apagar).
function itemDoMenu(texto, acao, { perigo = false } = {}) {
  const item = criarElemento("button", "menu-mensagem__item", texto);
  item.type = "button";
  item.setAttribute("role", "menuitem");
  if (perigo) item.classList.add("menu-mensagem__item--perigo");
  item.addEventListener("click", () => {
    fecharMenu();
    acao();
  });
  return item;
}

// Monta e mostra o menu ▾ de uma mensagem, só com as ações que ela permite (mensagem.pode,
// que vem do servidor) e que o WhatsApp ligado suporta.
function abrirMenu(mensagem, posicao) {
  menu.innerHTML = "";
  const pode = mensagem.pode ?? {};
  // Para mudar algo no WhatsApp do contato, a conversa tem que estar comigo
  const comigo = estouAtendendo;

  // Linha de emojis (o que já está escolhido fica marcado; clicar de novo tira)
  if (comigo && pode.reagir) {
    const minha = mensagem.reacoes?.find((r) => !r.deContato)?.emoji;
    const linha = criarElemento("div", "menu-mensagem__emojis", "");
    for (const emoji of EMOJIS_RAPIDOS) {
      const botao = criarElemento("button", "menu-mensagem__emoji", emoji);
      botao.type = "button";
      botao.setAttribute("aria-label", `Reagir com ${emoji}`);
      if (emoji === minha) botao.classList.add("menu-mensagem__emoji--escolhido");
      botao.addEventListener("click", () => {
        fecharMenu();
        reagirA(mensagem, emoji === minha ? "" : emoji);
      });
      linha.appendChild(botao);
    }
    menu.appendChild(linha);
  }

  if (comigo && pode.responder) menu.appendChild(itemDoMenu("Responder", () => responderA(mensagem)));
  if (mensagem.texto) menu.appendChild(itemDoMenu("Copiar", () => copiarTexto(mensagem.texto, "Mensagem copiada.")));
  if (!mensagem.apagada) menu.appendChild(itemDoMenu("Encaminhar", () => encaminhar([mensagem.id])));
  menu.appendChild(itemDoMenu("Selecionar", () => entrarNaSelecao(mensagem.id)));
  if (comigo && pode.editar) menu.appendChild(itemDoMenu("Editar", () => editarMensagem(mensagem)));
  if (comigo && pode.apagar) menu.appendChild(itemDoMenu("Apagar para todos", () => apagarMensagem(mensagem), { perigo: true }));

  // Posição: embaixo da seta; se não couber na tela, abre para cima / para a esquerda
  menu.hidden = false;
  const { width, height } = menu.getBoundingClientRect();
  const esquerda = Math.min(posicao.left, window.innerWidth - width - 8);
  const cabeEmbaixo = posicao.bottom + height + 8 < window.innerHeight;
  menu.style.left = `${Math.max(8, esquerda)}px`;
  menu.style.top = `${cabeEmbaixo ? posicao.bottom + 4 : Math.max(8, posicao.top - height - 4)}px`;
  menu.querySelector("button")?.focus();
}

// Esconde o menu ▾
function fecharMenu() {
  menu.hidden = true;
}

// Fecha ao clicar fora, apertar Esc ou a PESSOA rolar a conversa (rodinha ou dedo).
// Não usamos o evento "scroll": o redesenho da conversa também rola, e fecharia o menu sozinho.
document.addEventListener("click", (evento) => {
  if (!menu.hidden && !menu.contains(evento.target)) fecharMenu();
});
document.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape") fecharMenu();
});
areaMensagens.addEventListener("wheel", fecharMenu, { passive: true });
areaMensagens.addEventListener("touchmove", fecharMenu, { passive: true });

// ---------- Cada ação ----------

async function reagirA(mensagem, emoji) {
  try {
    await api(`/api/mensagens/${mensagem.id}/reacao`, { method: "POST", corpo: { emoji } });
    await carregarConversa();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// "Respondendo a ..." em cima do campo; a próxima mensagem (ou arquivo) sai citando esta
let respondendoA = null;

// "Responder": mostra a barra acima do campo com o trecho da mensagem citada.
// O id dela vai junto quando a atendente enviar (respondeAId).
function responderA(mensagem) {
  respondendoA = mensagem;
  document.querySelector("#respondendo-autor").textContent = mensagem.autor;
  document.querySelector("#respondendo-texto").textContent =
    mensagem.texto || (mensagem.anexo ? `📎 ${mensagem.anexo.nome || "Anexo"}` : "");
  document.querySelector("#respondendo").hidden = false;
  campoEnvio.focus();
}

// Fecha a barra de "respondendo a..." (botão X, Esc ou depois de enviar)
function cancelarResposta() {
  respondendoA = null;
  const barra = document.querySelector("#respondendo");
  if (barra) barra.hidden = true;
}
document.querySelector("#respondendo-cancelar").addEventListener("click", cancelarResposta);

// "Editar": pede o texto novo numa janelinha e manda para o servidor (só WhatsApp Web, até 15 min)
async function editarMensagem(mensagem) {
  const texto = await pedirTexto({
    titulo: "Editar mensagem",
    mensagem: "O contato vê a mensagem mudada, com a marca \"editada\". Dá para editar até 15 minutos depois de enviar.",
    inicial: mensagem.texto,
    textoBotao: "Salvar",
  });
  if (texto === null || texto.trim() === mensagem.texto) return; // cancelou ou não mudou nada
  try {
    await api(`/api/mensagens/${mensagem.id}`, { method: "PATCH", corpo: { texto } });
    await carregarConversa();
    mostrarToast("Mensagem editada.");
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// "Apagar para todos": confirma antes, porque não tem volta no WhatsApp do contato
async function apagarMensagem(mensagem) {
  const ok = await confirmar({
    titulo: "Apagar para todos?",
    mensagem: "A mensagem some do WhatsApp do contato e aparece como \"Mensagem apagada\". " +
      "O texto original fica guardado no registro do atendimento.",
    textoBotao: "Apagar",
    perigo: true,
  });
  if (!ok) return;
  try {
    await api(`/api/mensagens/${mensagem.id}`, { method: "DELETE" });
    await carregarConversa();
    mostrarToast("Mensagem apagada para todos.");
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// Encaminhar: escolhe uma conversa que está COMIGO (menos esta) e manda tudo de novo lá
async function encaminhar(ids) {
  let destinos;
  try {
    destinos = (await api("/api/atendimentos?status=EM_ATENDIMENTO&minhas=1")).filter((a) => a.id !== atendimentoAberto);
  } catch (erro) {
    return mostrarToast(erro.message, "erro");
  }
  if (!destinos.length) {
    return mostrarToast("Para encaminhar, assuma antes a conversa de destino (ela precisa estar com você).", "info", 6000);
  }
  const escolha = await escolherOpcao({
    titulo: ids.length === 1 ? "Encaminhar mensagem" : `Encaminhar ${ids.length} mensagens`,
    mensagem: "Para qual conversa? (só aparecem as que estão com você)",
    opcoes: destinos.map((a) => ({ valor: a.id, texto: a.nome })),
    textoBotao: "Encaminhar",
  });
  if (!escolha) return;
  try {
    const r = await api("/api/mensagens/encaminhar", {
      method: "POST",
      corpo: { ids, destinoId: Number(escolha.opcao) },
    });
    sairDaSelecao();
    const nome = destinos.find((d) => String(d.id) === escolha.opcao)?.nome;
    mostrarToast(`${r.encaminhadas} mensagem(ns) encaminhada(s) para ${nome}.`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// ---------- Modo "Selecionar" ----------
let modoSelecao = false;
const selecionadas = new Set();

// Chamado pelo montarBalao: no modo seleção, o balão ganha a caixinha e o clique marca/desmarca
function prepararSelecao(balao, mensagem) {
  if (!modoSelecao || mensagem.remetente === "SISTEMA" || mensagem.apagada || mensagem.id < 0) return;
  balao.classList.add("balao--selecionavel");
  if (selecionadas.has(mensagem.id)) balao.classList.add("balao--selecionada");
  const marcar = criarElemento("span", "balao__marcar", selecionadas.has(mensagem.id) ? "✓" : "");
  marcar.setAttribute("aria-hidden", "true");
  balao.appendChild(marcar);
  balao.tabIndex = 0;
  balao.setAttribute("role", "checkbox");
  balao.setAttribute("aria-checked", String(selecionadas.has(mensagem.id)));
  // Marca/desmarca só mudando a tela (sem buscar a conversa de novo no servidor)
  const alternar = () => {
    const marcada = !selecionadas.has(mensagem.id);
    if (marcada) selecionadas.add(mensagem.id);
    else selecionadas.delete(mensagem.id);
    balao.classList.toggle("balao--selecionada", marcada);
    balao.setAttribute("aria-checked", String(marcada));
    marcar.textContent = marcada ? "✓" : "";
    atualizarContador();
  };
  // "true" = captura: pega o clique ANTES da foto/documento dentro do balão.
  // Assim, selecionando, clicar numa foto marca a mensagem em vez de abrir a foto.
  balao.addEventListener(
    "click",
    (evento) => {
      evento.preventDefault();
      evento.stopPropagation();
      alternar();
    },
    true
  );
  balao.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), alternar()));
}

// Modo SELEÇÃO (para encaminhar várias): esconde o campo de mensagem e mostra a barra de seleção
function entrarNaSelecao(primeiraId) {
  modoSelecao = true;
  selecionadas.clear();
  selecionadas.add(primeiraId);
  formEnvio.hidden = true;
  document.querySelector("#barra-selecao").hidden = false;
  redesenharSelecao();
}

// Sai do modo seleção e volta o campo de mensagem
function sairDaSelecao() {
  if (!modoSelecao) return;
  modoSelecao = false;
  selecionadas.clear();
  document.querySelector("#barra-selecao").hidden = true;
  if (atendimentoAberto) {
    formEnvio.hidden = false;
    carregarConversa();
  }
}

// Contador "2 selecionadas" (e desliga os botões se não tiver nenhuma)
function atualizarContador() {
  const n = selecionadas.size;
  document.querySelector("#selecao-contagem").textContent = `${n} selecionada${n === 1 ? "" : "s"}`;
  document.querySelector("#selecao-copiar").disabled = n === 0;
  document.querySelector("#selecao-encaminhar").disabled = n === 0;
}

// Ao entrar no modo: redesenha a conversa uma vez (para aparecerem as caixinhas)
function redesenharSelecao() {
  atualizarContador();
  carregarConversa();
}

document.querySelector("#selecao-cancelar").addEventListener("click", sairDaSelecao);

// Copiar as selecionadas: uma por linha, com hora e autor (como no WhatsApp)
document.querySelector("#selecao-copiar").addEventListener("click", () => {
  const linhas = [...selecionadas]
    .map((id) => mensagensNaTela.get(id))
    .filter(Boolean)
    .sort((a, b) => new Date(a.enviadaEm) - new Date(b.enviadaEm))
    .map((m) => `[${formatarHora(m.enviadaEm)}] ${m.autor}: ${m.texto || (m.anexo ? `[${m.anexo.nome || "anexo"}]` : "")}`);
  copiarTexto(linhas.join("\n"), `${linhas.length} mensagem(ns) copiada(s).`);
});

document.querySelector("#selecao-encaminhar").addEventListener("click", () => encaminhar([...selecionadas]));
