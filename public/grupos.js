// ============================================================
// grupos.js — página GRUPOS (grupos.html).
//
// Lista à esquerda, grupo aberto à direita (igual ao painel de Conversas).
// O grupo aberto fica no "#" do endereço (grupos.html#3): o Voltar do navegador funciona.
//
// Os dados vêm de /api/grupos (src/rotas/grupos.js). A IA não participa de nada aqui:
// a equipe só lê e, se quiser, escreve no grupo (sai com o nome dela em negrito).
// Tempo real: o mesmo /api/eventos do painel avisa "grupo" (mensagem nova) e "grupos" (lista mudou).
// ============================================================

// Igual ao api() das outras páginas: todos os pedidos passam por aqui
async function api(caminho, opcoes = {}) {
  const resposta = await fetch(caminho, {
    ...opcoes,
    headers: { "Content-Type": "application/json" },
    body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
  });
  if (resposta.status === 401) {
    window.location.href = "login.html";
    throw new Error("Sem login");
  }
  let dados;
  try {
    dados = await resposta.json();
  } catch {
    throw new Error("O servidor está desatualizado: reinicie o servidor (Ctrl+C e ligue de novo).");
  }
  if (resposta.status === 403 && dados.trocarSenha) {
    window.location.href = "conta.html";
    throw new Error("Trocar senha");
  }
  if (!resposta.ok) throw new Error(dados.erro || "Erro no servidor");
  return dados;
}

// Cria um elemento com classe e texto (textContent: seguro, não interpreta HTML)
function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined && texto !== null) elemento.textContent = texto;
  return elemento;
}

// "5585999998888" → "+55 (85) 99999-8888"
function formatarTelefone(telefone) {
  const p = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(telefone ?? "");
  return p ? `+55 (${p[1]}) ${p[2]}-${p[3]}` : telefone;
}

