// ============================================================
// contatos.js — página CONTATOS (contatos.html).
//
// Duas telas na mesma página, escolhidas pelo "#" do endereço:
//   sem "#"   → LISTA: busca + 20 contatos por página (quem falou por último primeiro)
//   "#12"     → FICHA do contato 12: dados do contato, pacientes e histórico de conversas
// Assim o botão "Voltar" do navegador funciona, e dá para mandar o link de uma ficha.
//
// Os dados vêm de /api/contatos (src/rotas/contatos.js). Todos os setores veem todos os
// contatos; editar, só quem é de um setor com o qual o contato conversou (ficha.podeEditar).
// O servidor confere de novo em cada edição: esconder o botão aqui é só conforto.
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

// Cria um elemento HTML com classe(s) e texto (textContent: seguro, não interpreta HTML)
function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined && texto !== null) elemento.textContent = texto;
  return elemento;
}

// ---------- Nomes em português (os mesmos do painel, script.js) ----------
const NOMES_PERFIL = { FAMILIAR: "Familiar", MEDICO: "Profissional de saúde", PACIENTE: "Paciente" };
const NOMES_STATUS = { IA_ATENDENDO: "com a IA", AGUARDANDO: "na fila", EM_ATENDIMENTO: "em atendimento" };
const NOMES_TRIAGEM = {
  CONCLUIDA: "triagem concluída",
  PEDIU_HUMANO: "pediu atendente",
  URGENTE: "urgência",
  INTERROMPIDA: "atendente assumiu antes da IA terminar",
  SEM_AVANCO: "a IA não avançou e passou para a fila",
  RETORNO: "retorno logo depois de encerrar",
  ERRO_IA: "erro da IA",
};

// "5585999998888" → "+55 (85) 99999-8888". Outro formato: mostra como veio.
function formatarTelefone(telefone) {
  const p = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(telefone ?? "");
  return p ? `+55 (${p[1]}) ${p[2]}-${p[3]}` : telefone;
}

const formatarData = (data) => new Date(data).toLocaleDateString("pt-BR");
const formatarDataHora = (data) =>
  new Date(data).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

// O nome para mostrar: o que a pessoa informou; senão o do WhatsApp; senão o telefone
const nomeDoContato = (c) => c.nome || c.nomePerfil || formatarTelefone(c.telefone);

