// ============================================================
// profissionais.js — página PROFISSIONAIS (profissionais.html): médicos, enfermeiros,
// fisioterapeutas... e QUEM cada um acompanha.
//
// Três telas na mesma página, pelo "#" do endereço:
//   sem "#"   → LISTA: busca, filtro de função e 20 profissionais por página
//   "#novo"   → cadastrar um profissional
//   "#12"     → FICHA do profissional 12: dados, pacientes que ele acompanha (com o papel
//               em cada um) e observações
//
// O cadastro é UM por profissional; a ligação com cada paciente (e o papel: "médica
// responsável", "curativo 3x por semana") é a mesma que aparece na ficha do paciente.
// Qualquer pessoa da equipe cadastra e corrige profissionais. Ligar/tirar de um paciente
// segue a regra do paciente (quem pode editar aquele paciente). Apagar o cadastro: só admin.
// As peças comuns (api, formulários, avatar, datas) ficam em ficha.js.
// ============================================================

let fichaAberta = null; // a resposta do servidor da ficha que está na tela
const recarregarFicha = () => carregarFicha(fichaAberta.profissional.id);

// "Médico(a) · Geriatria · CRM-CE 1234"
const sobreProfissional = (p) => [p.funcao, p.especialidade, p.registro].filter(Boolean).join(" · ");

function botaoPequeno(texto, aoClicar, classeExtra = "") {
  const botao = criarElemento("button", `botao botao--pequeno ${classeExtra}`.trim(), texto);
  botao.type = "button";
  botao.addEventListener("click", () => aoClicar(botao));
  return botao;
}

