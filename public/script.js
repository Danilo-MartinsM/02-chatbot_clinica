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
// Qual lista está na tela. Nas sub-abas de "Abertas" é o status (AGUARDANDO...);
// nas abas de cima, "RESOLVIDOS" ou "BUSCA".
let statusAtual = "AGUARDANDO"; // começa na fila
let atendimentoAberto = null; // id da conversa aberta na direita (ou null)
let contatoAberto = null; // id do contato da conversa aberta (para os botões de LGPD)
let estouAtendendo = false; // a conversa aberta está COMIGO? (libera responder, reagir, editar...)
const mensagensNaTela = new Map(); // id → mensagem, das que estão desenhadas agora
let conversaQueEuTransferi = null; // para não avisar "saiu do seu setor" de uma transferência minha
let eu = null; // quem está logada (nome, admin, setores...)
let setorDaConversaAberta = null; // setor da conversa aberta (quem atende em vários setores)

// ---------- Elementos da página (achados uma vez só) ----------
const listaConversas = document.querySelector("#lista-conversas");
const abas = document.querySelectorAll(".aba"); // sub-abas de "Abertas"
const abasTopo = document.querySelectorAll(".aba-topo"); // Abertas / Resolvidos / Busca
const subAbas = document.querySelector("#sub-abas");
// A barrinha verde embaixo da aba escolhida desliza até a nova aba (ui.js → ligarAbaDeslizante)
ligarAbaDeslizante(subAbas, "aba--ativa");
ligarAbaDeslizante(document.querySelector(".abas-topo"), "aba-topo--ativa");
const filtroMinhas = document.querySelector("#filtro-minhas");
const soMinhas = document.querySelector("#so-minhas");
const areaMensagens = document.querySelector("#area_mensagens");
const formEnvio = document.querySelector("#form_enviar");
const campoEnvio = document.querySelector("#campo_enviar");
const drawer = document.querySelector(".drawer");
const formBusca = document.querySelector("#form-busca");
const campoBusca = document.querySelector("#campo-busca");
const botaoEnviar = formEnvio.querySelector('button[type="submit"]');
const botaoRespostas = document.querySelector("#botao-respostas");
const botaoAnexar = document.querySelector("#botao-anexar");
const botaoGravar = document.querySelector("#botao-gravar");
const botaoEmoji = document.querySelector("#botao-emoji"); // 😊 (a caixinha é do emojis.js)
const entradaArquivo = document.querySelector("#arquivo-anexo");
const listaRespostas = document.querySelector("#lista-respostas");

// "MEDICO" é o nome guardado no banco, mas vale para QUALQUER profissional de saúde
// (enfermeiro, fisioterapeuta, cuidador...). A profissão em si fica em dados.profissao.
const NOMES_PERFIL = { FAMILIAR: "Familiar", MEDICO: "Profissional de saúde", PACIENTE: "Paciente" };

// Espera na fila ("Aguardando"): a partir de quantos minutos o tempo na lista muda de cor.
// Até ESPERA_ALERTA: cor normal · de ESPERA_ALERTA a ESPERA_ATRASADA: laranja · depois: vermelho.
// (Para mudar, é só trocar os números. Metas diferentes por setor ficam para uma próxima versão.)
const ESPERA_ALERTA = 10;
const ESPERA_ATRASADA = 20;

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
  // Aceita várias classes separadas por espaço ("avatar avatar--grande"): o classList.add
  // recebe uma por vez, então quebramos o texto. Classe vazia daria erro, então só se tiver.
  if (classe) elemento.classList.add(...classe.split(" ").filter(Boolean));
  elemento.textContent = texto; // textContent: seguro, nunca executa código
  return elemento;
}

// "há quanto tempo": recebe uma data e devolve "agora", "12 min" ou "1h 05min"
function formatarEspera(desde) {
  const minutos = Math.floor((Date.now() - new Date(desde).getTime()) / 60000);
  if (minutos < 1) return "agora";
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas}h ${String(minutos % 60).padStart(2, "0")}min`;
  // Mais de um dia: "5d 9h" (as horas e minutos exatos já não importam)
  return `${Math.floor(horas / 24)}d ${horas % 24}h`;
}

// Data → "28/11 14:05" (usado no Histórico)
function formatarDataHora(data) {
  return new Date(data).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Data → "14:05"
function formatarHora(data) {
  return new Date(data).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// Um <li> da lista. Mesma estrutura da tarefa 2.5, com dados reais.
// Foto redonda do contato. Sem foto (ou a foto não carregou): as iniciais ("MS" de Maria Souza).
function montarAvatar(atendimento, classeExtra = "") {
  const avatar = criarElemento("span", `avatar ${classeExtra}`.trim(), "");
  avatar.setAttribute("aria-hidden", "true"); // decorativo: o nome já está escrito do lado
  // Sem foto: as iniciais do nome (como no WhatsApp)
  const iniciais = () => {
    // Só letras: "Dr. Carlos Lima" → "CL"; telefone (só números) → ícone de pessoa
    const palavras = String(atendimento.nome ?? "").split(/\s+/).filter((p) => /\p{L}/u.test(p) && !/^dr[a]?\.?$/i.test(p));
    avatar.textContent = palavras.length
      ? (palavras[0][0] + (palavras.length > 1 ? palavras.at(-1)[0] : "")).toUpperCase()
      : "👤";
  };
  if (atendimento.foto) {
    const img = document.createElement("img");
    img.src = atendimento.foto;
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => {
      img.remove();
      iniciais();
    });
    avatar.appendChild(img);
  } else {
    iniciais();
  }
  return avatar;
}

// "~Mari 🌸": o nome do PERFIL do WhatsApp, quando é diferente do nome que a pessoa informou
function nomeDoPerfilDiferente(atendimento) {
  const perfil = atendimento.nomePerfil?.trim();
  return perfil && perfil !== atendimento.nome ? `~${perfil}` : "";
}

// Mídia na prévia da lista: o mesmo jeito que a citação ("responder") já mostra (acoes.js)
const ROTULO_MIDIA = { IMAGEM: "📷 Foto", AUDIO: "🎤 Áudio", VIDEO: "🎬 Vídeo", DOCUMENTO: "📄 Documento", FIGURINHA: "Figurinha" };

// Prévia da última mensagem, embaixo do nome (como no WhatsApp):
//   do contato: "Bom dia, preciso remarcar"     minha: "Você: Pode sim!"
//   de outra atendente: "Juliana: ..."           da IA: "Assistente: ..."
//   foto com legenda: "📷 Foto · olha o exame"   apagada: "🚫 Mensagem apagada"
function textoDaPrevia(ultima) {
  if (!ultima) return "";
  let quem = "";
  if (ultima.remetente === "IA") quem = "Assistente: ";
  if (ultima.remetente === "ATENDENTE") {
    quem = ultima.atendenteId === eu?.id ? "Você: " : `${ultima.atendente ?? "Atendente"}: `;
  }
  if (ultima.apagada) return `${quem}🚫 Mensagem apagada`;
  const midia = ROTULO_MIDIA[ultima.tipo] ?? "";
  // Texto com quebras de linha vira uma linha só (a prévia tem uma linha; o CSS corta com "…")
  const texto = (ultima.texto ?? "").replace(/\s+/g, " ").trim();
  return quem + [midia, texto].filter(Boolean).join(" · ");
}

// Monta UM item da lista de conversas (foto, nome, prévia, tempo de espera, etiquetas, bolinha)
function montarItem(atendimento) {
  const item = criarElemento("li", "conversa-item", "");
  if (atendimento.id === atendimentoAberto) item.classList.add("conversa-item--aberta");
  // Tem mensagem que ninguém abriu: nome e prévia em negrito (classe no CSS)
  if (atendimento.naoLidas > 0) item.classList.add("conversa-item--nao-lida");
  item.appendChild(montarAvatar(atendimento));
  const corpo = criarElemento("div", "conversa-item__corpo", "");

  const linha1 = criarElemento("div", "conversa-item__linha", "");
  const nome = criarElemento("span", "conversa-item__nome", atendimento.nome);
  const nomeNoWhatsapp = nomeDoPerfilDiferente(atendimento);
  if (nomeNoWhatsapp) nome.appendChild(criarElemento("span", "nome-perfil", ` ${nomeNoWhatsapp}`));
  linha1.appendChild(nome);
  // Na fila: "há quanto tempo". No histórico: "quando foi encerrado".
  const tempo =
    atendimento.status === "FECHADO" ? formatarDataHora(atendimento.desde) : formatarEspera(atendimento.desde);
  const relogio = criarElemento("span", "conversa-item__tempo", tempo);
  // Só na fila (esperando uma atendente): o tempo fica laranja e depois vermelho.
  // Com a IA ou já com alguém atendendo, a pessoa não está "esperando" a equipe.
  if (atendimento.status === "AGUARDANDO") {
    const minutos = (Date.now() - new Date(atendimento.desde).getTime()) / 60000;
    if (minutos >= ESPERA_ATRASADA) {
      relogio.classList.add("conversa-item__tempo--atrasada");
      relogio.title = `Esperando há mais de ${ESPERA_ATRASADA} min`; // não depende só da cor
    } else if (minutos >= ESPERA_ALERTA) {
      relogio.classList.add("conversa-item__tempo--alerta");
      relogio.title = `Esperando há mais de ${ESPERA_ALERTA} min`;
    }
  }
  linha1.appendChild(relogio);

  // "Familiar · com Juliana" / "Profissional de saúde · na fila" / "Perfil ainda desconhecido · com a IA"
  const perfil = NOMES_PERFIL[atendimento.perfil] ?? "Perfil a definir";
  let quem = "na fila";
  if (atendimento.status === "IA_ATENDENDO") quem = "com a IA";
  if (atendimento.atendente) quem = `com ${atendimento.atendente}`;
  if (atendimento.status === "FECHADO") {
    quem = atendimento.paciente ? `paciente ${atendimento.paciente}` : "encerrado";
  }

  const linha2 = criarElemento("div", "conversa-item__linha", "");
  linha2.classList.add("conversa-item__detalhe");
  // Atende em mais de um setor: o nome do setor da conversa vem primeiro (pílula verde)
  const pilulaSetor = montarPilulaSetor(atendimento.setorId);
  if (pilulaSetor) linha2.appendChild(pilulaSetor);
  linha2.appendChild(criarElemento("span", "conversa-item__perfil", `${perfil} · ${quem}`));
  // Etiquetas da conversa (pílulas coloridas, etiquetas.js)
  if (atendimento.etiquetas?.length) linha2.appendChild(montarPilulas(atendimento.etiquetas));

  if (atendimento.urgente) {
    item.classList.add("conversa-item--urgente");
    linha2.appendChild(criarElemento("span", "etiqueta-urgente", "URGENTE"));
  }
  // Retorno: o contato voltou a escrever logo depois de uma atendente encerrar (veio sem a IA).
  // O aviso diz com quem ele estava falando, para essa atendente pegar a conversa de novo.
  if (atendimento.retorno && atendimento.status !== "FECHADO") {
    const era = atendimento.retorno.atendente;
    const selo = criarElemento("span", "etiqueta-retorno", era ? `RETORNO · era com ${era}` : "RETORNO");
    selo.title = "Voltou a escrever logo depois do encerramento: veio direto para a fila, sem a IA";
    linha2.appendChild(selo);
  }

  // Linha do meio: prévia da última mensagem + bolinha verde com quantas não foram lidas
  const linhaPrevia = criarElemento("div", "conversa-item__linha", "");
  // Na aba Busca, se a conversa foi achada pelo TEXTO de uma mensagem, mostra o trecho
  // dessa mensagem (com o termo destacado) no lugar da última mensagem
  linhaPrevia.appendChild(
    atendimento.encontrada ? montarTrechoAchado(atendimento.encontrada) : criarElemento("span", "conversa-item__previa", textoDaPrevia(atendimento.ultima))
  );
  if (atendimento.naoLidas > 0) {
    const n = atendimento.naoLidas;
    const bolinha = criarElemento("span", "conversa-item__nao-lidas", n > 99 ? "99+" : String(n));
    // Quem usa leitor de tela ouve a frase inteira, e não só "3"
    bolinha.setAttribute("aria-label", n === 1 ? "1 mensagem não lida" : `${n} mensagens não lidas`);
    linhaPrevia.appendChild(bolinha);
  }

  corpo.appendChild(linha1);
  corpo.appendChild(linhaPrevia);
  corpo.appendChild(linha2);
  item.appendChild(corpo);

  // NOVO (tarefa 2.8): clicar no item abre a conversa na direita
  // (Achada pelo texto? Abre e rola até a mensagem encontrada, que pisca.)
  item.addEventListener("click", function () {
    abrirAtendimento(atendimento.id, { irPara: atendimento.encontrada?.mensagemId });
  });
  return item;
}

// O trecho da mensagem achada pela busca: "…consulta da [Maria] é amanhã"
// O termo vai dentro de <mark> (marca-texto). Montamos com textContent, pedaço por pedaço:
// nunca innerHTML com o texto da mensagem (o contato poderia escrever HTML de propósito).
function montarTrechoAchado(encontrada) {
  const trecho = criarElemento("span", "conversa-item__previa", "");
  if (encontrada.nota) trecho.appendChild(criarElemento("span", "trecho__nota", "Nota interna · "));
  trecho.appendChild(document.createTextNode(encontrada.antes));
  trecho.appendChild(criarElemento("mark", "trecho__achado", encontrada.achado));
  trecho.appendChild(document.createTextNode(encontrada.depois));
  return trecho;
}

// Desenha a lista inteira (ou "Nenhuma conversa aqui.")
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
  mensagensNaTela.set(mensagem.id, mensagem); // para o menu de ações (acoes.js) achar a mensagem
  const balao = criarElemento("div", "balao", "");
  balao.dataset.id = mensagem.id; // para "ir até a mensagem citada"
  if (mensagem.remetente === "IA") balao.classList.add("balao--ia");
  if (mensagem.remetente === "ATENDENTE") balao.classList.add("balao--atendente");
  if (mensagem.remetente === "SISTEMA") balao.classList.add("balao--sistema");
  if (mensagem.apagada) balao.classList.add("balao--apagada");

  // Modo "Selecionar": uma caixinha de marcar em cada balão (acoes.js)
  prepararSelecao(balao, mensagem);

  balao.appendChild(criarElemento("span", "balao__autor", mensagem.autor));
  if (mensagem.encaminhada) balao.appendChild(criarElemento("span", "balao__encaminhada", "↪ Encaminhada"));
  // Respondendo "citando" outra mensagem: um quadrinho com ela em cima (clicar leva até ela)
  if (mensagem.respondeA) balao.appendChild(montarCitacao(mensagem.respondeA));

  if (mensagem.apagada) {
    balao.appendChild(criarElemento("p", "balao__texto balao__texto--apagada", "🚫 Mensagem apagada"));
  } else {
    // Foto, áudio, vídeo ou documento (midia.js); o texto embaixo vira a legenda
    const anexo = montarAnexo(mensagem);
    if (anexo) {
      balao.appendChild(anexo);
      balao.classList.add("balao--com-anexo");
    }
    if (mensagem.texto || !anexo) balao.appendChild(criarElemento("p", "balao__texto", mensagem.texto));
  }

  // Hora + "tiques" do WhatsApp (só nas mensagens que nós enviamos)
  const editada = mensagem.editada && !mensagem.apagada ? "editada · " : "";
  const hora = criarElemento("span", "balao__hora", `${editada}${formatarHora(mensagem.enviadaEm)}`);
  const tique = montarTique(mensagem);
  if (tique) hora.appendChild(tique);
  if (mensagem.statusEntrega === "FALHOU") {
    balao.classList.add("balao--falhou");
    hora.appendChild(
      document.createTextNode(mensagem.erroEntrega ? ` não entregue: ${mensagem.erroEntrega}` : " não entregue")
    );
    // title = texto que aparece ao parar o mouse em cima (o motivo da Meta)
    hora.title = mensagem.erroEntrega ?? "";
  }
  balao.appendChild(hora);

  // Reações (👍 ❤️...) num "selinho" embaixo do balão, e a setinha ▾ do menu de ações
  if (mensagem.reacoes?.length) balao.appendChild(montarReacoes(mensagem.reacoes));
  prepararMenu(balao, mensagem);
  return balao;
}

// ---------- "Tiques" do WhatsApp ----------
//   🕓 relógio = ainda saindo   ✓ = saiu   ✓✓ cinza = chegou no celular
//   ✓✓ azul = a pessoa leu      ⚠ vermelho = não foi entregue
// Desenhos em SVG (vetor): ficam nítidos em qualquer tamanho. O texto é fixo, escrito
// por nós (innerHTML seguro). O aria-label diz em palavras para quem usa leitor de tela.
const DESENHO_CHECK = '<path d="M4.5 12.5 9 17l10.5-10.5" />';
const DESENHO_CHECK_DUPLO =
  '<path d="M1.5 12.5 6 17 16.5 6.5" /><path d="M10.5 15.5 12 17 22.5 6.5" />';
const TIQUES = {
  PENDENTE: { svg: '<circle cx="12" cy="12" r="8" /><path d="M12 7.5V12l3 2" />', rotulo: "Enviando" },
  ENVIADA: { svg: DESENHO_CHECK, rotulo: "Enviada" },
  ENTREGUE: { svg: DESENHO_CHECK_DUPLO, rotulo: "Entregue" },
  LIDA: { svg: DESENHO_CHECK_DUPLO, rotulo: "Lida" },
  FALHOU: { svg: '<path d="M12 3 2 20h20L12 3z" /><path d="M12 10v4M12 17h.01" />', rotulo: "Não entregue" },
};

// O tique da mensagem (🕓 ✓ ✓✓ ✓✓ azul ⚠), desenhado em SVG
function montarTique(mensagem) {
  const situacao = mensagem.pendente ? "PENDENTE" : mensagem.statusEntrega;
  const tique = TIQUES[situacao];
  if (!tique) return null; // mensagem do contato, ou do simulador (nada sai para o WhatsApp)
  const caixa = criarElemento("span", `tique tique--${situacao.toLowerCase()}`, "");
  caixa.setAttribute("role", "img");
  caixa.setAttribute("aria-label", tique.rotulo);
  caixa.title = tique.rotulo;
  caixa.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${tique.svg}</svg>`;
  return caixa;
}