// Só a hora ("14:32"): o dia já aparece na pílula acima das mensagens daquele dia
function formatarHora(data) {
  return new Date(data).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// Na LISTA de grupos: hoje "14:32", ontem "Ontem", antes a data (como no WhatsApp)
function formatarQuando(data) {
  const dia = textoDoDia(data); // ui.js
  return dia === "Hoje" ? formatarHora(data) : dia;
}

const NOMES_TIPO = { IMAGEM: "📷 Foto", AUDIO: "🎤 Áudio", VIDEO: "🎥 Vídeo", DOCUMENTO: "📄 Documento", FIGURINHA: "Figurinha" };

// Quem escreveu, do jeito que aparece no balão e na prévia
function autorDe(m) {
  if (m.porPainel) return `${m.autorNome ?? "Equipe"} (painel)`;
  if (m.daClinica) return "Celular da clínica";
  return m.autorNome || formatarTelefone(m.autorTelefone) || "Participante";
}

// ---------- Elementos da página ----------
const listaEl = document.getElementById("lista-grupos");
const vazioListaEl = document.getElementById("grupos-vazio");
const buscaEl = document.getElementById("busca-grupos");
const vazioGrupoEl = document.getElementById("grupo-vazio");
const cabecalhoEl = document.getElementById("grupo-cabecalho");
const nomeEl = document.getElementById("grupo-nome");
const infoEl = document.getElementById("grupo-info");
const mensagensEl = document.getElementById("grupo-mensagens");
const formEl = document.getElementById("grupo-enviar");
const textoEl = document.getElementById("grupo-texto");

let grupos = []; // a lista que veio do servidor
let disponivel = true; // false = modo Meta (grupos não existem lá)
let grupoAberto = null; // id do grupo aberto
let mensagens = []; // as mensagens do grupo aberto (da mais velha para a mais nova)
let temMais = false; // há mensagens mais antigas para carregar?

// ============================================================
// LISTA
// ============================================================
async function carregarLista() {
  try {
    const dados = await api("/api/grupos");
    grupos = dados.grupos;
    disponivel = dados.disponivel;
    desenharLista();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// Tira acento e deixa minúsculo, para a busca achar "Enfermagem" digitando "enfermagem"
const semAcento = (texto) => String(texto ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function desenharLista() {
  const termo = semAcento(buscaEl.value.trim());
  const visiveis = grupos.filter((g) => !termo || semAcento(g.nome).includes(termo));
  // Mais de um setor na lista (admin, ou atendente de vários setores): mostra o setor de cada grupo
  const variosSetores = new Set(grupos.map((g) => g.setor.id)).size > 1;

  listaEl.replaceChildren(...visiveis.map((g) => montarItem(g, variosSetores)));
  vazioListaEl.hidden = visiveis.length > 0;
  if (!grupos.length) {
    vazioListaEl.textContent = disponivel
      ? "Nenhum grupo ainda. Eles aparecem quando o número do setor está conectado (menu > WhatsApp)."
      : "Grupos só funcionam no modo WhatsApp Web (QR Code). A API oficial da Meta não enxerga grupos.";
  } else if (!visiveis.length) {
    vazioListaEl.textContent = "Nenhum grupo com esse nome.";
  }
}

function montarItem(g, variosSetores) {
  const item = criarElemento("li", "conversa-item");
  if (g.id === grupoAberto) item.classList.add("conversa-item--aberta");
  if (g.naoLidas > 0) item.classList.add("conversa-item--nao-lida");

  // "Avatar" do grupo: o desenho de pessoas (o WhatsApp não manda a foto do grupo para nós)
  const avatar = criarElemento("span", "avatar grupos__avatar", "👥");
  avatar.setAttribute("aria-hidden", "true");
  item.appendChild(avatar);

  const corpo = criarElemento("div", "conversa-item__corpo");
  const linha1 = criarElemento("div", "conversa-item__linha");
  linha1.appendChild(criarElemento("span", "conversa-item__nome", g.nome));
  if (g.ultimaMensagemEm) linha1.appendChild(criarElemento("span", "conversa-item__tempo", formatarQuando(g.ultimaMensagemEm)));

  const linha2 = criarElemento("div", "conversa-item__linha");
  const previa = g.ultima
    ? `${autorDe(g.ultima)}: ${g.ultima.texto || NOMES_TIPO[g.ultima.tipo] || ""}`
    : "Sem mensagens novas desde que o número conectou";
  linha2.appendChild(criarElemento("span", "conversa-item__previa", previa));
  if (g.naoLidas > 0) {
    const bolinha = criarElemento("span", "conversa-item__nao-lidas", g.naoLidas > 99 ? "99+" : String(g.naoLidas));
    bolinha.setAttribute("aria-label", g.naoLidas === 1 ? "1 mensagem não lida" : `${g.naoLidas} mensagens não lidas`);
    linha2.appendChild(bolinha);
  }

  const linha3 = criarElemento("div", "conversa-item__linha conversa-item__detalhe");
  if (variosSetores) linha3.appendChild(criarElemento("span", "pilula-setor", g.setor.nome));
  if (g.participantes) linha3.appendChild(criarElemento("span", "conversa-item__perfil", `${g.participantes} participantes`));

  corpo.append(linha1, linha2, linha3);
  item.appendChild(corpo);
  // Clicar abre o grupo (o "#" muda e o hashchange abre)
  item.tabIndex = 0;
  const abrir = () => { location.hash = String(g.id); };
  item.addEventListener("click", abrir);
  item.addEventListener("keydown", (e) => { if (e.key === "Enter") abrir(); });
  return item;
}

buscaEl.addEventListener("input", desenharLista);

// ============================================================
// GRUPO ABERTO
// ============================================================
async function abrirGrupo(id) {
  grupoAberto = id;
  desenharLista(); // pinta o item aberto
  if (!id) {
    vazioGrupoEl.hidden = false;
    cabecalhoEl.hidden = mensagensEl.hidden = formEl.hidden = true;
    return;
  }
  try {
    const dados = await api(`/api/grupos/${id}/mensagens`);
    if (grupoAberto !== id) return; // trocou de grupo enquanto carregava
    mensagens = dados.mensagens;
    temMais = dados.temMais;
    nomeEl.textContent = dados.grupo.nome;
    const partes = [dados.grupo.setor.nome];
    if (dados.grupo.participantes) partes.push(`${dados.grupo.participantes} participantes`);
    partes.push("a IA não participa");
    infoEl.textContent = partes.join(" · ");
    vazioGrupoEl.hidden = true;
    cabecalhoEl.hidden = mensagensEl.hidden = false;
    formEl.hidden = !disponivel; // modo Meta: só leitura
    desenharMensagens({ rolarParaFim: true });
    // Abrir zera as não lidas: atualiza a bolinha da lista
    const g = grupos.find((x) => x.id === id);
    if (g?.naoLidas) { g.naoLidas = 0; desenharLista(); }
  } catch (erro) {
    mostrarToast(erro.message, "erro");
    location.hash = "";
  }
}

// Recarrega as mensagens do grupo aberto (chegou mensagem nova), sem perder as antigas já carregadas
async function atualizarAberto() {
  if (!grupoAberto) return;
  const id = grupoAberto;
  const dados = await api(`/api/grupos/${id}/mensagens`).catch(() => null);
  if (!dados || grupoAberto !== id) return;
  const pertoDoFim = mensagensEl.scrollHeight - mensagensEl.scrollTop - mensagensEl.clientHeight < 80;
  const conhecidas = new Map(mensagens.map((m) => [m.id, m]));
  for (const m of dados.mensagens) conhecidas.set(m.id, m); // novas entram, as que mudaram (tiques) trocam
  mensagens = [...conhecidas.values()].sort((a, b) => a.id - b.id);
  desenharMensagens({ rolarParaFim: pertoDoFim });
}

function desenharMensagens({ rolarParaFim = false } = {}) {
  const itens = [];
  if (temMais) {
    const mais = criarElemento("button", "botao botao--pequeno grupos__mais", "Carregar mensagens mais antigas");
    mais.type = "button";
    mais.addEventListener("click", carregarAntigas);
    itens.push(mais);
  }
  if (!mensagens.length) {
    itens.push(criarElemento("p", "lista__vazia", "Nenhuma mensagem ainda. As mensagens aparecem aqui a partir de quando o número foi conectado."));
  }
  // Pílula do dia entre os balões ("Hoje", "Ontem", "12/12/2026"), como no WhatsApp (ui.js)
  itens.push(...comSeparadoresDeDia(mensagens, montarBalao));
  mensagensEl.replaceChildren(...itens);
  if (rolarParaFim) mensagensEl.scrollTop = mensagensEl.scrollHeight;
}

async function carregarAntigas() {
  if (!mensagens.length) return;
  const id = grupoAberto;
  try {
    const dados = await api(`/api/grupos/${id}/mensagens?antes=${mensagens[0].id}`);
    if (grupoAberto !== id) return;
    const alturaAntes = mensagensEl.scrollHeight;
    mensagens = [...dados.mensagens, ...mensagens];
    temMais = dados.temMais;
    desenharMensagens();
    mensagensEl.scrollTop = mensagensEl.scrollHeight - alturaAntes; // fica no mesmo lugar
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// Tiques das mensagens enviadas pelo painel (iguais aos das conversas)
const TIQUES = { ENVIADA: ["✓", "Enviada"], ENTREGUE: ["✓✓", "Entregue"], LIDA: ["✓✓", "Lida"], FALHOU: ["⚠", "Não enviada"] };

function montarBalao(m) {
  const balao = criarElemento("div", m.daClinica ? "balao balao--atendente" : "balao");
  balao.appendChild(criarElemento("span", "balao__autor", autorDe(m)));
  if (!m.daClinica && m.autorNome && m.autorTelefone) {
    balao.lastChild.appendChild(criarElemento("span", "grupos__telefone", ` ${formatarTelefone(m.autorTelefone)}`));
  }
  if (m.anexoMime) balao.appendChild(montarAnexo(m));
  if (m.texto) balao.appendChild(criarElemento("p", "balao__texto", m.texto));

  const hora = criarElemento("span", "balao__hora", formatarHora(m.enviadaEm));
  if (m.porPainel && TIQUES[m.statusEntrega]) {
    const [simbolo, nome] = TIQUES[m.statusEntrega];
    const tique = criarElemento("span", `grupos__tique grupos__tique--${m.statusEntrega.toLowerCase()}`, ` ${simbolo}`);
    tique.title = m.erroEntrega ? `${nome}: ${m.erroEntrega}` : nome;
    tique.setAttribute("aria-label", tique.title);
    hora.appendChild(tique);
  }
  balao.appendChild(hora);
  return balao;
}

// Foto, áudio e vídeo aparecem no balão; documento vira link para baixar
function montarAnexo(m) {
  const endereco = `/api/grupos/anexos/${m.id}`;
  if (m.anexoMime.startsWith("image/")) {
    const link = criarElemento("a", "grupos__anexo");
    link.href = endereco;
    link.target = "_blank";
    link.rel = "noopener";
    const img = criarElemento("img", "grupos__imagem");
    img.src = endereco;
    img.alt = m.anexoNome || "Foto";
    img.loading = "lazy";
    link.appendChild(img);
    return link;
  }
  if (m.anexoMime.startsWith("audio/")) {
    const audio = criarElemento("audio", "grupos__anexo");
    audio.controls = true;
    audio.preload = "none";
    audio.src = endereco;
    return audio;
  }
  if (m.anexoMime.startsWith("video/")) {
    const video = criarElemento("video", "grupos__anexo grupos__imagem");
    video.controls = true;
    video.preload = "metadata";
    video.src = endereco;
    return video;
  }
  const link = criarElemento("a", "grupos__anexo", `📎 ${m.anexoNome || "arquivo"}`);
  link.href = `${endereco}?baixar=1`;
  return link;
}

// ---------- Escrever no grupo ----------
formEl.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const texto = textoEl.value.trim();
  if (!texto || !grupoAberto) return;
  const botao = formEl.querySelector("button[type=submit]");
  botao.disabled = true;
  try {
    const nova = await api(`/api/grupos/${grupoAberto}/mensagens`, { method: "POST", corpo: { texto } });
    textoEl.value = "";
    ajustarAltura();
    if (!mensagens.some((m) => m.id === nova.id)) mensagens.push(nova);
    desenharMensagens({ rolarParaFim: true });
    if (nova.statusEntrega === "FALHOU") mostrarToast(`Não foi enviada: ${nova.erroEntrega ?? "erro no WhatsApp"}`, "erro");
    carregarLista();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  } finally {
    botao.disabled = false;
    textoEl.focus();
  }
});

// Enter envia; Shift+Enter pula linha (igual ao painel)
textoEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    formEl.requestSubmit();
  }
});
// O campo cresce com o texto (até umas 6 linhas)
function ajustarAltura() {
  textoEl.style.height = "auto";
  textoEl.style.height = `${Math.min(textoEl.scrollHeight, 160)}px`;
}
textoEl.addEventListener("input", ajustarAltura);

// ============================================================
// Começo + tempo real
// ============================================================
const idDoEndereco = () => {
  const n = Number(location.hash.slice(1));
  return Number.isInteger(n) && n > 0 ? n : null;
};
window.addEventListener("hashchange", () => abrirGrupo(idDoEndereco()));

(async () => {
  mostrarEsqueleto(listaEl, "lista", 6); // blocos cinza enquanto a lista não chega (ui.js)
  await carregarLista();
  terminarEsqueleto(listaEl);
  abrirGrupo(idDoEndereco());
})();

// Avisos do servidor: mensagem nova num grupo, ou a lista mudou (grupo novo, renomeado, lido)
const fonte = new EventSource("/api/eventos");
let esperaLista = null;
const atualizarListaLogo = () => {
  clearTimeout(esperaLista);
  esperaLista = setTimeout(carregarLista, 300); // várias mensagens juntas = uma atualização só
};
fonte.addEventListener("grupo", (evento) => {
  const { grupoId } = JSON.parse(evento.data || "{}");
  if (grupoId === grupoAberto) atualizarAberto();
  atualizarListaLogo();
});
fonte.addEventListener("grupos", atualizarListaLogo);
// O administrador pode ver grupos de setores em que não atende (sem aviso em tempo real): a cada minuto, confere
setInterval(() => {
  carregarLista();
  atualizarAberto();
}, 60000);