// Uma ação (mudar papel, tirar...) e recarrega a ficha
async function acao(caminho, { metodo = "POST", corpo, textoOk, botao }) {
  try {
    const pedir = () => api(caminho, { method: metodo, corpo });
    await (botao ? comProgresso(botao, pedir, { texto: "Salvando…", textoOk: "Pronto" }) : pedir());
    mostrarToast(textoOk);
    await recarregarFicha();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

// Sugestões do campo Função (as comuns + as que a equipe já usou)
let funcoes = [];
async function carregarFuncoes() {
  funcoes = await api("/api/profissionais/funcoes").catch(() => []);
  const filtro = document.querySelector("#filtro-funcao");
  const escolhida = filtro.value;
  filtro.replaceChildren(new Option("Todas", ""));
  for (const funcao of funcoes) filtro.appendChild(new Option(funcao, funcao));
  filtro.value = escolhida;
}

function camposDoProfissional(p = {}) {
  return [
    { nome: "nome", rotulo: "Nome", valor: p.nome, dica: "Dra. Ana Souza" },
    { nome: "funcao", rotulo: "Função", valor: p.funcao, dica: "Médico(a), Enfermeiro(a)...", opcoes: funcoes },
    { nome: "especialidade", rotulo: "Especialidade", valor: p.especialidade, dica: "Geriatria, Cardiologia..." },
    { nome: "registro", rotulo: "Registro (CRM, COREN...)", valor: p.registro, dica: "CRM-CE 12345" },
    { nome: "telefone", rotulo: "Telefone", valor: p.telefone, inputmode: "tel" },
  ];
}

// ============================================================
// LISTA
// ============================================================
const campoBusca = document.querySelector("#busca-profissionais");
const filtroFuncao = document.querySelector("#filtro-funcao");
const listaProfissionais = document.querySelector("#lista-profissionais");
let paginaAtual = 1;
let pedidoDaLista = 0; // respostas atrasadas de buscas antigas são ignoradas

async function carregarLista() {
  const meuPedido = ++pedidoDaLista;
  mostrarEsqueleto(listaProfissionais, "lista", 6);
  const consulta = new URLSearchParams({ pagina: paginaAtual });
  if (campoBusca.value.trim()) consulta.set("busca", campoBusca.value.trim());
  if (filtroFuncao.value) consulta.set("funcao", filtroFuncao.value);
  let resposta;
  try {
    resposta = await api(`/api/profissionais?${consulta}`);
  } catch (erro) {
    listaProfissionais.replaceChildren();
    terminarEsqueleto(listaProfissionais);
    return mostrarToast(erro.message, "erro");
  }
  if (meuPedido !== pedidoDaLista) return;

  listaProfissionais.replaceChildren();
  terminarEsqueleto(listaProfissionais);
  for (const pro of resposta.itens) listaProfissionais.appendChild(itemDaLista(pro));
  const vazia = document.querySelector("#lista-vazia");
  vazia.hidden = resposta.itens.length > 0;
  vazia.textContent = consulta.size > 1
    ? "Nenhum profissional encontrado com essa busca e esse filtro."
    : "Nenhum profissional cadastrado ainda. Use Novo profissional, ou adicione pela ficha de um paciente.";

  paginaAtual = resposta.pagina;
  document.querySelector("#paginacao-profissionais").hidden = resposta.totalPaginas <= 1;
  document.querySelector("#profissionais-pagina").textContent =
    `Página ${resposta.pagina} de ${resposta.totalPaginas} · ${resposta.total} ${resposta.total === 1 ? "profissional" : "profissionais"}`;
  document.querySelector("#profissionais-anterior").disabled = resposta.pagina <= 1;
  document.querySelector("#profissionais-proxima").disabled = resposta.pagina >= resposta.totalPaginas;
}

function itemDaLista(pro) {
  const li = criarElemento("li");
  const link = criarElemento("a", "contatos__item");
  link.href = `#${pro.id}`;
  link.appendChild(montarAvatar({ nome: pro.nome }));
  const meio = criarElemento("div", "contatos__meio");
  meio.appendChild(criarElemento("strong", "contatos__nome", pro.nome));
  meio.appendChild(criarElemento("span", "contatos__detalhe", sobreProfissional(pro)));
  if (pro.telefone) meio.appendChild(criarElemento("span", "contatos__detalhe", pro.telefone));
  link.appendChild(meio);
  const fim = criarElemento("div", "contatos__fim");
  fim.appendChild(criarElemento("span", "",
    pro.pacientes ? `${pro.pacientes} ${pro.pacientes === 1 ? "paciente" : "pacientes"}` : "nenhum paciente"));
  link.appendChild(fim);
  li.appendChild(link);
  return li;
}

let esperaBusca;
campoBusca.addEventListener("input", () => {
  clearTimeout(esperaBusca);
  esperaBusca = setTimeout(() => {
    paginaAtual = 1;
    carregarLista();
  }, 300);
});
filtroFuncao.addEventListener("change", () => {
  paginaAtual = 1;
  carregarLista();
});
document.querySelector("#profissionais-anterior").addEventListener("click", () => {
  paginaAtual--;
  carregarLista();
});
document.querySelector("#profissionais-proxima").addEventListener("click", () => {
  paginaAtual++;
  carregarLista();
});

// ============================================================
// NOVO PROFISSIONAL
// ============================================================
function mostrarNovo() {
  document.querySelector("#form-novo").replaceChildren(
    montarFormulario({
      campos: camposDoProfissional(),
      textoBotao: "Cadastrar",
      cancelar: () => (location.hash = ""),
      salvar: async (valores) => {
        const { id } = await api("/api/profissionais", { method: "POST", corpo: valores });
        mostrarToast("Profissional cadastrado.");
        carregarFuncoes(); // pode ter função nova
        location.hash = `#${id}`; // abre a ficha nova
      },
    })
  );
}

// ============================================================
// FICHA
// ============================================================
let editandoDados = false;
let editandoObservacoes = false;
let adicionandoPaciente = false;

async function carregarFicha(id) {
  try {
    fichaAberta = await api(`/api/profissionais/${id}`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
    location.hash = "";
    return;
  }
  mostrarDados();
  mostrarPacientes();
  mostrarObservacoes();
}

// ---------- Dados ----------
function mostrarDados() {
  const { profissional, pacientes, podeApagar } = fichaAberta;
  const caixa = document.querySelector("#ficha-dados");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__topo");
  topo.appendChild(montarAvatar({ nome: profissional.nome }, "avatar--grande"));
  const quem = criarElemento("div", "ficha__quem");
  quem.appendChild(criarElemento("h2", "", profissional.nome));
  quem.appendChild(criarElemento("span", "contatos__detalhe", sobreProfissional(profissional)));
  topo.appendChild(quem);
  if (!editandoDados) {
    const botoes = criarElemento("div", "ficha__botoes-topo");
    botoes.appendChild(botaoPequeno("Editar", () => {
      editandoDados = true;
      mostrarDados();
    }));
    // Apagar o cadastro (só admin): para cadastro repetido ou errado
    if (podeApagar) {
      botoes.appendChild(botaoPequeno("Apagar cadastro", async (b) => {
        const ok = await confirmar({
          titulo: `Apagar o cadastro de ${profissional.nome}?`,
          mensagem: pacientes.length
            ? `Ele sai da ficha de ${pacientes.length} ${pacientes.length === 1 ? "paciente" : "pacientes"}. Use só se foi cadastrado por engano ou em dobro. Se ele só parou de atender alguém, use "Tirar" no paciente.`
            : "Use só se foi cadastrado por engano ou em dobro.",
          textoBotao: "Apagar",
          perigo: true,
        });
        if (!ok) return;
        try {
          await comProgresso(b, () => api(`/api/profissionais/${profissional.id}`, { method: "DELETE" }), { texto: "Apagando…", textoOk: "Apagado" });
          mostrarToast("Cadastro apagado.");
          location.hash = "";
        } catch (erro) {
          mostrarToast(erro.message, "erro");
        }
      }, "botao--perigo-texto"));
    }
    topo.appendChild(botoes);
  }
  caixa.appendChild(topo);

  if (editandoDados) {
    caixa.appendChild(criarElemento("p", "ficha__aviso",
      "Os dados mudam em todos os pacientes que este profissional acompanha."));
    caixa.appendChild(montarFormulario({
      campos: camposDoProfissional(profissional),
      textoBotao: "Salvar",
      soMudancas: true,
      cancelar: () => {
        editandoDados = false;
        mostrarDados();
      },
      salvar: async (valores) => {
        await api(`/api/profissionais/${profissional.id}`, { method: "PATCH", corpo: valores });
        editandoDados = false;
        mostrarToast("Dados salvos.");
        if ("funcao" in valores) carregarFuncoes();
        await recarregarFicha();
      },
    }));
    return;
  }

  const dl = criarElemento("dl", "ficha__dados");
  linhaDeDado(dl, "Função", profissional.funcao);
  linhaDeDado(dl, "Especialidade", profissional.especialidade);
  linhaDeDado(dl, "Registro", profissional.registro);
  linhaDeDado(dl, "Telefone", profissional.telefone);
  linhaDeDado(dl, "Cadastrado em", formatarData(profissional.criadoEm));
  caixa.appendChild(dl);
}

// ---------- Pacientes que ele acompanha ----------
function mostrarPacientes() {
  const { profissional, pacientes } = fichaAberta;
  const caixa = document.querySelector("#ficha-pacientes");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", `Pacientes que acompanha (${pacientes.length})`));
  if (!adicionandoPaciente) {
    topo.appendChild(botaoPequeno("Adicionar paciente", () => {
      adicionandoPaciente = true;
      mostrarPacientes();
    }));
  }
  caixa.appendChild(topo);
  if (adicionandoPaciente) caixa.appendChild(formularioAdicionarPaciente(profissional));

  if (!pacientes.length && !adicionandoPaciente) {
    caixa.appendChild(criarElemento("p", "ficha__vazio", "Ainda não acompanha nenhum paciente. Use Adicionar paciente."));
  }
  const ul = criarElemento("ul", "ficha__itens");
  for (const paciente of pacientes) {
    const li = criarElemento("li", "ficha__item");
    const link = criarElemento("a", "ficha__contato");
    link.href = `pacientes.html#${paciente.id}`; // a ficha completa do paciente
    link.appendChild(montarAvatar({ nome: paciente.nome }));
    const texto = criarElemento("div", "ficha__item-texto");
    const anos = idade(paciente.dataNascimento);
    texto.appendChild(criarElemento("strong", "", anos != null ? `${paciente.nome} · ${anos} anos` : paciente.nome));
    if (paciente.papel) texto.appendChild(criarElemento("span", "", paciente.papel));
    texto.appendChild(criarElemento("span", "contatos__detalhe",
      [paciente.plano, `desde ${formatarData(paciente.desde)}`].filter(Boolean).join(" · ")));
    link.appendChild(texto);
    li.appendChild(link);
    // Mudar o papel / tirar: só quem pode editar AQUELE paciente (o servidor confere de novo)
    if (paciente.podeEditar) {
      const base = `/api/pacientes/${paciente.id}/profissionais/${profissional.id}`;
      const botoes = criarElemento("div", "ficha__botoes-topo");
      botoes.append(
        botaoPequeno("Mudar papel", async (b) => {
          const papel = await pedirTexto({
            titulo: `O que ${profissional.nome} faz com ${paciente.nome}?`,
            mensagem: "Ex.: médica responsável, curativo 3x por semana, visita mensal.",
            textoBotao: "Salvar",
            inicial: paciente.papel ?? "",
          });
          if (papel != null) acao(base, { metodo: "PATCH", corpo: { papel }, textoOk: "Papel salvo.", botao: b });
        }),
        botaoPequeno("Tirar", async (b) => {
          const ok = await confirmar({
            titulo: `${profissional.nome} parou de acompanhar ${paciente.nome}?`,
            mensagem: "Ele sai da ficha deste paciente. O cadastro do profissional continua.",
            textoBotao: "Tirar",
          });
          if (ok) acao(base, { metodo: "DELETE", textoOk: "Tirado da ficha do paciente.", botao: b });
        })
      );
      li.appendChild(botoes);
    }
    ul.appendChild(li);
  }
  caixa.appendChild(ul);
}

// Procura o paciente (na lista de Pacientes) e liga com o papel
function formularioAdicionarPaciente(profissional) {
  const form = criarElemento("form", "ficha__form");
  const rotuloBusca = criarElemento("label", "ficha__campo");
  rotuloBusca.appendChild(criarElemento("span", "", "Paciente (nome, CPF ou carteirinha)"));
  const busca = criarElemento("input", "login__campo");
  busca.type = "search";
  busca.autocomplete = "off";
  rotuloBusca.appendChild(busca);
  const rotuloPapel = criarElemento("label", "ficha__campo");
  rotuloPapel.appendChild(criarElemento("span", "", "O que faz com este paciente"));
  const papel = criarElemento("input", "login__campo");
  papel.placeholder = "médica responsável, curativo...";
  rotuloPapel.appendChild(papel);
  const resultados = criarElemento("ul", "ficha__resultados ficha__campo--cheio");
  const erro = criarElemento("p", "formulario__msg formulario__msg--erro");
  erro.hidden = true;
  const botoes = criarElemento("div", "ficha__botoes");
  const adicionar = criarElemento("button", "botao botao--principal", "Adicionar");
  adicionar.type = "submit";
  adicionar.disabled = true;
  const cancelar = criarElemento("button", "botao", "Cancelar");
  cancelar.type = "button";
  cancelar.addEventListener("click", () => {
    adicionandoPaciente = false;
    mostrarPacientes();
  });
  botoes.append(adicionar, cancelar);
  form.append(rotuloBusca, rotuloPapel, resultados, erro, botoes);

  const jaAcompanha = new Set(fichaAberta.pacientes.map((p) => p.id));
  let escolhido = null;
  let espera;
  busca.addEventListener("input", () => {
    clearTimeout(espera);
    escolhido = null;
    adicionar.disabled = true;
    espera = setTimeout(async () => {
      const termo = busca.value.trim();
      resultados.replaceChildren();
      if (termo.length < 2) return;
      const { itens } = await api(`/api/pacientes?busca=${encodeURIComponent(termo)}`);
      for (const paciente of itens.filter((p) => !jaAcompanha.has(p.id)).slice(0, 6)) {
        const li = criarElemento("li");
        const anos = idade(paciente.dataNascimento);
        const opcao = criarElemento("button", "ficha__resultado",
          [paciente.nome, anos != null && `${anos} anos`, paciente.plano].filter(Boolean).join(" · "));
        opcao.type = "button";
        opcao.addEventListener("click", () => {
          escolhido = paciente;
          busca.value = paciente.nome;
          resultados.replaceChildren();
          adicionar.disabled = false;
          papel.focus();
        });
        li.appendChild(opcao);
        resultados.appendChild(li);
      }
      if (!resultados.children.length) resultados.appendChild(criarElemento("li", "ficha__vazio", "Nenhum paciente com essa busca."));
    }, 300);
  });
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (!escolhido) return;
    try {
      // A mesma rota da ficha do paciente: o servidor confere se você pode editar aquele paciente
      await comProgresso(adicionar, () => api(`/api/pacientes/${escolhido.id}/profissionais`, {
        method: "POST",
        corpo: { profissionalId: profissional.id, papel: papel.value },
      }), { texto: "Adicionando…", textoOk: "Adicionado" });
      adicionandoPaciente = false;
      mostrarToast("Paciente adicionado.");
      await recarregarFicha();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  });
  form.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") cancelar.click();
  });
  setTimeout(() => busca.focus(), 0);
  return form;
}

