// ============================================================
// script.js — o "cérebro" do PAINEL (roda no navegador).
//
// Antes (Bloco 2) os dados eram falsos, escritos aqui mesmo.
// Agora eles vêm do SERVIDOR: o painel PEDE (fetch) e DESENHA.
// As ideias são as mesmas que você aprendeu:
//   - criarElemento / montarItem / mostrarLista (tarefa 2.5)
//   - "apaga todas, acende a clicada" nas abas (tarefa 2.3)
//   - drawer com classList (tarefa 2.2)
//   - envio com submit + preventDefault (tarefa 2.4)
//
// Erro? F12 → Console (erros do JS) e F12 → Network/Rede (pedidos ao servidor).
// ============================================================

// ---------- Estado: o que o painel precisa "lembrar" ----------
let statusAtual = "AGUARDANDO"; // aba escolhida (começa na fila)
let atendimentoAberto = null; // id da conversa aberta na direita (ou null)

// ---------- Elementos da página (achados uma vez só) ----------
const listaConversas = document.querySelector("#lista-conversas");
const abas = document.querySelectorAll(".aba");
const areaMensagens = document.querySelector("#area_mensagens");
const formEnvio = document.querySelector("#form_enviar");
const campoEnvio = document.querySelector("#campo_enviar");
const drawer = document.querySelector(".drawer");

const NOMES_PERFIL = { FAMILIAR: "Familiar", MEDICO: "Médico", PACIENTE: "Paciente" };

// ============================================================
// 1. Conversar com o servidor
// ============================================================

// Função ajudante para TODOS os pedidos ao servidor.
// fetch(caminho) = "navegador, peça isto ao servidor". O cookie de login vai junto sozinho.
// async/await = "espere a resposta chegar antes de seguir" (sem travar a página).
async function api(caminho, opcoes = {}) {
  const resposta = await fetch(caminho, {
    ...opcoes,
    headers: { "Content-Type": "application/json" },
    body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
  });

  // 401 = não está logado (ou o login venceu) → volta para a tela de login
  if (resposta.status === 401) {
    window.location.href = "login.html";
    throw new Error("Sem login");
  }

  const dados = await resposta.json();
  // Senha provisória: o servidor só deixa trocar a senha → vai para a página da conta
  if (resposta.status === 403 && dados.trocarSenha) {
    window.location.href = "conta.html";
    throw new Error("Trocar senha");
  }
  if (!resposta.ok) {
    // O servidor manda { erro: "..." } explicando o problema
    throw new Error(dados.erro || "Erro no servidor");
  }
  return dados;
}

// ============================================================
// 2. Funções que criam HTML (as suas, da tarefa 2.5)
// ============================================================

function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.classList.add(classe); // classe vazia daria erro, então só se tiver
  elemento.textContent = texto; // textContent: seguro, nunca executa código
  return elemento;
}

// "há quanto tempo": recebe uma data e devolve "agora", "12 min" ou "1h 05min"
function formatarEspera(desde) {
  const minutos = Math.floor((Date.now() - new Date(desde).getTime()) / 60000);
  if (minutos < 1) return "agora";
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  return `${horas}h ${String(minutos % 60).padStart(2, "0")}min`;
}

