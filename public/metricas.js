// ============================================================
// metricas.js — desenha a página de Métricas.
// O servidor já manda os números prontos (GET /api/metricas); aqui só montamos
// os quadros e os gráficos com HTML (div = barra), sem biblioteca de gráficos.
// ============================================================

// Mesmo api() das outras páginas
async function api(caminho) {
  const resposta = await fetch(caminho);
  if (resposta.status === 401) {
    window.location.href = "login.html";
    throw new Error("Sem login");
  }
  // Servidor ligado ANTES desta página existir: ele responde uma página de erro (HTML),
  // não JSON. Em vez de "Unexpected token '<'", explicamos o que fazer.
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

// Cria um elemento HTML com classe e texto (textContent: seguro, não interpreta HTML)
function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

// "8,5 min" / "1 h 20 min" / "—" (sem dados)
function formatarMinutos(minutos) {
  if (minutos == null) return "—";
  if (minutos < 60) return `${minutos.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} min`;
  const horas = Math.floor(minutos / 60);
  return `${horas} h ${Math.round(minutos % 60)} min`;
}

// "2026-11-28" → "28/11" (a data já vem no dia certo do Brasil: não passar por new Date)
const diaMes = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// ---------- Quadros com um número grande ("stat tiles") ----------
// itens: [{ rotulo, valor, detalhe }]
function mostrarNumeros(caixa, itens) {
  caixa.innerHTML = "";
  terminarEsqueleto(caixa);
  for (const { rotulo, valor, detalhe } of itens) {
    const quadro = criarElemento("div", "numero");
    quadro.appendChild(criarElemento("span", "numero__valor", valor));
    quadro.appendChild(criarElemento("span", "numero__rotulo", rotulo));
    if (detalhe) quadro.appendChild(criarElemento("span", "numero__detalhe", detalhe));
    caixa.appendChild(quadro);
  }
}

// ---------- Dica ao passar o mouse (tooltip) ----------
const dica = document.querySelector("#dica");
// Liga a "dica" (balãozinho com o número exato) numa barra do gráfico: aparece com o mouse e com Tab
function ligarDica(elemento, texto) {
  // aria-label: leitores de tela leem o mesmo texto da dica
  elemento.setAttribute("aria-label", texto);
  elemento.tabIndex = 0; // dá para chegar com Tab e ver a dica pelo teclado
  // Mostra a dica centralizada em cima da barra
  const mostrar = () => {
    dica.textContent = texto;
    dica.hidden = false;
    const caixa = elemento.getBoundingClientRect();
    // Em cima da barra, centralizada (window.scrollY: a página pode estar rolada)
    dica.style.left = `${caixa.left + caixa.width / 2 + window.scrollX}px`;
    dica.style.top = `${caixa.top + window.scrollY - 8}px`;
  };
  // Esconde a dica quando o mouse sai ou o foco vai para outro lugar
  const esconder = () => (dica.hidden = true);
  elemento.addEventListener("mouseenter", mostrar);
  elemento.addEventListener("focus", mostrar);
  elemento.addEventListener("mouseleave", esconder);
  elemento.addEventListener("blur", esconder);
}

// ---------- Gráfico de barras: conversas por dia ----------
function desenharDias(porDia, total) {
  const grafico = document.querySelector("#grafico-dias");
  grafico.innerHTML = "";
  grafico.setAttribute("aria-label", `Conversas por dia: ${total} no período`);
  const maior = Math.max(...porDia.map((d) => d.total), 1); // 1 evita dividir por zero
  // Com muitos dias, só alguns rótulos de data (senão eles se atropelam)
  const passoRotulo = porDia.length > 10 ? 5 : 1;

  porDia.forEach((d, i) => {
    const coluna = criarElemento("div", "grafico-barras__coluna");
    const area = criarElemento("div", "grafico-barras__area");
    const barra = criarElemento("div", "grafico-barras__barra");
    // Altura proporcional ao maior dia. element.style (pelo JS) é permitido pela CSP.
    barra.style.height = `${(d.total / maior) * 100}%`;
    if (d.total === 0) barra.classList.add("grafico-barras__barra--zero");
    area.appendChild(barra);
    // Número em cima da barra só quando cabem (poucos dias) e não é zero
    if (porDia.length <= 7 && d.total > 0) {
      area.insertBefore(criarElemento("span", "grafico-barras__valor", String(d.total)), barra);
    }
    coluna.appendChild(area);
    const ultimo = i === porDia.length - 1;
    coluna.appendChild(
      criarElemento("span", "grafico-barras__dia", i % passoRotulo === 0 || ultimo ? diaMes(d.dia) : "")
    );
    ligarDica(coluna, `${diaMes(d.dia)}: ${d.total} conversa${d.total === 1 ? "" : "s"}`);
    grafico.appendChild(coluna);
  });

  // A mesma informação em tabela (para quem não enxerga bem as barras ou quer copiar)
  const corpo = document.querySelector("#tabela-dias");
  corpo.innerHTML = "";
  for (const d of porDia) {
    const linha = document.createElement("tr");
    linha.appendChild(criarElemento("td", "", diaMes(d.dia)));
    linha.appendChild(criarElemento("td", "", String(d.total)));
    corpo.appendChild(linha);
  }
}

// ---------- Barras horizontais: como terminou a triagem ----------
// Ordem FIXA (não muda conforme o tamanho), para a pessoa se acostumar com o lugar de cada uma
const NOMES_TRIAGEM = [
  ["CONCLUIDA", "Triagem concluída pela IA"],
  ["PEDIU_HUMANO", "Pediu atendente"],
  ["URGENTE", "Urgência"],
  ["INTERROMPIDA", "Atendente assumiu antes"],
  ["SEM_AVANCO", "IA não avançou (passou para a fila)"],
  ["RETORNO", "Retorno logo após encerrar (sem IA)"],
  ["INICIADA_PELA_EQUIPE", "Iniciada pela equipe (Nova conversa)"],
  ["ERRO_IA", "Erro da IA"],
  ["COM_A_IA", "Ainda com a IA"],
];

// Desenha barras deitadas. itens: [[nome, quantas], ...] (na ordem em que aparecem).
// vazio = o texto quando não há nada para contar.
function desenharBarras(grafico, itens, vazio) {
  grafico.innerHTML = "";
  const total = itens.reduce((soma, [, n]) => soma + n, 0);
  if (total === 0) {
    grafico.appendChild(criarElemento("p", "cartao__ajuda", vazio));
    return;
  }
  const maior = Math.max(...itens.map(([, n]) => n), 1);
  for (const [nome, quantas] of itens) {
    const porcento = Math.round((quantas / total) * 100);
    const linha = criarElemento("div", "barras-horizontais__linha");
    linha.appendChild(criarElemento("span", "barras-horizontais__nome", nome));
    const trilho = criarElemento("div", "barras-horizontais__trilho");
    const barra = criarElemento("div", "barras-horizontais__barra");
    barra.style.width = `${(quantas / maior) * 100}%`;
    if (quantas === 0) barra.classList.add("barras-horizontais__barra--zero");
    trilho.appendChild(barra);
    linha.appendChild(trilho);
    linha.appendChild(criarElemento("span", "barras-horizontais__valor", `${quantas} (${porcento}%)`));
    ligarDica(linha, `${nome}: ${quantas} de ${total} (${porcento}%)`);
    grafico.appendChild(linha);
  }
}

// Gráfico "Como terminou a triagem" (com a IA, transferida, urgente...)
function desenharTriagem(triagem) {
  desenharBarras(
    document.querySelector("#grafico-triagem"),
    NOMES_TRIAGEM.map(([chave, nome]) => [nome, triagem[chave] ?? 0]),
    "Nenhuma conversa no período."
  );
}

// ---------- Avaliações (notas de 1 a 5) ----------
// "4,3" (vírgula, como se escreve no Brasil)
const nota = (valor) => (valor == null ? "—" : valor.toLocaleString("pt-BR", { minimumFractionDigits: 1 }));

// Cartão "Avaliações": média, quantas, barras de 1 a 5 e a tabela por atendente
function desenharAvaliacoes(av) {
  document.querySelector("#avaliacao-desligada").hidden = av.ligada;
  mostrarNumeros(document.querySelector("#numeros-avaliacao"), [
    { rotulo: "Nota média", valor: nota(av.media), detalhe: "de 1 (ruim) a 5 (ótimo)" },
    { rotulo: "Avaliações", valor: String(av.quantas) },
  ]);
  // Do 5 para o 1: as boas notas em cima
  desenharBarras(
    document.querySelector("#grafico-notas"),
    [5, 4, 3, 2, 1].map((n) => [`Nota ${n}`, av.distribuicao[n] ?? 0]),
    "Nenhuma avaliação no período."
  );
  const corpo = document.querySelector("#tabela-notas-atendentes");
  corpo.innerHTML = "";
  for (const p of av.porAtendente) {
    const linha = document.createElement("tr");
    linha.appendChild(criarElemento("td", "", p.nome));
    linha.appendChild(criarElemento("td", "", nota(p.media)));
    linha.appendChild(criarElemento("td", "", String(p.quantas)));
    corpo.appendChild(linha);
  }
  document.querySelector("#notas-atendentes").hidden = av.porAtendente.length === 0;
}

// ---------- Carregar e desenhar tudo ----------
const filtroDias = document.querySelector("#filtro-dias");
const filtroSetor = document.querySelector("#filtro-setor");

// Busca as métricas do período e setor escolhidos e redesenha a página inteira
async function carregar() {
  // Os gráficos vão ser redesenhados: a barra embaixo do mouse some sem avisar
  // ("mouseleave" não acontece), então escondemos a dica aqui
  dica.hidden = true;
  // Blocos cinza nos quadros de números enquanto o servidor calcula (ui.js → mostrarEsqueleto)
  mostrarEsqueleto(document.querySelector("#numeros-agora"), "numeros", 4);
  mostrarEsqueleto(document.querySelector("#numeros-periodo"), "numeros", 5);
  mostrarEsqueleto(document.querySelector("#numeros-avaliacao"), "numeros", 2);
  const consulta = new URLSearchParams({ dias: filtroDias.value });
  if (!filtroSetor.closest("label").hidden) consulta.set("setorId", filtroSetor.value);
  let m;
  try {
    m = await api(`/api/metricas?${consulta}`);
  } catch (erro) {
    if (typeof mostrarToast === "function") mostrarToast(erro.message, "erro");
    // Tira os blocos cinza e diz o que aconteceu (senão ficariam "carregando" para sempre)
    for (const id of ["#numeros-agora", "#numeros-periodo", "#numeros-avaliacao"]) {
      const caixa = document.querySelector(id);
      caixa.replaceChildren(criarElemento("p", "lista__erro", "Não foi possível carregar os números."));
      terminarEsqueleto(caixa);
    }
    return;
  }

  const nomePeriodo = filtroDias.selectedOptions[0].textContent.toLowerCase();
  document.querySelector("#metricas-setor").textContent = `${m.setor.nome} · ${nomePeriodo}`;

  mostrarNumeros(document.querySelector("#numeros-agora"), [
    { rotulo: "Com a IA", valor: String(m.agora.IA_ATENDENDO) },
    { rotulo: "Na fila", valor: String(m.agora.AGUARDANDO) },
    { rotulo: "Em atendimento", valor: String(m.agora.EM_ATENDIMENTO) },
    {
      rotulo: "Esperando há mais tempo",
      valor: formatarMinutos(m.agora.esperandoHaMaisTempoMin),
      detalhe: m.agora.AGUARDANDO ? "na fila agora" : "ninguém na fila",
    },
  ]);

  // "1 conversa" / "3 conversas"
  const conversas = (n) => `${n} conversa${n === 1 ? "" : "s"}`;
  mostrarNumeros(document.querySelector("#numeros-periodo"), [
    { rotulo: "Conversas", valor: String(m.volume.total), detalhe: `${m.volume.urgentes} urgente${m.volume.urgentes === 1 ? "" : "s"}` },
    { rotulo: "Encerradas", valor: String(m.volume.encerradas) },
    { rotulo: "Espera média", valor: formatarMinutos(m.espera.mediaMin), detalhe: conversas(m.espera.quantas) },
    { rotulo: "Maior espera", valor: formatarMinutos(m.espera.maiorMin) },
    { rotulo: "Duração média", valor: formatarMinutos(m.duracao.mediaMin), detalhe: conversas(m.duracao.quantas) },
  ]);

  desenharDias(m.volume.porDia, m.volume.total);
  desenharTriagem(m.triagem);
  desenharAvaliacoes(m.avaliacao);
}

// ---------- Baixar planilhas (Excel e CSV) ----------
// Pedimos o arquivo com fetch (e não abrindo o link direto) para poder mostrar o ERRO
// num aviso, em vez de trocar a página por uma tela com o texto do erro.
async function baixarPlanilha(botao, arquivo) {
  const consulta = new URLSearchParams({ dias: filtroDias.value });
  if (!filtroSetor.closest("label").hidden) consulta.set("setorId", filtroSetor.value);
  try {
    // O botão mostra a rodinha enquanto o servidor monta a planilha (ui.js → comProgresso)
    const resposta = await comProgresso(botao, async () => {
      const r = await fetch(`/api/metricas/${arquivo}?${consulta}`);
      if (r.status === 401) {
        window.location.href = "login.html";
        throw new Error("Sem login");
      }
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Não foi possível baixar.");
      return r;
    }, { texto: "Preparando…", textoOk: "Baixada" });
    // O nome do arquivo vem do servidor (ex.: metricas-central-7dias-2026-12-12.csv)
    const nome =
      resposta.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? arquivo;
    // Blob = o arquivo na memória; o link "invisível" com download= faz o navegador salvar
    const endereco = URL.createObjectURL(await resposta.blob());
    const link = criarElemento("a");
    link.href = endereco;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(endereco), 1000); // libera a memória
    if (typeof mostrarToast === "function") mostrarToast(`Planilha baixada: ${nome}`);
  } catch (erro) {
    if (erro.message !== "Sem login" && typeof mostrarToast === "function") mostrarToast(erro.message, "erro");
  }
}

document.querySelector("#baixar-excel").addEventListener("click", (e) =>
  baixarPlanilha(e.currentTarget, "excel.xlsx")
);
document.querySelector("#baixar-conversas").addEventListener("click", (e) =>
  baixarPlanilha(e.currentTarget, "conversas.csv")
);

filtroDias.addEventListener("change", carregar);
filtroSetor.addEventListener("change", carregar);

// Começo da página: descobre quem é (admin escolhe o setor), carrega e atualiza a cada 1 minuto
async function iniciar() {
  const eu = await api("/api/eu");
  // Admin: mostra o menu de setores, começando pelo setor dele
  if (eu.admin) {
    const setores = await api("/api/atendimentos/setores");
    for (const s of setores) {
      const opcao = criarElemento("option", "", s.nome);
      opcao.value = s.id;
      filtroSetor.appendChild(opcao);
    }
    filtroSetor.value = eu.setorId;
    document.querySelector("#filtro-setor-rotulo").hidden = false;
  }
  await carregar();
  // Atualiza sozinha a cada minuto (o "Agora" muda o tempo todo)
  setInterval(carregar, 60000);
}

iniciar().catch((erro) => console.warn(erro.message));