// ---------- Observações ----------
function mostrarObservacoes() {
  const { profissional } = fichaAberta;
  const caixa = document.querySelector("#ficha-observacoes");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", "Observações"));
  if (!editandoObservacoes) {
    topo.appendChild(botaoPequeno(profissional.observacoes ? "Editar" : "Escrever", () => {
      editandoObservacoes = true;
      mostrarObservacoes();
    }));
  }
  caixa.appendChild(topo);
  if (editandoObservacoes) {
    caixa.appendChild(montarFormulario({
      campos: [{
        nome: "observacoes", rotulo: "Observações", valor: profissional.observacoes, tipo: "textarea", largura: "cheia",
        dica: "Ex.: atende só à tarde, prefere receber mensagem a ligação.",
      }],
      textoBotao: "Salvar",
      soMudancas: true,
      cancelar: () => {
        editandoObservacoes = false;
        mostrarObservacoes();
      },
      salvar: async (valores) => {
        await api(`/api/profissionais/${profissional.id}`, { method: "PATCH", corpo: valores });
        editandoObservacoes = false;
        mostrarToast("Observações salvas.");
        await recarregarFicha();
      },
    }));
    return;
  }
  caixa.appendChild(profissional.observacoes
    ? criarElemento("p", "ficha__resumo", profissional.observacoes)
    : criarElemento("p", "ficha__vazio", "Nenhuma observação."));
}

// ============================================================
// Qual tela mostrar (pelo "#")
// ============================================================
function mostrarTela() {
  const marca = location.hash.slice(1);
  const id = Number(marca);
  const ehFicha = Number.isInteger(id) && id > 0;
  const ehNovo = marca === "novo";
  document.querySelector("#tela-lista").hidden = ehFicha || ehNovo;
  document.querySelector("#tela-ficha").hidden = !ehFicha;
  document.querySelector("#tela-novo").hidden = !ehNovo;
  editandoDados = editandoObservacoes = adicionandoPaciente = false;
  window.scrollTo(0, 0);
  if (ehFicha) carregarFicha(id);
  else if (ehNovo) mostrarNovo();
  else carregarLista();
}
window.addEventListener("hashchange", mostrarTela);

carregarFuncoes()
  .catch(console.error)
  .finally(mostrarTela);