// A bolinha com a foto (ou as iniciais), igual à da lista de conversas
function montarAvatar(contato, classeExtra = "") {
  const avatar = criarElemento("span", `avatar ${classeExtra}`.trim());
  avatar.setAttribute("aria-hidden", "true"); // decorativo: o nome está escrito do lado
  const iniciais = () => {
    const palavras = String(contato.nome || contato.nomePerfil || "")
      .split(/\s+/)
      .filter((p) => /\p{L}/u.test(p) && !/^dr[a]?\.?$/i.test(p));
    avatar.textContent = palavras.length
      ? (palavras[0][0] + (palavras.length > 1 ? palavras.at(-1)[0] : "")).toUpperCase()
      : "👤";
  };
  if (contato.foto) {
    const img = document.createElement("img");
    img.src = contato.foto;
    img.alt = "";
    img.loading = "lazy";
    // A foto só abre para quem é do setor da conversa: se não abrir, mostra as iniciais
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

// ============================================================
// LISTA
// ============================================================
const campoBusca = document.querySelector("#busca-contatos");
const listaContatos = document.querySelector("#lista-contatos");
const filtroPerfil = document.querySelector("#filtro-perfil");
const filtroPlano = document.querySelector("#filtro-plano");
const filtroSemPaciente = document.querySelector("#filtro-sem-paciente");
const temFiltro = () => Boolean(campoBusca.value.trim() || filtroPerfil.value || filtroPlano.value || filtroSemPaciente.checked);
let paginaAtual = 1;
let pedidoDaLista = 0; // número do último pedido: respostas atrasadas de buscas antigas são ignoradas

async function carregarLista() {
  const meuPedido = ++pedidoDaLista;
  mostrarEsqueleto(listaContatos, "lista", 6);
  const consulta = new URLSearchParams({ pagina: paginaAtual });
  if (campoBusca.value.trim()) consulta.set("busca", campoBusca.value.trim());
  if (filtroPerfil.value) consulta.set("perfil", filtroPerfil.value);
  if (filtroPlano.value) consulta.set("plano", filtroPlano.value);
  if (filtroSemPaciente.checked) consulta.set("semPaciente", "1");
  let resposta;
  try {
    resposta = await api(`/api/contatos?${consulta}`);
  } catch (erro) {
    listaContatos.replaceChildren();
    terminarEsqueleto(listaContatos);
    return mostrarToast(erro.message, "erro");
  }
  if (meuPedido !== pedidoDaLista) return; // a pessoa já digitou outra coisa

  listaContatos.replaceChildren();
  terminarEsqueleto(listaContatos);
  for (const contato of resposta.itens) listaContatos.appendChild(itemDaLista(contato));

  const vazia = document.querySelector("#lista-vazia");
  vazia.hidden = resposta.itens.length > 0;
  vazia.textContent = temFiltro()
    ? "Nenhum contato encontrado com essa busca e esses filtros."
    : "Nenhum contato ainda. Eles aparecem aqui quando alguém conversa com o setor.";

  // Páginas: "Página 2 de 3 · 45 contatos"
  paginaAtual = resposta.pagina;
  document.querySelector("#paginacao-contatos").hidden = resposta.totalPaginas <= 1;
  document.querySelector("#contatos-pagina").textContent =
    `Página ${resposta.pagina} de ${resposta.totalPaginas} · ${resposta.total} ${resposta.total === 1 ? "contato" : "contatos"}`;
  document.querySelector("#contatos-anterior").disabled = resposta.pagina <= 1;
  document.querySelector("#contatos-proxima").disabled = resposta.pagina >= resposta.totalPaginas;
}

// Uma linha da lista: é um link para a ficha (#id), então dá para abrir com Enter ou numa aba nova
function itemDaLista(contato) {
  const li = criarElemento("li");
  const link = criarElemento("a", "contatos__item");
  link.href = `#${contato.id}`;
  link.appendChild(montarAvatar(contato));

  const meio = criarElemento("div", "contatos__meio");
  const nome = criarElemento("strong", "contatos__nome", nomeDoContato(contato));
  // "~Mari 🌸": o nome do WhatsApp, quando é diferente do informado
  if (contato.nomePerfil && contato.nome && contato.nomePerfil !== contato.nome) {
    nome.append(" ", criarElemento("span", "nome-perfil", `~${contato.nomePerfil}`));
  }
  if (contato.temSugestoes) {
    const marca = criarElemento("span", "contatos__obs", "💡");
    marca.title = "A IA ouviu dados diferentes do cadastro: confira na ficha";
    nome.append(" ", marca);
  }
  if (contato.temObservacoes) {
    const marca = criarElemento("span", "contatos__obs", "📝");
    marca.title = "Tem observações da equipe";
    nome.append(" ", marca);
  }
  meio.appendChild(nome);
  const detalhes = [formatarTelefone(contato.telefone), NOMES_PERFIL[contato.perfil]].filter(Boolean).join(" · ");
  meio.appendChild(criarElemento("span", "contatos__detalhe", detalhes));
  if (contato.pacientes.length) {
    meio.appendChild(criarElemento("span", "contatos__detalhe", `Paciente: ${contato.pacientes.join(", ")}`));
  }
  link.appendChild(meio);

  const fim = criarElemento("div", "contatos__fim");
  fim.appendChild(criarElemento("span", "", formatarData(contato.ultimaConversa)));
  fim.appendChild(criarElemento("span", "contatos__detalhe", `${contato.conversas} ${contato.conversas === 1 ? "conversa" : "conversas"}`));
  link.appendChild(fim);
  li.appendChild(link);
  return li;
}

// Busca enquanto digita, mas espera a pessoa parar 300 ms (senão seria um pedido por letra)
let esperaBusca;
campoBusca.addEventListener("input", () => {
  clearTimeout(esperaBusca);
  esperaBusca = setTimeout(() => {
    paginaAtual = 1;
    carregarLista();
  }, 300);
});

// Mudou um filtro: volta para a página 1 e recarrega
for (const filtro of [filtroPerfil, filtroPlano, filtroSemPaciente]) {
  filtro.addEventListener("change", () => {
    paginaAtual = 1;
    carregarLista();
  });
}

// As opções do filtro Plano: os planos que existem no cadastro
async function carregarPlanos() {
  const planos = await api("/api/contatos/planos");
  for (const plano of planos) filtroPlano.appendChild(new Option(plano, plano));
}

document.querySelector("#contatos-anterior").addEventListener("click", () => {
  paginaAtual--;
  carregarLista();
});
document.querySelector("#contatos-proxima").addEventListener("click", () => {
  paginaAtual++;
  carregarLista();
});

// ============================================================
// FICHA
// ============================================================
let fichaAberta = null; // a resposta do servidor da ficha que está na tela

async function carregarFicha(id) {
  let ficha;
  try {
    ficha = await api(`/api/contatos/${id}`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
    location.hash = ""; // não achou (ou não é do setor): volta para a lista
    return;
  }
  fichaAberta = ficha;
  document.querySelector("#botao-novo-paciente").hidden = !ficha.podeEditar;
  mostrarContato();
  mostrarObservacoes();
  mostrarPacientes();
  mostrarConversas();
  document.querySelector("#ficha-novo-paciente").hidden = true;
}

// ---------- Formulários (contato e paciente usam o mesmo jeito) ----------
// campos: [{ nome, rotulo, valor, tipo: "texto" | "perfil", dica, largura: "cheia" }]
// Ao salvar, chama salvar(valores); se der erro, mostra embaixo e mantém o que foi digitado.
// soMudancas: true = manda só os campos que a pessoa MUDOU (editar); false = todos (cadastrar).
// Assim o registro de acesso anota só o que mudou de verdade.
function montarFormulario({ campos, textoBotao, salvar, cancelar, soMudancas = false }) {
  const form = criarElemento("form", "ficha__form");
  for (const campo of campos) {
    const rotulo = criarElemento("label", campo.largura === "cheia" ? "ficha__campo ficha__campo--cheio" : "ficha__campo");
    rotulo.appendChild(criarElemento("span", "", campo.rotulo));
    let entrada;
    if (campo.tipo === "textarea") {
      entrada = criarElemento("textarea", "login__campo");
      entrada.rows = 5;
      entrada.maxLength = 2000;
      if (campo.dica) entrada.placeholder = campo.dica;
    } else if (campo.tipo === "perfil") {
      entrada = criarElemento("select", "login__campo");
      entrada.appendChild(new Option("(não informado)", ""));
      for (const [valor, nome] of Object.entries(NOMES_PERFIL)) entrada.appendChild(new Option(nome, valor));
    } else {
      entrada = criarElemento("input", "login__campo");
      entrada.type = "text";
      if (campo.dica) entrada.placeholder = campo.dica;
      if (campo.inputmode) entrada.inputMode = campo.inputmode;
    }
    entrada.name = campo.nome;
    entrada.value = campo.valor ?? "";
    rotulo.appendChild(entrada);
    form.appendChild(rotulo);
  }
  const erro = criarElemento("p", "formulario__msg formulario__msg--erro");
  erro.hidden = true;
  const botoes = criarElemento("div", "ficha__botoes");
  const botaoSalvar = criarElemento("button", "botao botao--principal", textoBotao);
  botaoSalvar.type = "submit";
  const botaoCancelar = criarElemento("button", "botao", "Cancelar");
  botaoCancelar.type = "button";
  botaoCancelar.addEventListener("click", cancelar);
  botoes.append(botaoSalvar, botaoCancelar);
  form.append(erro, botoes);

  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    let valores = Object.fromEntries(new FormData(form)); // { nome: "...", cpf: "..." }
    if (soMudancas) {
      const iniciais = Object.fromEntries(campos.map((c) => [c.nome, String(c.valor ?? "")]));
      valores = Object.fromEntries(Object.entries(valores).filter(([chave, valor]) => valor.trim() !== iniciais[chave].trim()));
      if (!Object.keys(valores).length) return cancelar(); // nada mudou: só fecha
    }
    try {
      // Rodinha no "Salvar" enquanto o servidor grava (ui.js → comProgresso)
      await comProgresso(botaoSalvar, () => salvar(valores), { texto: "Salvando…", textoOk: "Salvo" });
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  });
  // Esc cancela (como as outras janelas do painel)
  form.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") cancelar();
  });
  setTimeout(() => form.querySelector("input, select")?.focus(), 0);
  return form;
}