// Data → "14:05"
function formatarHora(data) {
  return new Date(data).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// Um <li> da lista. Mesma estrutura da tarefa 2.5, com dados reais.
function montarItem(atendimento) {
  const item = criarElemento("li", "conversa-item", "");
  if (atendimento.id === atendimentoAberto) item.classList.add("conversa-item--aberta");

  const linha1 = criarElemento("div", "conversa-item__linha", "");
  linha1.appendChild(criarElemento("span", "conversa-item__nome", atendimento.nome));
  linha1.appendChild(
    criarElemento("span", "conversa-item__tempo", formatarEspera(atendimento.desde))
  );

  // "Familiar · com Juliana" / "Médico · na fila" / "Perfil ainda desconhecido · com a IA"
  const perfil = NOMES_PERFIL[atendimento.perfil] ?? "Perfil a definir";
  let quem = "na fila";
  if (atendimento.status === "IA_ATENDENDO") quem = "com a IA";
  if (atendimento.atendente) quem = `com ${atendimento.atendente}`;

  const linha2 = criarElemento("div", "conversa-item__linha", "");
  linha2.classList.add("conversa-item__detalhe");
  linha2.appendChild(criarElemento("span", "conversa-item__perfil", `${perfil} · ${quem}`));

  if (atendimento.urgente) {
    item.classList.add("conversa-item--urgente");
    linha2.appendChild(criarElemento("span", "etiqueta-urgente", "URGENTE"));
  }

  item.appendChild(linha1);
  item.appendChild(linha2);

  // NOVO (tarefa 2.8): clicar no item abre a conversa na direita
  item.addEventListener("click", function () {
    abrirAtendimento(atendimento.id);
  });
  return item;
}

function mostrarLista(lista) {
  listaConversas.innerHTML = "";
  if (lista.length === 0) {
    listaConversas.appendChild(criarElemento("li", "lista__vazia", "Nenhuma conversa aqui."));
  }
  for (const atendimento of lista) {
    listaConversas.appendChild(montarItem(atendimento));
  }
}

// Um balão da conversa. remetente decide a classe (lado e cor).
function montarBalao(mensagem) {
  const balao = criarElemento("div", "balao", "");
  if (mensagem.remetente === "IA") balao.classList.add("balao--ia");
  if (mensagem.remetente === "ATENDENTE") balao.classList.add("balao--atendente");

  balao.appendChild(criarElemento("span", "balao__autor", mensagem.autor));
  balao.appendChild(criarElemento("p", "balao__texto", mensagem.texto));

  // Hora + situação da entrega no WhatsApp (só nas mensagens que nós enviamos)
  const marca = MARCAS_ENTREGA[mensagem.statusEntrega] ?? "";
  const hora = criarElemento("span", "balao__hora", `${formatarHora(mensagem.enviadaEm)} ${marca}`);
  if (mensagem.statusEntrega === "FALHOU") {
    balao.classList.add("balao--falhou");
    hora.textContent += " não entregue";
    // title = texto que aparece ao parar o mouse em cima (o motivo da Meta)
    hora.title = mensagem.erroEntrega ?? "";
  }
  if (mensagem.statusEntrega === "LIDA") hora.classList.add("balao__hora--lida");
  balao.appendChild(hora);
  return balao;
}

// Como no WhatsApp: ✓ enviada, ✓✓ entregue, ✓✓ azul lida, ⚠ falhou
const MARCAS_ENTREGA = { ENVIADA: "✓", ENTREGUE: "✓✓", LIDA: "✓✓", FALHOU: "⚠" };

// Uma linha do drawer: <dt>rótulo</dt><dd>valor</dd> (só se tiver valor)
function mostrarDado(lista, rotulo, valor) {
  if (!valor) return;
  lista.appendChild(criarElemento("dt", "", rotulo));
  lista.appendChild(criarElemento("dd", "", valor));
}

// ============================================================
// 3. Carregar e desenhar
// ============================================================

async function carregarLista() {
  const lista = await api(`/api/atendimentos?status=${statusAtual}`);
  mostrarLista(lista);
}

async function carregarContagem() {
  const contagem = await api("/api/atendimentos/contagem");
  // Cada aba tem data-status; o número vai no <span class="aba__contagem"> dela
  for (const aba of abas) {
    aba.querySelector(".aba__contagem").textContent = contagem[aba.dataset.status];
  }
}

function abrirAtendimento(id) {
  atendimentoAberto = id;
  // Marca o item aberto na lista ("apaga todas, acende a clicada")
  carregarLista();
  carregarConversa({ rolarAteOFim: true });
}

async function carregarConversa({ rolarAteOFim = false } = {}) {
  if (!atendimentoAberto) return;

  // Promise.all: faz os 2 pedidos AO MESMO TEMPO e espera os dois
  const [atendimento, mensagens] = await Promise.all([
    api(`/api/atendimentos/${atendimentoAberto}`),
    api(`/api/atendimentos/${atendimentoAberto}/mensagens`),
  ]);

  // Mostra as partes que estavam escondidas
  document.querySelector("#conversa-vazia").hidden = true;
  document.querySelector("#conversa-cabecalho").hidden = false;
  areaMensagens.hidden = false;
  formEnvio.hidden = false;

  // --- Cabeçalho ---
  document.querySelector("#conversa-nome").textContent = atendimento.nome;
  const perfil = NOMES_PERFIL[atendimento.perfil] ?? "Perfil a definir";
  const paciente = atendimento.paciente?.nome ?? atendimento.dados.nomePaciente;
  document.querySelector("#conversa-info").textContent =
    `${perfil}${paciente ? " de " + paciente : ""} · ${atendimento.contato.telefone}`;

  // --- Botões: cada um aparece só quando faz sentido ---
  const comigo = atendimento.status === "EM_ATENDIMENTO" && atendimento.souEu;
  // Assumir: só da IA ou da fila (em atendimento ou fechado, não)
  document.querySelector("#botao-assumir").hidden = !["IA_ATENDENDO", "AGUARDANDO"].includes(
    atendimento.status
  );
  document.querySelector("#botao-devolver").hidden = !comigo;
  document.querySelector("#botao-encerrar").hidden = !comigo;

  // --- Campo de envio: liberado só para quem assumiu (trava de atendimento) ---
  campoEnvio.disabled = !comigo;
  formEnvio.querySelector("button").disabled = !comigo;
  campoEnvio.placeholder = comigo
    ? "Escreva uma mensagem"
    : atendimento.status === "EM_ATENDIMENTO"
      ? `Em atendimento com ${atendimento.atendente}: você só pode ler`
      : "Clique em Assumir para responder";

  // --- Mensagens ---
  // Só rola até o fim se for a 1ª vez ou se a pessoa já estava lá embaixo
  const estavaNoFim =
    areaMensagens.scrollHeight - areaMensagens.scrollTop - areaMensagens.clientHeight < 40;
  areaMensagens.innerHTML = "";
  for (const mensagem of mensagens) {
    areaMensagens.appendChild(montarBalao(mensagem));
  }
  if (rolarAteOFim || estavaNoFim) areaMensagens.scrollTop = areaMensagens.scrollHeight;

  // --- Drawer ---
  preencherDrawer(atendimento);
}

function preencherDrawer(atendimento) {
  const dados = atendimento.dados; // o que a IA coletou
  const paciente = atendimento.paciente ?? {}; // o que já virou cadastro

  let resumo = atendimento.resumoIA || "A IA ainda está conversando.";
  if (dados.motivo) resumo += `\n\nMotivo: ${dados.motivo}`;
  document.querySelector("#drawer-resumo").textContent = resumo;

  const contato = document.querySelector("#drawer-contato");
  contato.innerHTML = "";
  mostrarDado(contato, "Nome", atendimento.contato.nome);
  mostrarDado(contato, "Telefone", atendimento.contato.telefone);
  mostrarDado(contato, "Perfil", NOMES_PERFIL[atendimento.contato.tipo]);
  mostrarDado(contato, "Parentesco", atendimento.parentesco);

  const dl = document.querySelector("#drawer-paciente");
  dl.innerHTML = "";
  mostrarDado(dl, "Nome", paciente.nome ?? dados.nomePaciente);
  mostrarDado(dl, "Carteirinha", paciente.numeroCarteirinha ?? dados.carteirinha);
  mostrarDado(dl, "CPF", paciente.cpf ?? dados.cpf);
  mostrarDado(
    dl,
    "Data de nascimento",
    paciente.dataNascimento
      ? new Date(paciente.dataNascimento).toLocaleDateString("pt-BR", { timeZone: "UTC" })
      : dados.dataNascimento
  );
  mostrarDado(dl, "Endereço", paciente.endereco ?? dados.endereco);
  if (!dl.children.length) dl.appendChild(criarElemento("dd", "", "Ainda sem dados."));
}

// Atualiza números das abas, a lista e (se tiver) a conversa aberta
async function atualizarTudo() {
  await Promise.all([carregarContagem(), carregarLista(), carregarConversa()]);
}

// ============================================================
// 4. Cliques e envio
// ============================================================

// Abas: "apaga todas, acende a clicada" + busca a lista daquele status
for (const aba of abas) {
  aba.addEventListener("click", function () {
    for (const outraAba of abas) {
      outraAba.classList.remove("aba--ativa");
    }
    aba.classList.add("aba--ativa");
    statusAtual = aba.dataset.status; // data-status="AGUARDANDO" → dataset.status
    carregarLista();
  });
}

// Drawer (tarefa 2.2)
document.querySelector("#drawer_abrir").addEventListener("click", function () {
  drawer.classList.add("drawer--aberto");
});
document.querySelector("#drawer_fechar").addEventListener("click", function () {
  drawer.classList.remove("drawer--aberto");
});

// Assumir / Devolver / Encerrar: todos chamam uma rota PATCH
async function mudarStatus(acao) {
  try {
    await api(`/api/atendimentos/${atendimentoAberto}/${acao}`, { method: "PATCH" });
    // Depois de assumir, mostra a aba "Em atendimento"; depois de devolver, "Aguardando"
    const proximaAba = { assumir: "EM_ATENDIMENTO", devolver: "AGUARDANDO" }[acao];
    if (proximaAba) document.querySelector(`.aba[data-status="${proximaAba}"]`).click();
    if (acao === "fechar") fecharConversa();
    await atualizarTudo();
  } catch (erro) {
    alert(erro.message);
  }
}

document.querySelector("#botao-assumir").addEventListener("click", () => mudarStatus("assumir"));
document.querySelector("#botao-devolver").addEventListener("click", () => mudarStatus("devolver"));
document.querySelector("#botao-encerrar").addEventListener("click", () => {
  // confirm() abre uma caixinha "OK / Cancelar"
  if (confirm("Encerrar este atendimento? Ele sai das abas.")) mudarStatus("fechar");
});

// Volta a direita para o "Escolha uma conversa"
function fecharConversa() {
  atendimentoAberto = null;
  document.querySelector("#conversa-vazia").hidden = false;
  document.querySelector("#conversa-cabecalho").hidden = true;
  areaMensagens.hidden = true;
  formEnvio.hidden = true;
  drawer.classList.remove("drawer--aberto");
}

// Envio (tarefa 2.4): agora manda para o servidor, que salva e envia no WhatsApp
formEnvio.addEventListener("submit", async function (evento) {
  evento.preventDefault();
  const texto = campoEnvio.value.trim();
  if (texto === "") {
    campoEnvio.value = "";
    return;
  }
  try {
    await api(`/api/atendimentos/${atendimentoAberto}/mensagens`, {
      method: "POST",
      corpo: { texto },
    });
    campoEnvio.value = "";
    await carregarConversa({ rolarAteOFim: true });
  } catch (erro) {
    alert(erro.message); // ex.: "Assuma o atendimento para responder."
  }
});

// Sair
document.querySelector("#botao-sair").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  window.location.href = "login.html";
});

// ============================================================
// 5. Tempo real: o servidor avisa quando algo muda
// ============================================================
function ouvirEventos() {
  // EventSource abre a conexão com /api/eventos e fica ouvindo (veja src/eventos.js)
  const fonte = new EventSource("/api/eventos");
  fonte.addEventListener("atualizou", () => {
    atualizarTudo().catch(console.error);
  });
  // Se a conexão cair, o navegador tenta reconectar sozinho.
}

// ============================================================
// 6. Começo: quando a página abre
// ============================================================
async function iniciar() {
  const eu = await api("/api/eu"); // se não tiver login, o api() manda para login.html
  document.querySelector("#usuario-nome").textContent = `${eu.nome} · ${eu.setor}`;
  await Promise.all([carregarContagem(), carregarLista()]);
  ouvirEventos();
  // A cada 30 s, atualiza a lista para o "tempo de espera" não ficar parado
  setInterval(() => carregarLista().catch(console.error), 30000);
}

// Se não tiver login, o api() já mandou para login.html; o .catch só evita um erro vermelho à toa
iniciar().catch((erro) => console.warn(erro.message));