// ---------- Copiar para a área de transferência (Ctrl+V depois) ----------
async function copiarTexto(texto, aviso = "Copiado!") {
  try {
    // navigator.clipboard só funciona em localhost ou HTTPS (o que é o nosso caso)
    await navigator.clipboard.writeText(texto);
    mostrarToast(aviso);
  } catch {
    mostrarToast("Não foi possível copiar. Selecione o texto e use Ctrl+C.", "erro");
  }
}

// Texto do "Copiar tudo": cada mostrarDado acrescenta uma linha aqui
let linhasParaCopiar = [];

// Uma linha do drawer: <dt>rótulo</dt><dd>valor + botão Copiar</dd> (só se tiver valor)
function mostrarDado(lista, rotulo, valor) {
  if (!valor) return;
  lista.appendChild(criarElemento("dt", "", rotulo));
  const dd = criarElemento("dd", "dados__linha", "");
  dd.appendChild(criarElemento("span", "dados__valor", valor));
  const botao = criarElemento("button", "copiar", "Copiar");
  botao.type = "button";
  botao.title = `Copiar ${rotulo.toLowerCase()}`;
  botao.addEventListener("click", () => copiarTexto(valor, `${rotulo} copiado.`));
  dd.appendChild(botao);
  lista.appendChild(dd);
  linhasParaCopiar.push(`${rotulo}: ${valor}`);
}

// ============================================================
// 3. Carregar e desenhar
// ============================================================

// Carrega a lista da aba atual.
//   esqueleto: true → mostra os blocos cinza enquanto espera (ao trocar de aba e ao abrir a página;
//   nas atualizações automáticas não, senão a lista "piscaria" a cada 30 s)
// Se der erro (servidor desligado, internet caiu), mostra o aviso com "Tentar de novo".
async function carregarLista({ esqueleto = false } = {}) {
  if (esqueleto) mostrarEsqueleto(listaConversas, "lista");
  try {
    await buscarEDesenharLista();
  } catch (erro) {
    if (erro.message === "Sem login") return; // o api() já está indo para a tela de login
    console.error(erro);
    mostrarErroNaLista();
  } finally {
    terminarEsqueleto(listaConversas);
  }
}

// Mensagem de erro no lugar da lista, com o botão "Tentar de novo"
function mostrarErroNaLista() {
  listaConversas.innerHTML = "";
  const caixa = criarElemento("li", "lista__erro", "");
  caixa.setAttribute("role", "alert"); // o leitor de tela anuncia na hora
  caixa.appendChild(criarElemento("span", "", "Não foi possível carregar as conversas."));
  const botao = criarElemento("button", "botao", "Tentar de novo");
  botao.type = "button";
  botao.addEventListener("click", () => carregarLista({ esqueleto: true }));
  caixa.appendChild(botao);
  listaConversas.appendChild(caixa);
}

// Pede ao servidor a lista da aba atual (Abertas, Resolvidos ou Busca) e desenha
async function buscarEDesenharLista() {
  if (statusAtual === "RESOLVIDOS") {
    // parametroDoFiltroEtiqueta() (etiquetas.js) = "&etiqueta=7" quando há filtro, senão ""
    const { itens, temMais } = await api(`/api/atendimentos/historico?pagina=1${parametroDoFiltroEtiqueta()}${parametroDoFiltroSetor()}`);
    mostrarLista(itens);
    if (temMais) {
      listaConversas.appendChild(
        criarElemento("li", "lista__vazia", "Mostrando as 30 mais recentes. Use a aba Busca para achar outras.")
      );
    }
    return;
  }
  if (statusAtual === "BUSCA") {
    const texto = campoBusca.value.trim();
    if (texto.length < 2) {
      listaConversas.innerHTML = "";
      listaConversas.appendChild(
        criarElemento("li", "lista__vazia", "Digite pelo menos 2 letras: nome, telefone, paciente ou texto de uma mensagem.")
      );
      return;
    }
    // Busca as páginas 1 até a que a atendente já abriu com "Ver mais resultados"
    // (assim, quando a lista se atualiza sozinha, os resultados de baixo não somem).
    // encodeURIComponent: deixa o texto seguro dentro do endereço (espaços, acentos...)
    let itens = [];
    let temMais = false;
    for (let pagina = 1; pagina <= paginasDaBusca; pagina++) {
      const resposta = await api(`/api/atendimentos/busca?texto=${encodeURIComponent(texto)}&pagina=${pagina}`);
      itens = itens.concat(resposta.itens);
      temMais = resposta.temMais;
      if (!temMais) break;
    }
    mostrarLista(itens);
    if (temMais) {
      const linha = criarElemento("li", "lista__mais", "");
      const botao = criarElemento("button", "botao", "Ver mais resultados");
      botao.type = "button";
      botao.addEventListener("click", () => {
        paginasDaBusca += 1;
        carregarLista().catch(console.error);
      });
      linha.appendChild(botao);
      listaConversas.appendChild(linha);
    }
    return;
  }
  // "Só as minhas" vale só em "Atendendo"
  const minhas = statusAtual === "EM_ATENDIMENTO" && soMinhas.checked ? "&minhas=1" : "";
  const lista = await api(`/api/atendimentos?status=${statusAtual}${minhas}${parametroDoFiltroEtiqueta()}${parametroDoFiltroSetor()}`);
  mostrarLista(lista);
}

// ---------- Quem atende em mais de um setor ----------
// O nome de um dos MEUS setores (ou "" se não for)
function nomeDoMeuSetor(setorId) {
  return eu?.setores?.find((s) => s.id === setorId)?.nome ?? "";
}

// Pílula verde com o nome do setor da conversa. Só para quem atende em mais de um setor
// (com um setor só, todo item seria igual: não ajuda). Devolve null quando não precisa.
function montarPilulaSetor(setorId) {
  if (!(eu?.setores?.length > 1)) return null;
  const nome = nomeDoMeuSetor(setorId);
  if (!nome) return null;
  const pilula = criarElemento("span", "pilula-setor", nome);
  pilula.title = `Conversa do setor ${nome}`;
  return pilula;
}

