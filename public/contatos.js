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
//
// As peças repetidas com a página Pacientes (api, formulários, "a conferir", conversas...)
// ficam em ficha.js, que o HTML carrega ANTES deste arquivo.
// ============================================================

// Recarrega a ficha aberta (o ficha.js chama depois de conferir, usar sugestão etc.)
const recarregarFicha = () => carregarFicha(fichaAberta.contato.id);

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
    // A ficha completa (remédios, alergias, cuidados) fica na página Pacientes
    const verFicha = criarElemento("a", "botao botao--pequeno", "Ficha do paciente");
    verFicha.href = `pacientes.html#${paciente.id}`;
    topo.appendChild(verFicha);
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