// Uma linha "rótulo: valor" da ficha (dt/dd). Vazio = "—", para ficar claro que falta.
function linhaDeDado(dl, rotulo, valor) {
  dl.appendChild(criarElemento("dt", "", rotulo));
  dl.appendChild(criarElemento("dd", valor ? "" : "ficha__vazio", valor || "—"));
}

// ---------- Dados que a IA preencheu: "a conferir", ✓ e sugestões ----------
// (as regras ficam no servidor, src/dados-ia.js)
//   registro: o contato ou o paciente (com aConferir e sugestoes, vindos do servidor)
//   caminho:  "/api/contatos/12" ou "/api/contatos/12/pacientes/3"
//   campo:    o nome do campo ("endereco", "perfil"...)
//   formatar: como mostrar o valor da sugestão (ex.: CPF com pontos)
function linhaControlada(dl, rotulo, valor, { registro, caminho, campo, formatar = (v) => v }) {
  dl.appendChild(criarElemento("dt", "", rotulo));
  const dd = criarElemento("dd", valor ? "" : "ficha__vazio");
  dd.appendChild(criarElemento("span", "", valor || "—"));
  const podeEditar = fichaAberta.podeEditar;

  // "a conferir": a IA preencheu e ninguém da equipe confirmou ainda
  if (registro.aConferir?.includes(campo)) {
    const marca = criarElemento("span", "ficha__conferir", "a conferir");
    marca.title = "A IA preencheu este dado. Confira com a pessoa e clique em ✓ (ou em Editar para corrigir).";
    dd.append(" ", marca);
    if (podeEditar) {
      const ok = criarElemento("button", "ficha__ok", "✓");
      ok.type = "button";
      ok.title = "Está certo: conferir este dado";
      ok.setAttribute("aria-label", `${rotulo} está certo: conferir`);
      ok.addEventListener("click", () => acaoDaFicha(`${caminho}/conferir`, { campos: [campo] }, "Dado conferido."));
      dd.appendChild(ok);
    }
  }

  // Sugestão: a IA ouviu outro valor numa conversa depois. Não trocou: a equipe decide.
  const sugestao = registro.sugestoes?.[campo];
  if (sugestao) {
    const caixa = criarElemento("div", "ficha__sugestao");
    caixa.appendChild(criarElemento("span", "", `💡 A IA ouviu: ${formatar(sugestao.valor)}`));
    caixa.title = `Numa conversa de ${formatarData(sugestao.em)}`;
    if (podeEditar) {
      const usar = criarElemento("button", "botao botao--pequeno", "Usar");
      usar.type = "button";
      usar.addEventListener("click", () =>
        acaoDaFicha(`${caminho}/sugestoes/${campo}`, { usar: true }, "Dado trocado pela sugestão."));
      const ignorar = criarElemento("button", "botao botao--pequeno", "Ignorar");
      ignorar.type = "button";
      ignorar.addEventListener("click", () =>
        acaoDaFicha(`${caminho}/sugestoes/${campo}`, { usar: false }, "Sugestão ignorada."));
      caixa.append(usar, ignorar);
    }
    dd.appendChild(caixa);
  }
  dl.appendChild(dd);
}