// Filtro "Setor" acima da lista (só aparece para quem atende em mais de um).
// A escolha fica guardada no navegador, como o filtro de etiqueta.
const filtroSetor = document.querySelector("#filtro-setor");
function mostrarFiltroSetor() {
  document.querySelector("#filtro-setor-caixa").hidden = !(eu?.setores?.length > 1) || statusAtual === "BUSCA";
}
function prepararFiltroSetor() {
  mostrarFiltroSetor();
  if (!(eu.setores?.length > 1)) return;
  filtroSetor.replaceChildren(new Option("Todos", ""));
  for (const setor of eu.setores) filtroSetor.appendChild(new Option(setor.nome, setor.id));
  let guardado = "";
  try {
    guardado = localStorage.getItem("filtroSetor") ?? "";
  } catch {
    // sem localStorage: começa em "Todos"
  }
  filtroSetor.value = eu.setores.some((x) => String(x.id) === guardado) ? guardado : "";
}
// "&setor=3" quando há filtro (Abertas e Resolvidos; na Busca, não), senão ""
function parametroDoFiltroSetor() {
  if (statusAtual === "BUSCA" || !filtroSetor.value) return "";
  return `&setor=${encodeURIComponent(filtroSetor.value)}`;
}
filtroSetor.addEventListener("change", () => {
  try {
    localStorage.setItem("filtroSetor", filtroSetor.value);
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
  carregarContagem().catch(console.error);
  carregarLista({ esqueleto: true }).catch(console.error);
});

// Atualiza os números das abas (selos) e o "(3)" do título da aba do navegador
async function carregarContagem() {
  // Com o filtro Setor, os números das abas também são só daquele setor
  const contagem = await api(`/api/atendimentos/contagem${parametroDoFiltroSetor().replace("&", "?")}`);
  // Cada sub-aba tem data-status; o número vai no selo (bolinha) dela, que some no zero
  for (const aba of abas) {
    const selo = aba.querySelector(".aba__contagem");
    const numero = contagem[aba.dataset.status] ?? 0;
    selo.textContent = numero > 99 ? "99+" : String(numero);
    selo.hidden = numero === 0;
  }
  // "(3) Life Saúde Home Care" no título da aba: conversas com mensagem não lida (marca.js)
  mostrarNumeroNoTitulo(contagem.naoLidas ?? 0);
}

// Conversa de onde a atendente veio quando abriu uma ANTERIOR pelo drawer (null = não está
// vendo uma anterior). Guarda o caminho do botão "Voltar à conversa atual".
let conversaDeOrigem = null;

// irPara: id de uma mensagem para mostrar (a achada pela busca); sem ele, vai para o fim
// deOrigem: veio do drawer "Conversas anteriores" (mostra a faixa com o "Voltar")
function abrirAtendimento(id, { irPara = null, deOrigem = null } = {}) {
  conversaDeOrigem = deOrigem; // abriu pela lista (ou voltou): não está mais vendo uma anterior
  document.querySelector("#aviso-anterior").hidden = !deOrigem;
  // Trocou de conversa: o arquivo escolhido e a gravação eram para a ANTERIOR
  if (id !== atendimentoAberto) {
    limparEnvioPendente();
    fecharMenuEtiquetas(); // o menu "Etiquetas" era da conversa anterior
    // Outra conversa: balões cinza no lugar das mensagens enquanto as novas chegam
    // (senão a conversa ANTERIOR ficaria na tela por um instante)
    document.querySelector("#conversa-vazia").hidden = true;
    areaMensagens.hidden = false;
    mostrarEsqueleto(areaMensagens, "mensagens");
  }
  atendimentoAberto = id;
  // Celular/tablet: a conversa passa a ocupar a tela (o CSS só usa esta classe abaixo de 900 px)
  document.body.classList.add("com-conversa");
  // Marca o item aberto na lista ("apaga todas, acende a clicada")
  carregarLista();
  carregarConversa({ rolarAteOFim: !irPara, focar: true, irPara });
}

// Põe o cursor onde a atendente vai usar: no campo de mensagem (se a conversa é dela)
// ou no botão "Assumir" (se ainda não foi assumida). Assim ela já começa a digitar.
// Não faz nada quando:
//   - é celular/tablet (abaixo de 900 px): o teclado abriria e cobriria a conversa;
//   - a atendente está digitando em outro campo (ex.: a busca da lista): não rouba o foco.
// preventScroll: focar não pode fazer a página "pular".
function focarParaResponder() {
  if (window.matchMedia("(max-width: 899px)").matches) return;
  const ativo = document.activeElement;
  const digitandoEmOutroLugar =
    ativo && ativo !== campoEnvio && (ativo.matches("input, textarea, select") || ativo.isContentEditable);
  if (digitandoEmOutroLugar) return;
  const botaoAssumir = document.querySelector("#botao-assumir");
  if (!campoEnvio.disabled) campoEnvio.focus({ preventScroll: true });
  else if (!botaoAssumir.hidden) botaoAssumir.focus({ preventScroll: true });
}

// Carrega a conversa aberta (mensagens + dados) e redesenha. Opções:
//   rolarAteOFim → desce até a última mensagem; focar → põe o cursor no campo;
//   irPara → rola até uma mensagem específica (resultado da busca) e ela pisca
async function carregarConversa({ rolarAteOFim = false, focar = false, irPara = null } = {}) {
  if (!atendimentoAberto) return;
  // Guardamos QUAL conversa estamos carregando: enquanto os pedidos vão e voltam,
  // a atendente pode clicar em outra (ou a conversa pode ser fechada/transferida).
  const id = atendimentoAberto;

  // Promise.all: faz os 2 pedidos AO MESMO TEMPO e espera os dois
  let atendimento, mensagens;
  try {
    [atendimento, mensagens] = await Promise.all([
      api(`/api/atendimentos/${id}`),
      api(`/api/atendimentos/${id}/mensagens`),
    ]);
  } catch (erro) {
    // Outra atendente transferiu (ou o admin apagou) enquanto eu olhava:
    // o servidor responde 404 porque a conversa não é mais do meu setor.
    if (erro.message === "Atendimento não encontrado.") {
      // Fui EU que transferi? Então não avisa: o aviso de sucesso já vem do botão
      if (id === conversaQueEuTransferi) return;
      if (id === atendimentoAberto) fecharConversa();
      mostrarToast("Esta conversa não está mais no seu setor.", "info");
      return;
    }
    throw erro;
  }
  // Enquanto esperávamos, a atendente abriu outra conversa? Então não desenha esta.
  if (id !== atendimentoAberto) return;

  // A atendente está VENDO esta conversa: zera a bolinha verde (para todo o setor).
  // Só com a aba do navegador visível: aberta, mas escondida atrás de outra aba, não conta.
  if (atendimento.naoLidas > 0 && document.visibilityState === "visible") marcarComoLida(id);

  // Mostra as partes que estavam escondidas
  document.querySelector("#conversa-vazia").hidden = true;
  document.querySelector("#conversa-cabecalho").hidden = false;
  areaMensagens.hidden = false;
  // Gravando áudio ou selecionando mensagens: o formulário fica escondido (tem outra barra no lugar)
  formEnvio.hidden = gravando() || modoSelecao;

  // --- Cabeçalho ---
  // Topo da conversa: foto + nome (+ "~nome do perfil", se for diferente)
  const titulo = document.querySelector("#conversa-nome");
  titulo.textContent = atendimento.nome;
  const perfilDiferente = nomeDoPerfilDiferente({ ...atendimento, nomePerfil: atendimento.contato.nomePerfil });
  if (perfilDiferente) titulo.appendChild(criarElemento("span", "nome-perfil", ` ${perfilDiferente}`));
  const avatar = montarAvatar(atendimento, "avatar--grande");
  if (atendimento.foto) {
    // Tem foto: clicar (ou Enter) abre ela grande no visualizador (midia.js)
    avatar.removeAttribute("aria-hidden");
    avatar.setAttribute("role", "button");
    avatar.tabIndex = 0;
    avatar.title = "Ver foto do perfil";
    avatar.setAttribute("aria-label", `Ver foto do perfil de ${atendimento.nome}`);
    avatar.classList.add("avatar--clicavel");
    // Clicar na foto do topo abre a foto grande
    const abrir = () => abrirVisualizador(atendimento.foto, `Foto do perfil · ${atendimento.nome}`);
    avatar.addEventListener("click", abrir);
    avatar.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), abrir()));
  }
  document.querySelector("#conversa-avatar").replaceChildren(avatar);
  const perfil = NOMES_PERFIL[atendimento.perfil] ?? "Perfil a definir";
  const paciente = atendimento.paciente?.nome ?? atendimento.dados.nomePaciente;
  const encerrado = atendimento.status === "FECHADO";
  // Transferida? Mostra por qual número chegou (as respostas continuam saindo dele)
  const transferida = atendimento.numeroEntrada !== atendimento.setor;
  if (setorDaConversaAberta !== atendimento.setorId) {
    setorDaConversaAberta = atendimento.setorId; // respostas rápidas e Transferir usam
    desenharRespostas(); // as respostas são do setor da conversa
  }
  const info = document.querySelector("#conversa-info");
  info.textContent =
    `${perfil}${paciente ? " de " + paciente : ""} · ${atendimento.contato.telefone}` +
    (transferida ? ` · chegou pelo número da ${atendimento.numeroEntrada}` : "") +
    (encerrado ? " · ENCERRADO" : "");
  // Atende em mais de um setor: o setor da conversa aparece antes (pílula verde)
  const pilulaDoTopo = montarPilulaSetor(atendimento.setorId);
  if (pilulaDoTopo) info.prepend(pilulaDoTopo);
  mostrarEtiquetasDaConversa(atendimento); // pílulas + caixinhas do menu e do drawer (etiquetas.js)

  // --- Botões: cada um aparece só quando faz sentido ---
  const comigo = atendimento.status === "EM_ATENDIMENTO" && atendimento.souEu;
  // Assumir: só da IA ou da fila (em atendimento ou fechado, não)
  document.querySelector("#botao-assumir").hidden = !["IA_ATENDENDO", "AGUARDANDO"].includes(
    atendimento.status
  );
  document.querySelector("#botao-devolver").hidden = !comigo;
  document.querySelector("#botao-encerrar").hidden = !comigo;
  // Transferir: na fila (qualquer uma do setor), com quem assumiu, ou admin em atendimento.
  // (São as mesmas regras do servidor; aqui é só para esconder o botão quando não pode.)
  const podeTransferir =
    atendimento.status === "AGUARDANDO" ||
    comigo ||
    (atendimento.status === "EM_ATENDIMENTO" && eu?.admin);
  document.querySelector("#botao-transferir").hidden = !podeTransferir;

  // --- Campo de envio: liberado só para quem assumiu (trava de atendimento) ---
  estouAtendendo = comigo;
  if (!comigo) cancelarResposta(); // não está mais comigo: some a barra "Respondendo a..."
  campoEnvio.disabled = !comigo;
  botaoEnviar.disabled = !comigo;
  botaoRespostas.disabled = !comigo;
  botaoAnexar.disabled = !comigo || gravando();
  botaoGravar.disabled = !comigo || gravando();
  // 😊 segue a mesma trava: conversa de outra atendente (ou não assumida) não recebe emoji
  botaoEmoji.disabled = !comigo;
  if (!comigo) {
    // A caixinha de emojis estava aberta quando a conversa travou/trocou? Fecha.
    document.querySelector("#caixa-emojis").hidden = true;
    botaoEmoji.setAttribute("aria-expanded", "false");
  }
  if (!comigo) tirarAnexoPendente();
  if (!comigo) listaRespostas.hidden = true;
  if (comigo) campoEnvio.placeholder = "Escreva uma mensagem (/ para respostas rápidas; Enter envia)";
  else if (encerrado) campoEnvio.placeholder = "Atendimento encerrado: só leitura";
  else if (atendimento.status === "EM_ATENDIMENTO") {
    campoEnvio.placeholder = `Em atendimento com ${atendimento.atendente}: você só pode ler`;
  } else campoEnvio.placeholder = "Clique em Assumir para responder";

  // --- Mensagens ---
  // Só rola até o fim se for a 1ª vez ou se a pessoa já estava lá embaixo
  const estavaNoFim =
    areaMensagens.scrollHeight - areaMensagens.scrollTop - areaMensagens.clientHeight < 40;
  areaMensagens.innerHTML = "";
  terminarEsqueleto(areaMensagens); // chegaram: sai o esqueleto (se estava)
  mensagensNaTela.clear();
  // Balões com a pílula do dia entre eles ("Hoje", "Ontem", "12/12/2026"), como no WhatsApp (ui.js)
  areaMensagens.append(...comSeparadoresDeDia(mensagens, montarBalao));
  if (rolarAteOFim || estavaNoFim) areaMensagens.scrollTop = areaMensagens.scrollHeight;
  // Acabou de abrir a conversa (clique na lista)? Cursor pronto para digitar
  if (focar) focarParaResponder();
  // Veio da busca pelo texto? Rola até a mensagem achada e faz ela piscar (acoes.js)
  if (irPara) irParaMensagem(irPara, { suave: false });

  // --- Drawer ---
  preencherDrawer(atendimento);
  mostrarAnteriores(id).catch(console.error);
}