// Botão "Conferir tudo": aparece quando há algum dado "a conferir"
function botaoConferirTudo(registro, caminho) {
  if (!fichaAberta.podeEditar || !registro.aConferir?.length) return null;
  const botao = criarElemento("button", "botao botao--pequeno", "✓ Conferir tudo");
  botao.type = "button";
  botao.title = "Todos os dados marcados como \"a conferir\" estão certos";
  botao.addEventListener("click", () => acaoDaFicha(`${caminho}/conferir`, {}, "Dados conferidos.", botao));
  return botao;
}

// Faz a ação no servidor e recarrega a ficha (com um aviso de sucesso ou de erro)
// botao (opcional): mostra a rodinha nele enquanto o servidor responde
async function acaoDaFicha(caminho, corpo, textoOk, botao) {
  try {
    const pedir = () => api(caminho, { method: "POST", corpo });
    await (botao ? comProgresso(botao, pedir, { texto: "Conferindo…", textoOk: "Conferido" }) : pedir());
    mostrarToast(textoOk);
    await carregarFicha(fichaAberta.contato.id);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// ---------- Contato (o topo da ficha) ----------
function mostrarContato({ editando = false } = {}) {
  const { contato } = fichaAberta;
  const caixa = document.querySelector("#ficha-contato");
  caixa.replaceChildren();

  const topo = criarElemento("div", "ficha__topo");
  topo.appendChild(montarAvatar(contato, "avatar--grande"));
  const quem = criarElemento("div", "ficha__quem");
  const nome = criarElemento("h2", "", nomeDoContato(contato));
  quem.appendChild(nome);
  const detalhes = [formatarTelefone(contato.telefone), NOMES_PERFIL[contato.perfil]].filter(Boolean).join(" · ");
  quem.appendChild(criarElemento("span", "contatos__detalhe", detalhes));
  topo.appendChild(quem);
  const conferirContato = !editando && botaoConferirTudo(contato, `/api/contatos/${contato.id}`);
  if (conferirContato) topo.appendChild(conferirContato);
  if (!editando && fichaAberta.podeEditar) {
    const editar = criarElemento("button", "botao botao--pequeno", "Editar");
    editar.type = "button";
    editar.addEventListener("click", () => mostrarContato({ editando: true }));
    topo.appendChild(editar);
  }
  caixa.appendChild(topo);

  if (editando) {
    caixa.appendChild(
      montarFormulario({
        campos: [
          { nome: "nome", rotulo: "Nome", valor: contato.nome, dica: "Como a pessoa se apresentou" },
          { nome: "perfil", rotulo: "Perfil", valor: contato.perfil, tipo: "perfil" },
        ],
        textoBotao: "Salvar",
        soMudancas: true,
        cancelar: () => mostrarContato(),
        salvar: async (valores) => {
          await api(`/api/contatos/${contato.id}`, { method: "PATCH", corpo: valores });
          mostrarToast("Contato salvo.");
          await carregarFicha(contato.id);
        },
      })
    );
    return;
  }

  const dl = criarElemento("dl", "ficha__dados");
  const caminhoContato = `/api/contatos/${contato.id}`;
  linhaControlada(dl, "Nome", contato.nome, { registro: contato, caminho: caminhoContato, campo: "nome" });
  linhaControlada(dl, "Perfil", NOMES_PERFIL[contato.perfil], {
    registro: contato, caminho: caminhoContato, campo: "perfil", formatar: (v) => NOMES_PERFIL[v] ?? v,
  });
  linhaDeDado(dl, "Nome no WhatsApp", contato.nomePerfil);
  linhaDeDado(dl, "Telefone", formatarTelefone(contato.telefone));
  linhaDeDado(dl, "Primeira conversa", formatarData(contato.criadoEm));
  caixa.appendChild(dl);
  if (!fichaAberta.podeEditar) {
    caixa.appendChild(criarElemento("p", "ficha__aviso",
      "Este contato só conversou com outros setores: você pode ver a ficha, mas só quem atende nesses setores edita."));
  }
}

// ---------- Observações (anotações fixas da equipe) ----------
function mostrarObservacoes({ editando = false } = {}) {
  const { contato, podeEditar } = fichaAberta;
  const caixa = document.querySelector("#ficha-observacoes");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", "Observações"));
  if (podeEditar && !editando) {
    const editar = criarElemento("button", "botao botao--pequeno", contato.observacoes ? "Editar" : "Escrever");
    editar.type = "button";
    editar.addEventListener("click", () => mostrarObservacoes({ editando: true }));
    topo.appendChild(editar);
  }
  caixa.appendChild(topo);
  caixa.appendChild(criarElemento("p", "cartao__ajuda",
    "Só a equipe vê. Aparecem também no painel Dados de todas as conversas deste contato."));

  if (editando) {
    caixa.appendChild(
      montarFormulario({
        campos: [{
          nome: "observacoes", rotulo: "Observações", valor: contato.observacoes, tipo: "textarea", largura: "cheia",
          dica: "Ex.: prefere ligação à tarde. Mãe alérgica a dipirona.",
        }],
        textoBotao: "Salvar",
        soMudancas: true,
        cancelar: () => mostrarObservacoes(),
        salvar: async (valores) => {
          await api(`/api/contatos/${contato.id}`, { method: "PATCH", corpo: valores });
          mostrarToast("Observações salvas.");
          await carregarFicha(contato.id);
        },
      })
    );
    return;
  }
  caixa.appendChild(contato.observacoes
    ? criarElemento("p", "ficha__resumo", contato.observacoes)
    : criarElemento("p", "ficha__vazio", "Nenhuma observação."));
}

// ---------- Pacientes ----------
// Os campos do paciente, na ordem da ficha (os mesmos do painel Dados)
function camposDoPaciente(p = {}) {
  return [
    { nome: "nome", rotulo: "Nome do paciente", valor: p.nome },
    { nome: "parentesco", rotulo: "O contato é", valor: p.parentesco, dica: "filha, esposo, médico..." },
    { nome: "plano", rotulo: "Plano", valor: p.plano, dica: "Unimed, Camed..." },
    { nome: "numeroCarteirinha", rotulo: "Carteirinha", valor: p.numeroCarteirinha },
    { nome: "cpf", rotulo: "CPF", valor: p.cpf ? formatarCpf(p.cpf) : "", dica: "000.000.000-00", inputmode: "numeric" },
    { nome: "dataNascimento", rotulo: "Data de nascimento", valor: p.dataNascimento, dica: "DD/MM/AAAA", inputmode: "numeric" },
    { nome: "endereco", rotulo: "Endereço", valor: p.endereco, largura: "cheia" },
  ];
}

// "12345678909" → "123.456.789-09"
function formatarCpf(cpf) {
  return /^\d{11}$/.test(cpf ?? "") ? cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : cpf;
}

// Idade a partir de "05/03/1950" (para mostrar "05/03/1950 (76 anos)")
function idade(dataTexto) {
  const [dia, mes, ano] = (dataTexto ?? "").split("/").map(Number);
  if (!ano) return null;
  const hoje = new Date();
  let anos = hoje.getFullYear() - ano;
  if (hoje.getMonth() + 1 < mes || (hoje.getMonth() + 1 === mes && hoje.getDate() < dia)) anos--;
  return anos;
}

let pacienteEditando = null; // id do paciente com o formulário aberto (só um por vez)

function mostrarPacientes() {
  const caixa = document.querySelector("#ficha-pacientes");
  caixa.replaceChildren();
  const { pacientes, contato } = fichaAberta;
  if (!pacientes.length) {
    caixa.appendChild(
      criarElemento("p", "cartao__ajuda", fichaAberta.anotadoPelaIA && fichaAberta.podeEditar
        ? "Nenhum paciente cadastrado ainda. A IA anotou alguns dados na última conversa: use Adicionar paciente para conferir e salvar."
        : "Nenhum paciente cadastrado para este contato.")
    );
    return;
  }
  for (const paciente of pacientes) {
    const bloco = criarElemento("article", "ficha__paciente");
    const topo = criarElemento("div", "ficha__titulo");
    topo.appendChild(criarElemento("h3", "", paciente.nome));
    bloco.appendChild(topo);

    if (pacienteEditando === paciente.id) {
      bloco.appendChild(
        montarFormulario({
          campos: camposDoPaciente(paciente),
          textoBotao: "Salvar",
          soMudancas: true,
          cancelar: () => {
            pacienteEditando = null;
            mostrarPacientes();
          },
          salvar: async (valores) => {
            await api(`/api/contatos/${contato.id}/pacientes/${paciente.id}`, { method: "PATCH", corpo: valores });
            pacienteEditando = null;
            mostrarToast("Paciente salvo.");
            await carregarFicha(contato.id);
          },
        })
      );
    } else {
      const caminho = `/api/contatos/${contato.id}/pacientes/${paciente.id}`;
      const botoesTopo = criarElemento("div", "ficha__botoes-topo");
      const conferirTudo = botaoConferirTudo(paciente, caminho);
      if (conferirTudo) botoesTopo.appendChild(conferirTudo);
      if (fichaAberta.podeEditar) {
        const editar = criarElemento("button", "botao botao--pequeno", "Editar");
        editar.type = "button";
        editar.addEventListener("click", () => {
          pacienteEditando = paciente.id;
          mostrarPacientes();
        });
        botoesTopo.appendChild(editar);
      }
      topo.appendChild(botoesTopo);
      const dl = criarElemento("dl", "ficha__dados");
      const opcoes = (campo, formatar) => ({ registro: paciente, caminho, campo, formatar });
      linhaControlada(dl, "Nome", paciente.nome, opcoes("nome"));
      linhaDeDado(dl, "O contato é", paciente.parentesco);
      linhaControlada(dl, "Plano", paciente.plano, opcoes("plano"));
      linhaControlada(dl, "Carteirinha", paciente.numeroCarteirinha, opcoes("numeroCarteirinha"));
      linhaControlada(dl, "CPF", formatarCpf(paciente.cpf), opcoes("cpf", formatarCpf));
      const anos = idade(paciente.dataNascimento);
      linhaControlada(dl, "Nascimento", paciente.dataNascimento && `${paciente.dataNascimento}${anos != null ? ` (${anos} anos)` : ""}`, opcoes("dataNascimento"));
      linhaControlada(dl, "Endereço", paciente.endereco, opcoes("endereco"));
      bloco.appendChild(dl);
    }
    caixa.appendChild(bloco);
  }
}

// "Adicionar paciente": formulário já preenchido com o que a IA anotou (se não houver paciente)
document.querySelector("#botao-novo-paciente").addEventListener("click", () => {
  const caixa = document.querySelector("#ficha-novo-paciente");
  const { contato, pacientes, anotadoPelaIA } = fichaAberta;
  const sugestao = !pacientes.length && anotadoPelaIA ? anotadoPelaIA : {};
  caixa.replaceChildren();
  if (sugestao.nome || sugestao.cpf) {
    caixa.appendChild(criarElemento("p", "cartao__ajuda", "Preenchido com o que a IA anotou na última conversa. Confira antes de salvar."));
  }
  caixa.appendChild(
    montarFormulario({
      campos: camposDoPaciente(sugestao),
      textoBotao: "Adicionar",
      cancelar: () => (caixa.hidden = true),
      salvar: async (valores) => {
        await api(`/api/contatos/${contato.id}/pacientes`, { method: "POST", corpo: valores });
        mostrarToast("Paciente adicionado.");
        await carregarFicha(contato.id);
      },
    })
  );
  caixa.hidden = false;
});

// ---------- Conversas (histórico) ----------
function mostrarConversas() {
  const { conversas } = fichaAberta;
  document.querySelector("#ficha-conversas-titulo").textContent = `Conversas (${conversas.length})`;
  const ul = document.querySelector("#ficha-conversas");
  ul.replaceChildren();
  if (!conversas.length) {
    ul.appendChild(criarElemento("li", "cartao__ajuda", "Nenhuma conversa."));
    return;
  }
  // Mostra o setor só quando o histórico tem mais de um (senão é repetir a mesma palavra)
  const variosSetores = new Set(conversas.map((c) => c.setor)).size > 1;
  for (const conversa of conversas) {
    const li = criarElemento("li", "ficha__conversa");
    const linha = criarElemento("div", "ficha__conversa-topo");
    const quem = conversa.atendente ? `com ${conversa.atendente}` : "só com a IA";
    const titulo = criarElemento("strong", "", `${formatarDataHora(conversa.criadoEm)} · ${quem}`);
    linha.appendChild(titulo);
    if (conversa.urgente) linha.appendChild(criarElemento("span", "ficha__urgente", "URGENTE"));
    if (variosSetores) linha.appendChild(criarElemento("span", "pilula-setor", conversa.setor));
    if (conversa.podeAbrir) {
      // Abre no painel de Conversas (script.js lê o "#conversa-ID" ao carregar)
      const abrir = criarElemento("a", "botao botao--pequeno ficha__abrir", "Abrir");
      abrir.href = `index.html#conversa-${conversa.id}`;
      linha.appendChild(abrir);
    }
    li.appendChild(linha);

    const fim = conversa.status === "FECHADO"
      ? `encerrada em ${formatarDataHora(conversa.fechadoEm)}`
      : NOMES_STATUS[conversa.status];
    const triagem = NOMES_TRIAGEM[conversa.triagem];
    li.appendChild(criarElemento("span", "contatos__detalhe", triagem ? `${fim} · ${triagem}` : fim));
    if (conversa.resumoIA) li.appendChild(criarElemento("p", "ficha__resumo", conversa.resumoIA));
    ul.appendChild(li);
  }
}

// ============================================================
// Qual tela mostrar (pelo "#")
// ============================================================
function mostrarTela() {
  const id = Number(location.hash.slice(1)); // "#12" → 12; sem "#" → 0
  const ehFicha = Number.isInteger(id) && id > 0;
  document.querySelector("#tela-lista").hidden = ehFicha;
  document.querySelector("#tela-ficha").hidden = !ehFicha;
  pacienteEditando = null;
  window.scrollTo(0, 0);
  if (ehFicha) {
    carregarFicha(id);
  } else {
    carregarLista();
  }
}
window.addEventListener("hashchange", mostrarTela);

async function iniciar() {
  const eu = await api("/api/eu"); // sem login, o api() manda para login.html
  // Todos veem todos os contatos; editar é só nos contatos dos setores dela (admin: todos)
  document.querySelector("#contatos-setor").textContent = eu.admin
    ? "Todos os setores · você edita todos (admin)"
    : `Todos os setores · você edita os contatos de ${(eu.setores ?? []).map((s) => s.nome).join(" + ") || eu.setor}`;
  mostrarTela();
  carregarPlanos().catch(console.error); // o filtro funciona mesmo se isto falhar (fica só "Todos")
}

iniciar().catch((erro) => console.warn(erro.message));