// ---------- Conversas anteriores do mesmo contato (drawer "Dados") ----------
const NOMES_TRIAGEM = {
  CONCLUIDA: "triagem concluída",
  PEDIU_HUMANO: "pediu atendente",
  URGENTE: "urgência",
  INTERROMPIDA: "atendente assumiu antes da IA terminar",
  SEM_AVANCO: "a IA não avançou e passou para a fila",
  RETORNO: "retorno logo depois de encerrar",
  INICIADA_PELA_EQUIPE: "iniciada pela equipe",
  ERRO_IA: "erro da IA",
};
const NOMES_STATUS = { IA_ATENDENDO: "com a IA", AGUARDANDO: "na fila", EM_ATENDIMENTO: "em atendimento" };

// Drawer Dados → "Conversas anteriores" do mesmo contato (só leitura)
async function mostrarAnteriores(id) {
  const lista = await api(`/api/atendimentos/${id}/anteriores`);
  if (id !== atendimentoAberto) return; // a atendente já abriu outra enquanto esperávamos
  const ul = document.querySelector("#drawer-anteriores");
  ul.replaceChildren();
  if (lista.length === 0) {
    ul.appendChild(criarElemento("li", "drawer__ajuda", "Nenhuma outra conversa deste contato no setor."));
    return;
  }
  for (const anterior of lista) {
    // Um botão por conversa: "03/12/2026 14:20 · com Juliana" / "encerrada · triagem concluída"
    const li = criarElemento("li", "", "");
    const botao = criarElemento("button", "anteriores__item", "");
    botao.type = "button";
    const quando = formatarDataHora(anterior.criadoEm);
    const quem = anterior.atendente ? `com ${anterior.atendente}` : "só com a IA";
    botao.appendChild(criarElemento("strong", "", `${quando} · ${quem}`));
    const fim = anterior.status === "FECHADO"
      ? `encerrada em ${formatarDataHora(anterior.fechadoEm)}`
      : NOMES_STATUS[anterior.status];
    const triagem = NOMES_TRIAGEM[anterior.triagem];
    botao.appendChild(criarElemento("span", "anteriores__detalhe", triagem ? `${fim} · ${triagem}` : fim));
    if (anterior.etiquetas.length) botao.appendChild(montarPilulas(anterior.etiquetas));
    // Abre a anterior no lugar da atual (o campo fica travado: encerrada = só leitura)
    botao.addEventListener("click", () => {
      drawer.classList.remove("drawer--aberto");
      const origem = conversaDeOrigem ?? atendimentoAberto;
      // Clicou na própria conversa atual (aparece na lista quando se está vendo uma anterior)? É "voltar".
      abrirAtendimento(anterior.id, { deOrigem: anterior.id === origem ? null : origem });
    });
    li.appendChild(botao);
    ul.appendChild(li);
  }
}

document.querySelector("#voltar-atual").addEventListener("click", () => {
  if (conversaDeOrigem) abrirAtendimento(conversaDeOrigem);
});

// Preenche o drawer Dados: resumo da IA, dados coletados (com botões Copiar), paciente, etiquetas
function preencherDrawer(atendimento) {
  const dados = atendimento.dados; // o que a IA coletou
  const paciente = atendimento.paciente ?? {}; // o que já virou cadastro

  let resumo = atendimento.resumoIA || "A IA ainda está conversando. Use Atualizar para resumir o que já foi dito.";
  if (dados.motivo) resumo += `\n\nMotivo: ${dados.motivo}`;
  document.querySelector("#drawer-resumo").textContent = resumo;
  resumoParaCopiar = resumo;

  // O "Copiar tudo" junta: RESUMO, CONTATO e PACIENTE, uma informação por linha
  linhasParaCopiar = ["RESUMO", resumo, "", "CONTATO"];
  const contato = document.querySelector("#drawer-contato");
  contato.innerHTML = "";
  mostrarDado(contato, "Nome", atendimento.contato.nome);
  mostrarDado(contato, "Nome no WhatsApp", atendimento.contato.nomePerfil);
  mostrarDado(contato, "Telefone", atendimento.contato.telefone);
  mostrarDado(contato, "Perfil", NOMES_PERFIL[atendimento.contato.tipo]);
  if (atendimento.contato.tipo === "MEDICO") {
    // Profissional de saúde: mostramos a profissão e o registro (CRM, COREN...) no lugar do parentesco
    mostrarDado(contato, "Profissão", dados.profissao ?? atendimento.parentesco);
    mostrarDado(contato, "Registro", dados.registroProfissional);
    // Profissional que quer trabalhar com a clínica: onde atende
    mostrarDado(contato, "Região", dados.regiao);
  } else {
    mostrarDado(contato, "Parentesco", atendimento.parentesco);
  }

  linhasParaCopiar.push("", "PACIENTE");
  const dl = document.querySelector("#drawer-paciente");
  dl.innerHTML = "";
  mostrarDado(dl, "Nome", paciente.nome ?? dados.nomePaciente);
  mostrarDado(dl, "Plano", paciente.plano ?? dados.plano); // nome do convênio (Unimed, Camed...): a clínica usa para achar o paciente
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
  if (!dl.children.length) {
    dl.appendChild(criarElemento("dd", "", "Ainda sem dados."));
    linhasParaCopiar.push("(ainda sem dados)");
  }

  // Observações fixas da equipe sobre o contato (página Contatos): em destaque, se houver
  const observacoes = atendimento.contato.observacoes;
  document.querySelector("#drawer-observacoes").hidden = !observacoes;
  document.querySelector("#drawer-observacoes-texto").textContent = observacoes ?? "";

  // "Ver ficha completa": a página Contatos, com todos os pacientes e conversas deste contato
  document.querySelector("#drawer-ficha").href = `contatos.html#${atendimento.contato.id}`;

  // LGPD: só administradores veem os botões de exportar/apagar
  contatoAberto = atendimento.contato.id;
  document.querySelector("#drawer-lgpd").hidden = !eu?.admin;
}

// Avisa o servidor que a conversa foi lida. Ele zera o contador e manda "atualizou"
// para todos os painéis do setor: a bolinha some da lista de todo mundo.
function marcarComoLida(id) {
  api(`/api/atendimentos/${id}/lida`, { method: "PATCH" }).catch(console.error);
}

// Voltou para a aba do painel (estava em outra aba ou minimizado)? Recarrega a conversa
// aberta: se chegou mensagem enquanto estava fora, agora ela conta como lida.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && atendimentoAberto) carregarConversa().catch(console.error);
});

// Atualiza números das abas, a lista e (se tiver) a conversa aberta
async function atualizarTudo() {
  await Promise.all([carregarContagem(), carregarLista(), carregarConversa()]);
}

// ============================================================
// 4. Cliques e envio
// ============================================================

// Mostra uma lista: grupo = ABERTAS / RESOLVIDOS / BUSCA; status = a sub-aba de Abertas.
// Ex.: mostrarAba("ABERTAS", "EM_ATENDIMENTO") depois de assumir uma conversa.
function mostrarAba(grupo, status = "AGUARDANDO") {
  // "Apaga todas, acende a clicada" nas abas de cima...
  for (const aba of abasTopo) aba.classList.toggle("aba-topo--ativa", aba.dataset.grupo === grupo);
  // ...e nas sub-abas (que só aparecem em Abertas)
  subAbas.hidden = grupo !== "ABERTAS";
  for (const aba of abas) aba.classList.toggle("aba--ativa", aba.dataset.status === status);

  statusAtual = grupo === "ABERTAS" ? status : grupo;
  filtroMinhas.hidden = statusAtual !== "EM_ATENDIMENTO";
  formBusca.hidden = grupo !== "BUSCA";
  mostrarFiltroEtiqueta(); // o filtro de etiqueta não vale na Busca (etiquetas.js)
  mostrarFiltroSetor(); // nem o de setor
  if (grupo === "BUSCA") campoBusca.focus();
  carregarLista({ esqueleto: true }).catch(console.error); // trocou de aba: blocos cinza enquanto carrega
}

for (const aba of abasTopo) {
  aba.addEventListener("click", () => {
    // Voltar para Abertas: mostra a sub-aba que estava escolhida antes
    const subAtiva = document.querySelector(".aba.aba--ativa")?.dataset.status;
    mostrarAba(aba.dataset.grupo, subAtiva);
  });
}
for (const aba of abas) {
  aba.addEventListener("click", () => mostrarAba("ABERTAS", aba.dataset.status));
}

// "Só as minhas": lembra a escolha no navegador (localStorage), como o botão de som
try {
  soMinhas.checked = localStorage.getItem("soMinhas") === "sim";
} catch {
  // sem localStorage: começa desligado
}
soMinhas.addEventListener("change", () => {
  try {
    localStorage.setItem("soMinhas", soMinhas.checked ? "sim" : "nao");
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
  carregarLista().catch(console.error);
});

// Busca: espera a pessoa parar de digitar (300 ms) antes de buscar.
// Isso se chama "debounce": evita um pedido ao servidor a cada letra.
let esperaBusca;
let paginasDaBusca = 1; // quantas páginas de resultados estão na tela (30 por página)
campoBusca.addEventListener("input", () => {
  clearTimeout(esperaBusca);
  paginasDaBusca = 1; // termo novo: volta para a 1ª página
  esperaBusca = setTimeout(() => carregarLista().catch(console.error), 300);
});
formBusca.addEventListener("submit", (evento) => {
  evento.preventDefault();
  carregarLista().catch(console.error);
});

// Drawer (tarefa 2.2)
document.querySelector("#drawer_abrir").addEventListener("click", function () {
  drawer.classList.add("drawer--aberto");
});
document.querySelector("#drawer_fechar").addEventListener("click", function () {
  drawer.classList.remove("drawer--aberto");
});

// Assumir / Devolver / Encerrar: todos chamam uma rota PATCH
// (mostrarToast, confirmar e pedirTexto vêm do ui.js)
const AVISO_DA_ACAO = {
  assumir: "Atendimento assumido. Agora você pode responder.",
  devolver: "Atendimento devolvido para a fila.",
  fechar: "Atendimento encerrado. Ele fica no Histórico.",
};

// assumir / devolver / fechar: manda ao servidor e ajusta a tela
async function mudarStatus(acao) {
  try {
    await api(`/api/atendimentos/${atendimentoAberto}/${acao}`, { method: "PATCH" });
    // Depois de assumir, mostra a aba "Em atendimento"; depois de devolver, "Aguardando"
    const proximaAba = { assumir: "EM_ATENDIMENTO", devolver: "AGUARDANDO" }[acao];
    if (proximaAba) mostrarAba("ABERTAS", proximaAba);
    if (acao === "fechar") fecharConversa();
    await atualizarTudo();
    mostrarToast(AVISO_DA_ACAO[acao]);
    // Assumiu? O campo acabou de ser liberado: cursor nele para já responder
    if (acao === "assumir") focarParaResponder();
  } catch (erro) {
    mostrarToast(erro.message, "erro"); // ex.: outra atendente assumiu antes
    await atualizarTudo().catch(() => {});
  }
}

document.querySelector("#botao-assumir").addEventListener("click", () => mudarStatus("assumir"));

document.querySelector("#botao-devolver").addEventListener("click", async () => {
  const ok = await confirmar({
    titulo: "Devolver para a fila?",
    mensagem: "A conversa volta para \"Aguardando\" e outra atendente poderá assumir.",
    textoBotao: "Devolver",
  });
  if (ok) mudarStatus("devolver");
});

// Transferir: pede a lista de setores, mostra um menu e manda para o servidor
document.querySelector("#botao-transferir").addEventListener("click", async () => {
  try {
    // Os dois pedidos ao mesmo tempo: setores e atendentes ativas (menos eu)
    const [setores, atendentes] = await Promise.all([api("/api/atendimentos/setores"), api("/api/atendimentos/atendentes")]);
    const nomeDoSetor = new Map(setores.map((s) => [s.id, s.nome]));
    // "Meu setor" aqui é o setor DA CONVERSA (quem atende em vários setores tem mais de um)
    const meuSetor = setorDaConversaAberta;
    const atende = (p, setorId) => (p.setores ?? [p.setorId]).includes(setorId);

    // Um menu só, com dois tipos de destino. O "valor" diz qual é:
    //   "s:3"   → a FILA do setor 3 (qualquer atendente de lá assume)
    //   "a:7:3" → direto para a atendente 7 (do setor 3), já em atendimento com ela
    // Ordem: primeiro as FILAS dos outros setores (o caso mais comum, e o que já vem escolhido:
    // assim ninguém manda para uma pessoa sem querer), depois as colegas do MEU setor e, por
    // último, as pessoas dos outros setores.
    const opcoes = [];
    const outrosSetores = setores.filter((s) => s.id !== meuSetor);
    for (const setor of outrosSetores) opcoes.push({ valor: `s:${setor.id}`, texto: `${setor.nome} · fila do setor` });
    for (const p of atendentes.filter((p) => atende(p, meuSetor))) {
      opcoes.push({ valor: `a:${p.id}:${meuSetor}`, texto: `${p.nome} (meu setor)` });
    }
    for (const setor of outrosSetores) {
      for (const p of atendentes.filter((p) => atende(p, setor.id))) {
        opcoes.push({ valor: `a:${p.id}:${setor.id}`, texto: `${setor.nome} · ${p.nome}` });
      }
    }
    if (opcoes.length === 0) return mostrarToast("Não há outro setor nem outra atendente para receber.", "info");

    const escolha = await escolherOpcao({
      titulo: "Transferir conversa",
      mensagem:
        "Para a fila de um setor (qualquer atendente de lá assume) ou direto para uma atendente " +
        "(a conversa já fica com ela, que recebe um aviso). Se mudar de setor, o contato recebe um aviso; " +
        "o motivo fica só como nota interna.",
      opcoes,
      placeholder: "Motivo (opcional, só a equipe vê)",
      textoBotao: "Transferir",
    });
    if (!escolha) return; // cancelou

    // Desmonta o valor escolhido ("a:7:3" → atendente 7 do setor 3)
    const [tipo, primeiro, segundo] = escolha.opcao.split(":");
    const corpo =
      tipo === "a"
        ? { setorId: Number(segundo), atendenteId: Number(primeiro), motivo: escolha.texto }
        : { setorId: Number(primeiro), motivo: escolha.texto };
    // Vai para um setor em que EU não atendo? Então este painel não poderá mais abri-la.
    const mudaDeSetor = !(eu.setores ?? []).some((x) => x.id === corpo.setorId);

    // O aviso em tempo real (SSE) pode chegar ANTES da resposta deste pedido;
    // guardamos o id para o carregarConversa não mostrar "não está mais no seu setor"
    if (mudaDeSetor) conversaQueEuTransferi = atendimentoAberto;
    await api(`/api/atendimentos/${atendimentoAberto}/transferir`, { method: "PATCH", corpo });
    const destino = opcoes.find((o) => o.valor === escolha.opcao)?.texto.replace(" (meu setor)", "");
    // Foi para outro setor: este painel não pode mais abri-la. Mesmo setor: continua aberta (só leitura).
    if (mudaDeSetor) fecharConversa();
    await atualizarTudo();
    mostrarToast(`Conversa transferida para ${destino ?? nomeDoSetor.get(corpo.setorId)}.`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
    await atualizarTudo().catch(() => {});
  }
});


// Encerrar: com o mouse (ou o dedo), SEGURA o botão até a barra encher (ui.js → segurarParaConfirmar).
// Pelo teclado (Tab + Enter ou o atalho Alt+E) continua abrindo a janela "Encerrar atendimento?".
segurarParaConfirmar(document.querySelector("#botao-encerrar"), {
  dica: "Segure o botão para encerrar",
  aoConfirmar: () => mudarStatus("fechar"),
  aoUsarTeclado: async () => {
    const ok = await confirmar({
      titulo: "Encerrar atendimento?",
      mensagem: "A conversa sai das abas e vai para o Histórico. Se a pessoa escrever de novo, abre um atendimento novo.",
      textoBotao: "Encerrar",
    });
    if (ok) mudarStatus("fechar");
  },
});

// ---------- Copiar ----------
let resumoParaCopiar = "";
document.querySelector("#botao-copiar-resumo").addEventListener("click", () =>
  copiarTexto(resumoParaCopiar, "Resumo copiado.")
);
// "Atualizar": a IA relê a conversa inteira e reescreve o resumo e os dados (src/conversa.js →
// atualizarResumo). O painel se atualiza sozinho com o aviso "atualizou" do servidor.
document.querySelector("#botao-atualizar-resumo").addEventListener("click", async (evento) => {
  const botao = evento.currentTarget;
  if (!atendimentoAberto || botao.disabled) return;
  try {
    // O botão mostra a rodinha enquanto a IA relê (pode levar alguns segundos) e um ✓ no fim
    await comProgresso(botao, () => api(`/api/atendimentos/${atendimentoAberto}/resumo`, { method: "POST" }), {
      texto: "Atualizando…",
      textoOk: "Atualizado",
    });
    mostrarToast("Resumo e dados atualizados.");
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
});
document.querySelector("#botao-copiar-tudo").addEventListener("click", () =>
  copiarTexto(linhasParaCopiar.join("\n"), "Todos os dados copiados.")
);

// ---------- LGPD: cópia para o titular e apagar os dados (só admin) ----------

// Nomes em português para os campos que a IA coleta (src/ia.js)
const ROTULOS_DADOS = {
  nomeContato: "Seu nome",
  parentesco: "Parentesco",
  nomePaciente: "Nome do paciente",
  plano: "Plano de saúde",
  carteirinha: "Carteirinha",
  cpf: "CPF",
  dataNascimento: "Data de nascimento",
  endereco: "Endereço",
  motivo: "Motivo do contato",
  profissao: "Profissão",
  registroProfissional: "Registro profissional",
  regiao: "Região em que atende",
};

// Nome em português de cada tipo de anexo
const TIPO_ANEXO = { IMAGEM: "Foto", AUDIO: "Áudio", VIDEO: "Vídeo", DOCUMENTO: "Documento", FIGURINHA: "Figurinha" };
const PERFIL_CONTATO = { FAMILIAR: "Familiar ou responsável", MEDICO: "Profissional de saúde", PACIENTE: "Paciente" };

// Transforma os dados do servidor num texto que uma PESSOA consegue ler
function textoParaTitular(d) {
  // Ajudantes do texto da cópia LGPD: data e hora no formato brasileiro, e quem falou
  const data = (valor) => (valor ? new Date(valor).toLocaleString("pt-BR") : "-");
  const nascimento = (valor) => (valor ? new Date(valor).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : null);
  const QUEM = { CONTATO: "Você", IA: "Assistente virtual", ATENDENTE: "Atendente" };
  const linhas = [
    "CÓPIA DOS SEUS DADOS PESSOAIS",
    "(Lei Geral de Proteção de Dados - Lei 13.709/2018, arts. 18 e 19)",
    `Gerada em: ${data(d.geradoEm)}`,
    "",
    "== SEUS DADOS DE CONTATO ==",
    `Nome: ${d.contato.nome ?? "-"}`,
    `Nome no perfil do WhatsApp: ${d.contato.nomePerfil ?? "-"}`,
    `Foto do perfil do WhatsApp: ${d.contato.temFotoPerfil ? "guardada" : "não guardada"}`,
    `Telefone: ${d.contato.telefone}`,
    `Você falou como: ${PERFIL_CONTATO[d.contato.perfil] ?? "-"}`,
    `Primeiro contato: ${data(d.contato.desde)}`,
  ];

  if (d.pacientes.length) {
    linhas.push("", "== PACIENTES LIGADOS A VOCÊ ==");
    for (const p of d.pacientes) {
      linhas.push(`- ${p.nome}${p.parentesco ? ` (${p.parentesco})` : ""}`);
      // Paciente que é OUTRA pessoa: o servidor não manda o cadastro dela (dados de terceiro)
      if (!p.voceMesmo) continue;
      if (p.cpf) linhas.push(`  CPF: ${p.cpf}`);
      if (p.carteirinha) linhas.push(`  Carteirinha: ${p.carteirinha}`);
      if (nascimento(p.dataNascimento)) linhas.push(`  Data de nascimento: ${nascimento(p.dataNascimento)}`);
      if (p.endereco) linhas.push(`  Endereço: ${p.endereco}`);
      if (p.plano) linhas.push(`  Plano: ${p.plano}`);
      if (p.observacoes) linhas.push(`  Observações da equipe: ${p.observacoes}`);
      // Ficha clínica (remédios, alergias, cuidados) que a equipe registrou
      const TIPO_ITEM = { REMEDIO: "Remédio", ALERGIA: "Alergia", CUIDADO: "Cuidado/equipamento" };
      for (const i of p.fichaClinica ?? []) {
        const detalhes = [i.dose, i.comoUsar, i.observacao].filter(Boolean).join(", ");
        const situacao = i.situacao === "SUSPENSO" ? ` (suspenso em ${data(i.suspensoEm)})` : "";
        linhas.push(`  ${TIPO_ITEM[i.tipo]}: ${i.nome}${detalhes ? ` — ${detalhes}` : ""}${situacao}`);
      }
      for (const pro of p.profissionais ?? []) {
        const detalhes = [pro.especialidade, pro.papel].filter(Boolean).join(", ");
        linhas.push(`  Profissional que acompanha: ${pro.nome} (${pro.funcao})${detalhes ? ` — ${detalhes}` : ""}`);
      }
    }
    if (d.pacientes.some((p) => !p.voceMesmo)) {
      linhas.push(
        "(Os dados cadastrais de outras pessoas não entram nesta cópia. " +
          "O que você informou sobre elas aparece nos atendimentos abaixo.)"
      );
    }
  }

  linhas.push("", `== ATENDIMENTOS (${d.atendimentos.length}) ==`);
  d.atendimentos.forEach((a, i) => {
    linhas.push("", `Atendimento ${i + 1}: de ${data(a.inicio)} até ${a.fim ? data(a.fim) : "em aberto"}`);
    if (a.resumo) linhas.push(`Resumo: ${a.resumo}`);
    // O que a IA anotou durante a conversa também é dado pessoal: entra na cópia
    const anotados = Object.entries(a.dadosColetados ?? {}).filter(([, valor]) => valor);
    if (anotados.length) {
      linhas.push("Dados informados na conversa:");
      for (const [campo, valor] of anotados) linhas.push(`  ${ROTULOS_DADOS[campo] ?? campo}: ${valor}`);
    }
    linhas.push("Conversa:");
    for (const m of a.mensagens) {
      // Ex.: "[Documento: exame.pdf] segue o exame"
      const anexo = m.anexo ? `[${TIPO_ANEXO[m.anexo.tipo] ?? "Arquivo"}${m.anexo.nome ? `: ${m.anexo.nome}` : ""}] ` : "";
      const marcas = [];
      if (m.editadaEm) marcas.push(`editada em ${data(m.editadaEm)}`);
      if (m.apagadaEm) marcas.push(`apagada em ${data(m.apagadaEm)}, o texto continua guardado`);
      const fim = marcas.length ? ` (${marcas.join("; ")})` : "";
      linhas.push(`  [${data(m.quando)}] ${QUEM[m.de] ?? m.de}: ${anexo}${m.texto}${fim}`);
    }
  });

  // Art. 19: além dos dados, dizer para que servem, de onde vieram e com quem são compartilhados
  if (d.sobreOsDados) {
    const s = d.sobreOsDados;
    linhas.push(
      "",
      "== SOBRE ESTES DADOS ==",
      `Para que usamos: ${s.finalidade}`,
      `De onde vieram: ${s.origem}`,
      "Com quem são compartilhados:",
      ...s.compartilhamento.map((c) => `  - ${c}`),
      `Por quanto tempo guardamos: ${s.guarda}`,
      `Seus direitos: ${s.direitos}`
    );
  }
  return linhas.join("\r\n"); // \r\n: quebra de linha que o Bloco de Notas do Windows entende
}
document.querySelector("#botao-exportar").addEventListener("click", async (evento) => {
  try {
    const dados = await comProgresso(evento.currentTarget, () => api(`/api/admin/contatos/${contatoAberto}/exportar`), {
      texto: "Gerando…",
      textoOk: "Gerada",
    });
    // Cria um arquivo .txt no próprio navegador e "clica" num link para baixar
    const arquivo = new Blob([textoParaTitular(dados)], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(arquivo);
    link.download = `copia-dos-dados-contato-${contatoAberto}.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
    mostrarToast("Cópia gerada (arquivo .txt). Confira antes de entregar à pessoa.");
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
});

document.querySelector("#botao-apagar-contato").addEventListener("click", async () => {
  // Confirmação forte: precisa digitar APAGAR (não dá para desfazer)
  const digitado = await pedirTexto({
    titulo: "Apagar todos os dados deste contato?",
    mensagem:
      "Isto apaga PARA SEMPRE as conversas e os dados deste contato, e dos pacientes ligados só a ele. " +
      "Não dá para desfazer.\n\nPara confirmar, digite APAGAR:",
    placeholder: "APAGAR",
    exigir: "APAGAR", // o modal só deixa confirmar com a palavra certa
    textoBotao: "Apagar para sempre",
    perigo: true,
  });
  if (digitado !== "APAGAR") return;
  try {
    const r = await api(`/api/admin/contatos/${contatoAberto}`, {
      method: "DELETE",
      corpo: { confirmacao: "APAGAR" },
    });
    fecharConversa();
    await atualizarTudo();
    mostrarToast(
      `Dados apagados: ${r.atendimentos} atendimento(s), ${r.mensagens} mensagem(ns), ${r.pacientes} paciente(s).`
    );
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
});

// Volta a direita para o "Escolha uma conversa"
function fecharConversa() {
  atendimentoAberto = null;
  conversaDeOrigem = null;
  document.querySelector("#aviso-anterior").hidden = true;
  limparEnvioPendente();
  fecharMenuEtiquetas();
  document.querySelector("#conversa-vazia").hidden = false;
  document.querySelector("#conversa-cabecalho").hidden = true;
  areaMensagens.hidden = true;
  formEnvio.hidden = true;
  drawer.classList.remove("drawer--aberto");
  document.body.classList.remove("com-conversa"); // celular: volta a mostrar a lista
}

// "← Voltar" (só aparece no celular/tablet): fecha a conversa e mostra a lista de novo
document.querySelector("#botao-voltar").addEventListener("click", () => {
  fecharConversa();
  carregarLista().catch(console.error); // tira o destaque da conversa que estava aberta
});

// Envio (tarefa 2.4): agora manda para o servidor, que salva e envia no WhatsApp
formEnvio.addEventListener("submit", async function (evento) {
  evento.preventDefault();
  const texto = campoEnvio.value.trim();
  // Tem arquivo escolhido? Manda o arquivo, e o texto vai como legenda
  if (arquivoPendente) {
    const arquivo = arquivoPendente;
    tirarAnexoPendente();
    campoEnvio.value = "";
    await enviarArquivo(arquivo, arquivo.name, texto);
    return;
  }
  if (texto === "") {
    campoEnvio.value = "";
    return;
  }
  // Como no WhatsApp: o balão aparece NA HORA, com o relógio 🕓, enquanto o servidor envia.
  // Quando a resposta chega, a conversa é redesenhada e o relógio vira ✓.
  const provisorio = montarBalao({
    id: -Date.now(), // id negativo = "ainda não existe no banco" (sem menu de ações)
    remetente: "ATENDENTE",
    autor: eu?.nome,
    texto,
    enviadaEm: new Date(),
    pendente: true,
    respondeA: respondendoA ? { id: respondendoA.id, autor: respondendoA.autor, texto: respondendoA.texto, tipo: respondendoA.tipo } : null,
  });
  separadorSeDiaNovo(areaMensagens, new Date()); // primeira mensagem do dia? põe "Hoje" antes
  areaMensagens.appendChild(provisorio);
  areaMensagens.scrollTop = areaMensagens.scrollHeight;
  campoEnvio.value = "";
  try {
    await api(`/api/atendimentos/${atendimentoAberto}/mensagens`, {
      method: "POST",
      corpo: { texto, respondeA: respondendoA?.id }, // respondendoA: barra "Respondendo a..." (acoes.js)
    });
    campoEnvio.value = "";
    cancelarResposta();
    await carregarConversa({ rolarAteOFim: true });
    // Sem toast de sucesso aqui: o balão novo na conversa já mostra que foi enviado
  } catch (erro) {
    // Não saiu: tira o balão provisório e devolve o texto ao campo (a atendente não perde o que escreveu)
    provisorio.remove();
    campoEnvio.value = texto;
    mostrarToast(erro.message, "erro"); // ex.: "Assuma o atendimento para responder."
  }
});

// Enter envia; Shift+Enter pula linha (a caixa de texto aceita várias linhas)
campoEnvio.addEventListener("keydown", (evento) => {
  // Lista da "/" aberta: as setas, o Enter, o Tab e o Esc são dela (veja "Barra /")
  if (teclaNaBarraDeRespostas(evento)) return;
  if (evento.key === "Enter" && !evento.shiftKey) {
    evento.preventDefault(); // não pula linha
    formEnvio.requestSubmit(); // dispara o "submit" do formulário
  }
});

// ============================================================
// ANEXOS: escolher arquivo (📎), colar foto (Ctrl+V), arrastar e soltar, gravar áudio (🎤)
// ============================================================
const TAMANHO_MAXIMO = 16 * 1024 * 1024; // o mesmo limite do servidor
let arquivoPendente = null; // arquivo escolhido, esperando o "Enviar"
let urlPrevia = null; // endereço temporário da prévia da foto (blob:...)

// Manda o arquivo "cru" ao servidor; os detalhes vão nos cabeçalhos
// (encodeURIComponent: cabeçalho não aceita acento)
async function enviarArquivo(blob, nome, legenda = "") {
  if (blob.size > TAMANHO_MAXIMO) return mostrarToast("Arquivo maior que 16 MB.", "erro");
  mostrarToast("Enviando arquivo...", "info", 2000);
  try {
    const resposta = await fetch(`/api/atendimentos/${atendimentoAberto}/anexos`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "application/octet-stream",
        "X-Nome-Arquivo": encodeURIComponent(nome || "arquivo"),
        "X-Legenda": encodeURIComponent(legenda),
        ...(respondendoA && { "X-Responde-A": String(respondendoA.id) }),
      },
      body: blob,
    });
    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(dados.erro || "Não foi possível enviar o arquivo.");
    cancelarResposta();
    await carregarConversa({ rolarAteOFim: true });
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// Guarda o arquivo escolhido e mostra a prévia em cima do campo
function escolherArquivo(arquivo) {
  if (!arquivo || botaoAnexar.disabled) return;
  if (arquivo.size > TAMANHO_MAXIMO) return mostrarToast("Arquivo maior que 16 MB.", "erro");
  tirarAnexoPendente();
  arquivoPendente = arquivo;
  const previa = document.querySelector("#anexo-previa");
  if (arquivo.type.startsWith("image/")) {
    urlPrevia = URL.createObjectURL(arquivo); // endereço temporário só deste navegador
    previa.src = urlPrevia;
    previa.hidden = false;
  }
  document.querySelector("#anexo-nome").textContent = `${arquivo.name} (${formatarTamanho(arquivo.size)})`;
  document.querySelector("#anexo-pendente").hidden = false;
  campoEnvio.placeholder = "Legenda (opcional) — Enter envia";
  campoEnvio.focus();
}

// Cancela o arquivo escolhido (antes de enviar) e apaga a prévia
function tirarAnexoPendente() {
  arquivoPendente = null;
  if (urlPrevia) URL.revokeObjectURL(urlPrevia); // libera a memória da prévia
  urlPrevia = null;
  const previa = document.querySelector("#anexo-previa");
  previa.hidden = true;
  previa.removeAttribute("src");
  document.querySelector("#anexo-pendente").hidden = true;
  entradaArquivo.value = ""; // permite escolher o mesmo arquivo de novo
}

botaoAnexar.addEventListener("click", () => entradaArquivo.click());
entradaArquivo.addEventListener("change", () => escolherArquivo(entradaArquivo.files[0]));
document.querySelector("#anexo-cancelar").addEventListener("click", () => {
  tirarAnexoPendente();
  campoEnvio.placeholder = "Escreva uma mensagem (/ para respostas rápidas; Enter envia)";
});

// Colar uma foto copiada (print da tela, foto de outro programa): Ctrl+V no campo
campoEnvio.addEventListener("paste", (evento) => {
  const arquivo = evento.clipboardData?.files?.[0];
  if (arquivo) {
    evento.preventDefault();
    escolherArquivo(arquivo);
  }
});

// Arrastar um arquivo do computador e soltar na conversa
areaMensagens.addEventListener("dragover", (evento) => {
  if (!botaoAnexar.disabled && evento.dataTransfer?.types.includes("Files")) evento.preventDefault();
});
areaMensagens.addEventListener("drop", (evento) => {
  evento.preventDefault();
  escolherArquivo(evento.dataTransfer?.files?.[0]);
});

// Descarta arquivo escolhido e gravação em andamento (ao fechar ou trocar de conversa)
function limparEnvioPendente() {
  tirarAnexoPendente();
  if (gravando()) pararGravacao(false);
  cancelarResposta();
  sairDaSelecao();
}

// ---------- Gravar áudio ----------
// MediaRecorder = o "gravador" do navegador. O Chrome grava em WebM (o servidor
// troca para Ogg, que o WhatsApp aceita); o Firefox já grava em Ogg.
let gravador = null;
let pedacos = [];
let relogioGravacao = null;
// true enquanto o microfone está gravando
const gravando = () => gravador?.state === "recording";

// O formato de áudio que este navegador sabe gravar (de preferência Ogg/Opus, o do WhatsApp).
// Se sair WebM, o servidor converte para Ogg (src/audio-ogg.js).
function formatoDeAudio() {
  for (const tipo of ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"]) {
    if (window.MediaRecorder?.isTypeSupported(tipo)) return tipo;
  }
  return "";
}

botaoGravar.addEventListener("click", async () => {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return mostrarToast("Este navegador não grava áudio.", "erro");
  }
  let microfone;
  try {
    // O navegador pergunta à atendente se pode usar o microfone (só na 1ª vez)
    // channelCount 1 = mono: a mensagem de voz do WhatsApp é mono e toca melhor em todo celular
    microfone = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  } catch {
    return mostrarToast("Sem permissão para usar o microfone.", "erro");
  }
  pedacos = [];
  gravador = new MediaRecorder(microfone, { mimeType: formatoDeAudio() });
  gravador.addEventListener("dataavailable", (e) => e.data.size && pedacos.push(e.data));
  gravador.start();

  // Mostra a barra "Gravando 0:12" e esconde o formulário enquanto grava
  const inicio = Date.now();
  const tempo = document.querySelector("#gravacao-tempo");
  tempo.textContent = "0:00";
  relogioGravacao = setInterval(() => {
    const s = Math.floor((Date.now() - inicio) / 1000);
    tempo.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 500);
  document.querySelector("#gravacao").hidden = false;
  formEnvio.hidden = true;
});

// Para o gravador e devolve o áudio (ou null se cancelou)
function pararGravacao(enviar) {
  return new Promise((resolver) => {
    if (!gravador) return resolver(null);
    const g = gravador;
    g.addEventListener("stop", () => {
      g.stream.getTracks().forEach((faixa) => faixa.stop()); // desliga o microfone (some o ícone do navegador)
      resolver(enviar ? new Blob(pedacos, { type: g.mimeType }) : null);
    });
    g.stop();
    gravador = null;
    clearInterval(relogioGravacao);
    document.querySelector("#gravacao").hidden = true;
    formEnvio.hidden = false;
  });
}

document.querySelector("#gravacao-cancelar").addEventListener("click", () => pararGravacao(false));
document.querySelector("#gravacao-enviar").addEventListener("click", async () => {
  const audio = await pararGravacao(true);
  if (!audio?.size) return mostrarToast("Gravação vazia.", "erro");
  const extensao = audio.type.includes("ogg") ? "ogg" : "webm";
  await enviarArquivo(audio, `audio.${extensao}`);
});

// ---------- Respostas rápidas ----------
// Busca as respostas de TODOS os meus setores (cada uma com setorId) e guarda.
async function carregarRespostas() {
  todasAsRespostas = await api("/api/respostas-rapidas");
  desenharRespostas();
}

// As respostas do setor da conversa aberta (quem atende em vários setores vê só as do setor certo)
function respostasDaConversa() {
  if (setorDaConversaAberta == null) return todasAsRespostas;
  return todasAsRespostas.filter((r) => r.setorId === setorDaConversaAberta);
}

// Desenha a listinha do botão "Respostas" com as respostas do setor da conversa
function desenharRespostas() {
  const respostas = respostasDaConversa();
  respostasDoSetor = respostas; // a "barra /" usa a mesma lista (logo abaixo)
  listaRespostas.innerHTML = "";
  if (respostas.length === 0) {
    listaRespostas.appendChild(
      criarElemento("li", "respostas__vazia", "Nenhuma resposta cadastrada (o admin cadastra no menu lateral, em Respostas rápidas).")
    );
  }
  for (const resposta of respostas) {
    const item = criarElemento("li", "respostas__item", resposta.titulo);
    item.title = resposta.texto; // mostra o texto inteiro ao parar o mouse
    item.addEventListener("click", () => {
      // Coloca o texto no campo (sem enviar: a atendente pode ajustar antes)
      campoEnvio.value = campoEnvio.value ? `${campoEnvio.value} ${resposta.texto}` : resposta.texto;
      listaRespostas.hidden = true;
      campoEnvio.focus();
    });
    listaRespostas.appendChild(item);
  }
}

botaoRespostas.addEventListener("click", () => {
  if (listaRespostas.hidden) desenharRespostas(); // abre com as do setor da conversa
  listaRespostas.hidden = !listaRespostas.hidden; // abre/fecha
});

// ---------- Barra "/": respostas rápidas pelo teclado ----------
// Escreveu "/" no começo do campo? Abre uma listinha acima dele com as respostas do setor.
// O que vem depois da barra filtra (pelo título e pelo texto): "/ende" acha "Endereço".
// ↑ ↓ escolhem, Enter ou Tab colocam o texto no campo, Esc fecha. Clicar também coloca.
const barraRespostas = document.querySelector("#barra-respostas");
let todasAsRespostas = []; // de todos os meus setores (carregarRespostas)
let respostasDoSetor = []; // só as do setor da conversa aberta (desenharRespostas)
let encontradas = []; // as que combinam com o que foi digitado
let escolhida = 0; // posição da que está destacada

// "Endereço" → "endereco": sem acento e minúsculo, para "endereco" achar "Endereço".
// normalize("NFD") separa a letra do acento ("ç" vira "c" + "¸"); o replace tira os acentos.
function semAcento(texto) {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

// A barra de respostas rápidas (digitando "/") está aberta?
function barraAberta() {
  return !barraRespostas.hidden;
}

// Fecha a barra de respostas rápidas
function fecharBarra() {
  barraRespostas.hidden = true;
  campoEnvio.setAttribute("aria-expanded", "false");
  campoEnvio.removeAttribute("aria-activedescendant");
}

// Desenha a lista com o que combina com o texto depois da "/"
function atualizarBarra() {
  const valor = campoEnvio.value;
  // Só quando a mensagem COMEÇA com "/" e ainda é uma linha só
  if (!valor.startsWith("/") || valor.includes("\n") || campoEnvio.disabled) return fecharBarra();

  const busca = semAcento(valor.slice(1).trim());
  encontradas = respostasDoSetor.filter((r) => semAcento(`${r.titulo} ${r.texto}`).includes(busca));
  escolhida = Math.min(escolhida, Math.max(encontradas.length - 1, 0));

  barraRespostas.innerHTML = "";
  if (encontradas.length === 0) {
    const vazio = criarElemento("li", "barra-respostas__vazia", "Nenhuma resposta rápida com esse nome");
    barraRespostas.appendChild(vazio);
  }
  encontradas.forEach((resposta, posicao) => {
    const item = criarElemento("li", "barra-respostas__item", "");
    item.id = `resposta-opcao-${posicao}`;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(posicao === escolhida));
    item.appendChild(criarElemento("span", "barra-respostas__titulo", resposta.titulo));
    item.appendChild(criarElemento("span", "barra-respostas__texto", resposta.texto));
    // mousedown (e não click): acontece ANTES do campo perder o foco
    item.addEventListener("mousedown", (evento) => {
      evento.preventDefault();
      usarResposta(resposta);
    });
    barraRespostas.appendChild(item);
  });

  barraRespostas.hidden = false;
  campoEnvio.setAttribute("aria-expanded", "true");
  // aria-activedescendant: diz ao leitor de tela qual opção está destacada (o foco fica no campo)
  if (encontradas.length) campoEnvio.setAttribute("aria-activedescendant", `resposta-opcao-${escolhida}`);
  else campoEnvio.removeAttribute("aria-activedescendant");
  barraRespostas.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

// Troca o "/ende..." pelo texto da resposta (sem enviar: a atendente pode ajustar antes)
function usarResposta(resposta) {
  campoEnvio.value = resposta.texto;
  fecharBarra();
  campoEnvio.focus();
}

// Teclas com a lista aberta. Devolve true quando a tecla foi "usada" pela lista
// (aí o Enter NÃO envia a mensagem).
function teclaNaBarraDeRespostas(evento) {
  if (!barraAberta()) return false;
  if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
    evento.preventDefault();
    if (encontradas.length) {
      const passo = evento.key === "ArrowDown" ? 1 : -1;
      // % = "resto da divisão": depois da última volta para a primeira (e vice-versa)
      escolhida = (escolhida + passo + encontradas.length) % encontradas.length;
      atualizarBarra();
    }
    return true;
  }
  if (evento.key === "Enter" || evento.key === "Tab") {
    evento.preventDefault();
    if (encontradas[escolhida]) usarResposta(encontradas[escolhida]);
    return true;
  }
  if (evento.key === "Escape") {
    evento.preventDefault();
    fecharBarra();
    return true;
  }
  return false;
}

campoEnvio.addEventListener("input", () => {
  escolhida = 0; // digitou algo novo: volta a destacar a primeira
  atualizarBarra();
});
campoEnvio.addEventListener("blur", fecharBarra);

// ---------- Aviso sonoro de conversa nova na fila ----------
// A escolha (ligado/desligado) fica guardada no navegador (localStorage).
const botaoSom = document.querySelector("#botao-som");
let somLigado = lerPreferenciaSom();
let contexto; // o "aparelho de som" do navegador (Web Audio)

// O som está ligado? (lembrado no navegador; o padrão é ligado)
function lerPreferenciaSom() {
  try {
    return localStorage.getItem("somLigado") !== "nao";
  } catch {
    return true; // navegador bloqueou o localStorage: fica ligado
  }
}

// Atualiza o texto do botão Som
function mostrarBotaoSom() {
  rotuloDoBotao(botaoSom).textContent = somLigado ? "Som: ligado" : "Som: desligado";
  botaoSom.classList.toggle("menu__item--desligado", !somLigado); // ícone mais apagado
}

// Os botões Som e Avisos ficam no menu lateral (menu.js): o texto vai no <span> ao lado do ícone
function rotuloDoBotao(botao) {
  return botao.querySelector(".menu__rotulo") ?? botao;
}

botaoSom.addEventListener("click", () => {
  somLigado = !somLigado;
  try {
    localStorage.setItem("somLigado", somLigado ? "sim" : "nao");
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
  mostrarBotaoSom();
  if (somLigado) tocarAviso(false); // toca a campainha para a pessoa saber como é
});

// ---------- Sons (gerados pelo navegador, sem arquivo de áudio: Web Audio API) ----------
// Como funciona: um OSCILADOR vibra numa frequência (a nota) e passa por um
// controle de VOLUME (gain) até a saída de som. Mexendo no volume ao longo do
// tempo (o "envelope"), o mesmo tom vira um sino, um bipe ou uma sirene.

// Toca UMA nota.
//   frequencia: a nota em Hz (ex.: 659 = Mi)    inicio: quando começa (em segundos)
//   duracao: quanto tempo leva para sumir        volume: 0 a 1 (1 = máximo)
//   timbre: "sine" (suave), "triangle" (mais cheio), "square" (forte, de alarme)
//   sino: true = começa forte e vai sumindo devagar, como um sino
function tocarNota(frequencia, inicio, duracao, volume, timbre, sino) {
  const oscilador = contexto.createOscillator();
  const ganho = contexto.createGain();
  oscilador.type = timbre;
  oscilador.frequency.value = frequencia;

  // Envelope: sobe rápido (0,02 s) para não dar "estalo" e depois...
  ganho.gain.setValueAtTime(0.0001, inicio);
  ganho.gain.linearRampToValueAtTime(volume, inicio + 0.02);
  if (sino) {
    // ...cai aos poucos até sumir (exponencial = como um sino de verdade)
    ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + duracao);
  } else {
    // ...fica no mesmo volume e corta no fim (som "reto", de alarme)
    ganho.gain.setValueAtTime(volume, inicio + duracao - 0.02);
    ganho.gain.linearRampToValueAtTime(0.0001, inicio + duracao);
  }

  oscilador.connect(ganho).connect(contexto.destination);
  oscilador.start(inicio);
  oscilador.stop(inicio + duracao + 0.05);
}

// Campainha "ding-dong": duas notas descendo (Mi → Dó), tocada 2 vezes.
// Cada nota tem um 2º oscilador uma oitava acima (o dobro da frequência), mais baixo:
// é isso que dá o brilho de sino, em vez de um "piii" puro.
function tocarCampainha(agora) {
  for (const repeticao of [0, 1.5]) {
    for (const [frequencia, atraso] of [[659, 0], [523, 0.5]]) {
      const inicio = agora + repeticao + atraso;
      // Volumes somados (0,7 + 0,2) ficam abaixo de 1: acima disso o som distorce
      tocarNota(frequencia, inicio, 1.3, 0.7, "triangle", true);
      tocarNota(frequencia * 2, inicio, 0.7, 0.2, "sine", true);
    }
  }
}

// Urgência: alarme de duas notas alternando rápido (Lá agudo ↔ Mi), ~2 segundos.
// Bem diferente da campainha, para a atendente saber SEM olhar a tela.
function tocarAlarme(agora) {
  for (let i = 0; i < 10; i++) {
    const frequencia = i % 2 === 0 ? 880 : 659;
    tocarNota(frequencia, agora + i * 0.2, 0.18, 0.3, "square", false);
  }
}

// Mensagem nova do contato: um "plim" curto e baixinho (duas notas subindo, Sol → Dó),
// menos de meio segundo. Bem mais discreto que a campainha da fila, porque toca muito mais vezes.
function tocarPlim(agora) {
  tocarNota(784, agora, 0.25, 0.25, "sine", true);
  tocarNota(1047, agora + 0.12, 0.35, 0.25, "sine", true);
}

// Prepara o "aparelho de som" e devolve o momento de começar (ou null com o som desligado)
function prepararSom() {
  if (!somLigado) return null;
  contexto ??= new AudioContext(); // ??= cria só na primeira vez
  // O navegador pode "adormecer" o som de uma aba parada: acorda antes de tocar
  if (contexto.state === "suspended") contexto.resume();
  return contexto.currentTime + 0.05;
}

// Chamado quando alguém entra na fila (e ao ligar o som, para a pessoa ouvir como é)
function tocarAviso(urgente) {
  const agora = prepararSom();
  if (agora === null) return;
  if (urgente) tocarAlarme(agora);
  else tocarCampainha(agora);
}

// Chamado a cada mensagem nova do contato (evento "mensagem_do_contato")
function tocarMensagemNova() {
  const agora = prepararSom();
  if (agora !== null) tocarPlim(agora);
}

// ---------- Avisos do Windows (notificações do navegador) ----------
// A "Notification API" mostra um aviso no canto da tela (o mesmo do WhatsApp Web),
// mesmo com o painel minimizado ou atrás de outra janela.
// Regras do navegador: ele só mostra avisos se a pessoa PERMITIR, e só deixa pedir a
// permissão depois de um clique dela. Por isso o pedido fica no botão, nunca ao abrir a página.
// A escolha ligado/desligado é separada do Som e fica guardada no navegador (localStorage).
const botaoAvisos = document.querySelector("#botao-avisos");
const temAvisos = "Notification" in window; // navegador muito antigo não tem
let avisosLigados = lerPreferencia("avisosLigados", false);

// Lê "sim"/"nao" guardado no navegador (com um valor padrão se não houver nada)
function lerPreferencia(chave, padrao) {
  try {
    const valor = localStorage.getItem(chave);
    return valor === null ? padrao : valor === "sim";
  } catch {
    return padrao; // navegador bloqueou o localStorage
  }
}

// Guarda uma escolha liga/desliga no navegador ("sim" / "nao")
function guardarPreferencia(chave, ligado) {
  try {
    localStorage.setItem(chave, ligado ? "sim" : "nao");
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
}

// Os avisos só funcionam de verdade com as duas coisas: ligados aqui E permitidos no navegador
function avisosAtivos() {
  return temAvisos && avisosLigados && Notification.permission === "granted";
}

// Atualiza o botão Avisos (some se o navegador não tem avisos; "bloqueados" se a pessoa negou)
function mostrarBotaoAvisos() {
  botaoAvisos.hidden = !temAvisos;
  if (!temAvisos) return;
  if (Notification.permission === "denied") rotuloDoBotao(botaoAvisos).textContent = "Avisos: bloqueados";
  else rotuloDoBotao(botaoAvisos).textContent = avisosAtivos() ? "Avisos: ligados" : "Avisos: desligados";
  botaoAvisos.classList.toggle("menu__item--desligado", !avisosAtivos());
}

botaoAvisos.addEventListener("click", async () => {
  // Bloqueado antes: o site não pode pedir de novo, só a pessoa libera nas configurações
  if (Notification.permission === "denied") {
    mostrarToast(
      "O navegador bloqueou os avisos deste site. Clique no cadeado ao lado do endereço, " +
        "em Notificações escolha Permitir e recarregue a página.",
      "info"
    );
    return;
  }
  if (avisosAtivos()) {
    avisosLigados = false; // estava ligado: desliga
  } else {
    // Ainda não perguntou? Abre a pergunta do navegador ("Permitir / Bloquear")
    if (Notification.permission === "default") await Notification.requestPermission();
    avisosLigados = Notification.permission === "granted";
    if (avisosLigados) {
      mostrarToast("Avisos ligados: eles aparecem mesmo com o painel minimizado.");
      // Aviso de TESTE na hora: se ele não aparecer no canto da tela, o bloqueio está no
      // Windows ("Não incomodar" ou Chrome desligado em Configurações > Notificações), não no painel.
      new Notification("Avisos ligados", {
        body: "É assim que as mensagens novas vão aparecer quando o painel estiver minimizado.",
        tag: "teste-avisos",
      });
    } else {
      // A pessoa fechou a pergunta do Chrome sem escolher (ou o Chrome escondeu a pergunta
      // num sininho riscado na barra de endereço): explica onde liberar
      mostrarToast(
        "Os avisos não foram permitidos. Clique no ícone à esquerda do endereço, em Notificações " +
          "escolha Permitir e clique em Avisos de novo.",
        "info"
      );
    }
  }
  guardarPreferencia("avisosLigados", avisosLigados);
  mostrarBotaoAvisos();
});

// Mostra um aviso do Windows. tag = um "nome" por conversa: um aviso novo da mesma
// conversa SUBSTITUI o anterior em vez de empilhar vários.
function mostrarAvisoDoWindows({ atendimentoId, titulo, corpo, urgente }) {
  if (!avisosAtivos()) return;
  // Com a atendente olhando para o painel, o som e a bolinha já bastam
  if (document.hasFocus() && document.visibilityState === "visible") return;
  const aviso = new Notification(titulo, {
    body: corpo,
    tag: `conversa-${atendimentoId}`,
    renotify: true, // mesmo substituindo o anterior, avisa de novo (som do Windows)
    // Urgência: o aviso fica na tela até a atendente clicar ou fechar
    requireInteraction: Boolean(urgente),
  });
  // Clicar no aviso traz o painel para a frente e abre a conversa
  aviso.addEventListener("click", () => {
    window.focus();
    abrirAtendimento(atendimentoId);
    aviso.close();
  });
}

// Título da aba: o número de conversas com não lidas, "(3) Life Saúde Home Care", vem do
// carregarContagem() (que roda a cada evento de tempo real) e é desenhado pelo marca.js.
// (Antes era um "(●)" que só aparecia com a janela sem foco; o número diz mais e some sozinho.)

// Sair: o botão fica no menu lateral e quem cuida dele é o menu.js (vale em todas as páginas)

// ============================================================
// 5. Tempo real: o servidor avisa quando algo muda
// ============================================================
function ouvirEventos() {
  // EventSource abre a conexão com /api/eventos e fica ouvindo (veja src/eventos.js)
  const fonte = new EventSource("/api/eventos");
  fonte.addEventListener("atualizou", () => {
    atualizarTudo().catch(console.error);
  });
  // O admin criou, mudou ou apagou uma etiqueta do setor: recarrega a lista delas e tudo
  fonte.addEventListener("etiquetas", () => {
    carregarEtiquetas()
      .then(atualizarTudo)
      .catch(console.error);
  });
  // Uma colega passou uma conversa DIRETO para mim: campainha + aviso na tela (e do Windows).
  // O evento vai para o setor todo; só o painel da atendente escolhida reage.
  fonte.addEventListener("transferida_para_voce", (evento) => {
    const dados = JSON.parse(evento.data);
    if (dados.atendenteId !== eu?.id) return;
    tocarAviso(dados.urgente);
    mostrarToast(`${dados.de} passou uma conversa para você. Ela está em "Atendendo".`, "info", 8000);
    mostrarAvisoDoWindows({
      atendimentoId: dados.atendimentoId,
      titulo: dados.urgente ? "Urgente · conversa para você" : "Conversa para você",
      corpo: `${dados.de} passou uma conversa para você.`,
      urgente: dados.urgente,
    });
  });
  // Alguém entrou na sala de espera: campainha (alarme, se for urgente)
  fonte.addEventListener("nova_na_fila", (evento) => {
    const { urgente, atendimentoId } = JSON.parse(evento.data);
    tocarAviso(urgente);
    // Urgência na fila: aviso do Windows que fica na tela até alguém ver
    if (urgente) {
      mostrarAvisoDoWindows({
        atendimentoId,
        titulo: "Urgente",
        corpo: "Uma conversa URGENTE entrou na fila.",
        urgente: true,
      });
    }
  });
  // O contato mandou mensagem (em qualquer conversa do setor): "plim".
  // Só vem para mensagens do CONTATO: as da IA e das atendentes não tocam nada.
  // Se a atendente já está OLHANDO essa conversa (aberta e com a janela em foco), não toca:
  // ela já está vendo a mensagem chegar (o WhatsApp faz igual).
  fonte.addEventListener("mensagem_do_contato", (evento) => {
    const dados = JSON.parse(evento.data);
    // Aviso do Windows: o nome e a prévia (mesmo formato da lista: "📷 Foto · legenda").
    // A função só mostra se os avisos estão ligados e a janela está sem foco/minimizada.
    mostrarAvisoDoWindows({
      atendimentoId: dados.atendimentoId,
      titulo: dados.urgente ? `Urgente · ${dados.nome}` : dados.nome,
      corpo: textoDaPrevia({ remetente: "CONTATO", tipo: dados.tipo, texto: dados.texto }) || "Nova mensagem",
      urgente: dados.urgente,
    });
    if (dados.atendimentoId === atendimentoAberto && document.hasFocus()) return;
    tocarMensagemNova();
  });
  // Se a conexão cair, o navegador tenta reconectar sozinho.
}

// ============================================================
// 5b. Divisória: ajustar a largura da lista × conversa
// ============================================================
const lateral = document.querySelector(".lateral");
const divisoria = document.querySelector("#divisoria");
const LARGURA_PADRAO = 440; // 15/12: o Danilo pediu a lista mais larga ao abrir
// Chave nova ("larguraLista2"): quem tinha uma largura guardada da versão antiga começa com a nova padrão
const CHAVE_LARGURA = "larguraLista2";
const LISTA_MINIMA = 260; // a lista não fica mais estreita que isto...
const CONVERSA_MINIMA = 520; // ...nem a conversa (cabem o nome, os botões e o campo de texto)

// Aplica uma largura, sempre respeitando os dois limites
function mudarLargura(largura) {
  // Espaço da página = janela menos a faixa do menu lateral (menu.js), que empurra o painel
  const larguraMenu = parseFloat(getComputedStyle(document.body).paddingLeft) || 0;
  const maxima = Math.max(LISTA_MINIMA, window.innerWidth - larguraMenu - CONVERSA_MINIMA - divisoria.offsetWidth);
  const final = Math.round(Math.min(Math.max(largura, LISTA_MINIMA), maxima));
  lateral.style.width = `${final}px`; // style pelo JS é permitido pela nossa CSP
  divisoria.setAttribute("aria-valuenow", String(final));
  return final;
}

// Lembra a largura da lista para a próxima vez
function guardarLargura(largura) {
  try {
    localStorage.setItem(CHAVE_LARGURA, String(largura));
  } catch {
    // sem localStorage: vale só até fechar a aba
  }
}

// Começa com a largura que a atendente escolheu da última vez
try {
  mudarLargura(Number(localStorage.getItem(CHAVE_LARGURA)) || LARGURA_PADRAO);
} catch {
  mudarLargura(LARGURA_PADRAO);
}

// Arrastar: "pointer" serve para mouse, dedo e caneta. setPointerCapture faz a divisória
// continuar recebendo o movimento mesmo se o mouse passar por cima da conversa.
divisoria.addEventListener("pointerdown", (evento) => {
  divisoria.setPointerCapture(evento.pointerId);
  document.body.classList.add("arrastando-divisoria"); // não seleciona texto enquanto arrasta
  const inicioX = evento.clientX;
  const inicioLargura = lateral.offsetWidth;
  // Enquanto arrasta: muda a largura. Ao soltar: para de ouvir o mouse e guarda a largura.
  const mover = (e) => mudarLargura(inicioLargura + (e.clientX - inicioX));
  const soltar = () => {
    divisoria.removeEventListener("pointermove", mover);
    document.body.classList.remove("arrastando-divisoria");
    guardarLargura(lateral.offsetWidth);
  };
  divisoria.addEventListener("pointermove", mover);
  divisoria.addEventListener("pointerup", soltar, { once: true });
  divisoria.addEventListener("pointercancel", soltar, { once: true });
});

// Teclado: setas ← → (Shift = passo maior). Duplo clique ou Home: tamanho padrão.
divisoria.addEventListener("keydown", (evento) => {
  const passo = evento.shiftKey ? 60 : 20;
  const mudancas = { ArrowLeft: -passo, ArrowRight: passo };
  if (evento.key in mudancas) {
    evento.preventDefault();
    guardarLargura(mudarLargura(lateral.offsetWidth + mudancas[evento.key]));
  } else if (evento.key === "Home") {
    evento.preventDefault();
    guardarLargura(mudarLargura(LARGURA_PADRAO));
  }
});
divisoria.addEventListener("dblclick", () => guardarLargura(mudarLargura(LARGURA_PADRAO)));

// A janela diminuiu? Reconfere os limites (a conversa não pode ficar espremida)
window.addEventListener("resize", () => mudarLargura(lateral.offsetWidth));

// ============================================================
// 6. Começo: quando a página abre
// ============================================================
async function iniciar() {
  eu = await api("/api/eu"); // se não tiver login, o api() manda para login.html
  // Recado deixado por outra página antes de vir para cá (ex.: "Senha criada", do conta.js)
  const recado = sessionStorage.getItem("toastAoAbrir");
  if (recado) {
    sessionStorage.removeItem("toastAoAbrir"); // mostra uma vez só
    mostrarToast(recado);
  }
  // Só mostra 📎 e 🎤 se o WhatsApp ligado consegue enviar arquivos
  botaoAnexar.hidden = botaoGravar.hidden = !eu.recursos?.anexos;
  const rotuloProvedor = { web: "WhatsApp: teste por QR Code", meta: "WhatsApp: API da Meta", twilio: "WhatsApp: Twilio" };
  document.querySelector("#whatsapp-provedor").textContent = rotuloProvedor[eu.whatsappProvedor] || "WhatsApp: reinicie o servidor para identificar o provedor";
  document.querySelector("#usuario-nome").textContent = `${eu.nome} · ${eu.setor}`;
  // Cada setor vê o próprio nome no topo; quem atende em vários vê todos ("Central + Enfermagem")
  document.querySelector("#titulo-setor").textContent = eu.setores?.length > 1
    ? eu.setores.map((s) => s.nome).join(" + ")
    : eu.setor;
  prepararFiltroSetor();
  mostrarBotaoSom();
  mostrarBotaoAvisos();
  await carregarEtiquetas(); // antes da lista: o filtro de etiqueta escolhido já vale na 1ª carga
  await Promise.all([carregarContagem(), carregarLista({ esqueleto: true }), carregarRespostas()]);
  ouvirEventos();
  abrirConversaDoEndereco();
  // A cada 30 s, atualiza a lista para o "tempo de espera" não ficar parado
  setInterval(() => carregarLista().catch(console.error), 30000);
}

// Veio da página Contatos pelo botão "Abrir" (index.html#conversa-12)? Abre essa conversa.
// Depois tira o "#" do endereço: assim apertar F5 não reabre a mesma conversa à toa.
function abrirConversaDoEndereco() {
  const achado = /^#conversa-(\d+)$/.exec(location.hash);
  if (!achado) return;
  history.replaceState(null, "", location.pathname);
  abrirAtendimento(Number(achado[1]));
}

// Se não tiver login, o api() já mandou para login.html; o .catch só evita um erro vermelho à toa
iniciar().catch((erro) => console.warn(erro.message));
