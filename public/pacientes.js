// ============================================================
// pacientes.js — página PACIENTES (pacientes.html): a ficha PRINCIPAL de cada paciente.
//
// Três telas na mesma página, pelo "#" do endereço:
//   sem "#"   → LISTA: busca, filtros e 20 pacientes por página
//   "#novo"   → cadastrar um paciente à mão
//   "#12"     → FICHA do paciente 12: dados, remédios, alergias, cuidados, observações,
//               contatos ligados (quem fala por ele) e as conversas
//
// Decisão do Danilo (18/12): Pacientes é a página principal e pode ser preenchida à mão.
// A IA só SUGERE remédios/alergias/cuidados (💡 Adicionar / Ignorar): nada entra sozinho.
// As peças comuns com Contatos (api, formulários, "a conferir", conversas) ficam em ficha.js.
// O servidor confere quem pode editar (ficha.podeEditar); esconder botões aqui é só conforto.
// ============================================================

let fichaAberta = null; // a resposta do servidor da ficha que está na tela
const recarregarFicha = () => carregarFicha(fichaAberta.paciente.id); // o ficha.js chama depois de ✓ etc.

// "Camila (filha), Dr. Paulo (médico)"
const quemFala = (contatos) =>
  contatos.map((c) => (c.parentesco ? `${c.nome} (${c.parentesco})` : c.nome)).join(", ");

// "Rosa Freitas · 78 anos" (sem data, só o nome)
function nomeComIdade(p) {
  const anos = idade(p.dataNascimento);
  return anos != null ? `${p.nome} · ${anos} anos` : p.nome;
}

// ============================================================
// LISTA
// ============================================================
const campoBusca = document.querySelector("#busca-pacientes");
const listaPacientes = document.querySelector("#lista-pacientes");
const filtroPlano = document.querySelector("#filtro-plano");
const filtroSugestoes = document.querySelector("#filtro-sugestoes");
let paginaAtual = 1;
let pedidoDaLista = 0; // respostas atrasadas de buscas antigas são ignoradas

async function carregarLista() {
  const meuPedido = ++pedidoDaLista;
  mostrarEsqueleto(listaPacientes, "lista", 6);
  const consulta = new URLSearchParams({ pagina: paginaAtual });
  if (campoBusca.value.trim()) consulta.set("busca", campoBusca.value.trim());
  if (filtroPlano.value) consulta.set("plano", filtroPlano.value);
  if (filtroSugestoes.checked) consulta.set("comSugestoes", "1");
  let resposta;
  try {
    resposta = await api(`/api/pacientes?${consulta}`);
  } catch (erro) {
    listaPacientes.replaceChildren();
    terminarEsqueleto(listaPacientes);
    return mostrarToast(erro.message, "erro");
  }
  if (meuPedido !== pedidoDaLista) return;

  listaPacientes.replaceChildren();
  terminarEsqueleto(listaPacientes);
  for (const paciente of resposta.itens) listaPacientes.appendChild(itemDaLista(paciente));
  const vazia = document.querySelector("#lista-vazia");
  vazia.hidden = resposta.itens.length > 0;
  vazia.textContent = consulta.size > 1
    ? "Nenhum paciente encontrado com essa busca e esses filtros."
    : "Nenhum paciente ainda. Eles aparecem quando a IA identifica o paciente numa conversa, ou use Novo paciente.";

  paginaAtual = resposta.pagina;
  document.querySelector("#paginacao-pacientes").hidden = resposta.totalPaginas <= 1;
  document.querySelector("#pacientes-pagina").textContent =
    `Página ${resposta.pagina} de ${resposta.totalPaginas} · ${resposta.total} ${resposta.total === 1 ? "paciente" : "pacientes"}`;
  document.querySelector("#pacientes-anterior").disabled = resposta.pagina <= 1;
  document.querySelector("#pacientes-proxima").disabled = resposta.pagina >= resposta.totalPaginas;
}

function itemDaLista(p) {
  const li = criarElemento("li");
  const link = criarElemento("a", "contatos__item");
  link.href = `#${p.id}`;
  link.appendChild(montarAvatar({ nome: p.nome }));
  const meio = criarElemento("div", "contatos__meio");
  const nome = criarElemento("strong", "contatos__nome", nomeComIdade(p));
  if (p.temSugestoes) {
    const marca = criarElemento("span", "contatos__obs", "💡");
    marca.title = "A IA deixou sugestões para a equipe conferir";
    nome.append(" ", marca);
  }
  meio.appendChild(nome);
  // "Unimed · 3 remédios · 1 alergia"
  const resumo = [
    p.plano,
    p.remedios && `${p.remedios} ${p.remedios === 1 ? "remédio" : "remédios"}`,
    p.alergias && `${p.alergias} ${p.alergias === 1 ? "alergia" : "alergias"}`,
  ].filter(Boolean).join(" · ");
  if (resumo) meio.appendChild(criarElemento("span", "contatos__detalhe", resumo));
  if (p.contatos.length) meio.appendChild(criarElemento("span", "contatos__detalhe", `Fala por ele: ${quemFala(p.contatos)}`));
  link.appendChild(meio);
  const fim = criarElemento("div", "contatos__fim");
  fim.appendChild(criarElemento("span", "", p.ultimaConversa ? formatarData(p.ultimaConversa) : "sem conversa"));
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
for (const filtro of [filtroPlano, filtroSugestoes]) {
  filtro.addEventListener("change", () => {
    paginaAtual = 1;
    carregarLista();
  });
}
document.querySelector("#pacientes-anterior").addEventListener("click", () => {
  paginaAtual--;
  carregarLista();
});
document.querySelector("#pacientes-proxima").addEventListener("click", () => {
  paginaAtual++;
  carregarLista();
});

async function carregarPlanos() {
  for (const plano of await api("/api/pacientes/planos")) filtroPlano.appendChild(new Option(plano, plano));
}

// ============================================================
// NOVO PACIENTE (à mão)
// ============================================================
// Os campos de dados do paciente (os mesmos da ficha)
function camposDoPaciente(p = {}) {
  return [
    { nome: "nome", rotulo: "Nome do paciente", valor: p.nome },
    { nome: "dataNascimento", rotulo: "Data de nascimento", valor: p.dataNascimento, dica: "DD/MM/AAAA", inputmode: "numeric" },
    { nome: "plano", rotulo: "Plano", valor: p.plano, dica: "Unimed, Camed..." },
    { nome: "numeroCarteirinha", rotulo: "Carteirinha", valor: p.numeroCarteirinha },
    { nome: "cpf", rotulo: "CPF", valor: p.cpf ? formatarCpf(p.cpf) : "", dica: "000.000.000-00", inputmode: "numeric" },
    { nome: "endereco", rotulo: "Endereço", valor: p.endereco, largura: "cheia" },
  ];
}

function mostrarNovo() {
  const caixa = document.querySelector("#form-novo");
  caixa.replaceChildren(
    montarFormulario({
      campos: camposDoPaciente(),
      textoBotao: "Cadastrar",
      cancelar: () => (location.hash = ""),
      salvar: async (valores) => {
        const { id } = await api("/api/pacientes", { method: "POST", corpo: valores });
        mostrarToast("Paciente cadastrado.");
        location.hash = `#${id}`; // abre a ficha nova
      },
    })
  );
}

// ============================================================
// FICHA
// ============================================================
async function carregarFicha(id) {
  let ficha;
  try {
    ficha = await api(`/api/pacientes/${id}`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
    location.hash = "";
    return;
  }
  fichaAberta = ficha;
  mostrarDados();
  for (const tipo of ["REMEDIO", "ALERGIA", "CUIDADO"]) mostrarItens(tipo);
  mostrarProfissionais();
  mostrarObservacoes();
  mostrarContatos();
  mostrarConversas(); // ficha.js
}

// ---------- Dados ----------
let editandoDados = false;

function mostrarDados() {
  const { paciente, podeEditar } = fichaAberta;
  const caixa = document.querySelector("#ficha-dados");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__topo");
  topo.appendChild(montarAvatar({ nome: paciente.nome }, "avatar--grande"));
  const quem = criarElemento("div", "ficha__quem");
  quem.appendChild(criarElemento("h2", "", nomeComIdade(paciente)));
  const linha = [paciente.plano, fichaAberta.contatos.length && `fala por ele: ${quemFala(fichaAberta.contatos)}`].filter(Boolean).join(" · ");
  if (linha) quem.appendChild(criarElemento("span", "contatos__detalhe", linha));
  topo.appendChild(quem);
  const caminho = `/api/pacientes/${paciente.id}`;
  if (!editandoDados) {
    const conferirTudo = botaoConferirTudo(paciente, caminho);
    if (conferirTudo) topo.appendChild(conferirTudo);
    if (podeEditar) {
      const editar = criarElemento("button", "botao botao--pequeno", "Editar");
      editar.type = "button";
      editar.addEventListener("click", () => {
        editandoDados = true;
        mostrarDados();
      });
      topo.appendChild(editar);
    }
  }
  caixa.appendChild(topo);

  if (editandoDados) {
    caixa.appendChild(
      montarFormulario({
        campos: camposDoPaciente(paciente),
        textoBotao: "Salvar",
        soMudancas: true,
        cancelar: () => {
          editandoDados = false;
          mostrarDados();
        },
        salvar: async (valores) => {
          await api(caminho, { method: "PATCH", corpo: valores });
          editandoDados = false;
          mostrarToast("Dados salvos.");
          await recarregarFicha();
        },
      })
    );
    return;
  }

  const dl = criarElemento("dl", "ficha__dados");
  const opcoes = (campo, formatar) => ({ registro: paciente, caminho, campo, formatar });
  const anos = idade(paciente.dataNascimento);
  linhaControlada(dl, "Nome", paciente.nome, opcoes("nome"));
  linhaControlada(dl, "Nascimento", paciente.dataNascimento && `${paciente.dataNascimento}${anos != null ? ` (${anos} anos)` : ""}`, opcoes("dataNascimento"));
  linhaControlada(dl, "Plano", paciente.plano, opcoes("plano"));
  linhaControlada(dl, "Carteirinha", paciente.numeroCarteirinha, opcoes("numeroCarteirinha"));
  linhaControlada(dl, "CPF", formatarCpf(paciente.cpf), opcoes("cpf", formatarCpf));
  linhaControlada(dl, "Endereço", paciente.endereco, opcoes("endereco"));
  caixa.appendChild(dl);
  if (!podeEditar) {
    caixa.appendChild(criarElemento("p", "ficha__aviso",
      "Este paciente só conversou com outros setores: você pode ver a ficha, mas só quem atende nesses setores edita."));
  }
}

// ---------- Remédios, alergias, cuidados ----------
const TIPOS = {
  REMEDIO: {
    titulo: "Remédios", caixa: "#ficha-remedios", botao: "Adicionar remédio", vazio: "Nenhum remédio registrado.",
    campos: (i = {}) => [
      { nome: "nome", rotulo: "Remédio", valor: i.nome, dica: "Losartana" },
      { nome: "dose", rotulo: "Dose", valor: i.dose, dica: "50 mg" },
      { nome: "comoUsar", rotulo: "Como toma", valor: i.comoUsar, dica: "1 comprimido de manhã", largura: "cheia" },
      { nome: "observacao", rotulo: "Observação", valor: i.observacao, largura: "cheia" },
    ],
  },
  ALERGIA: {
    titulo: "Alergias", caixa: "#ficha-alergias", botao: "Adicionar alergia", vazio: "Nenhuma alergia registrada.",
    campos: (i = {}) => [
      { nome: "nome", rotulo: "Alergia a", valor: i.nome, dica: "Dipirona, frutos do mar..." },
      { nome: "observacao", rotulo: "Observação", valor: i.observacao, dica: "O que acontece (ex.: manchas na pele)" },
    ],
  },
  CUIDADO: {
    titulo: "Cuidados e equipamentos", caixa: "#ficha-cuidados", botao: "Adicionar cuidado", vazio: "Nenhum cuidado ou equipamento registrado.",
    campos: (i = {}) => [
      { nome: "nome", rotulo: "Cuidado ou equipamento", valor: i.nome, dica: "Oxigênio, sonda, curativo..." },
      { nome: "dose", rotulo: "Detalhe", valor: i.dose, dica: "2 L/min, troca semanal..." },
      { nome: "observacao", rotulo: "Observação", valor: i.observacao, largura: "cheia" },
    ],
  },
};

// Qual item está com o formulário aberto ("novo-REMEDIO", 15, "aceitar-15"...). Um por vez.
let itemEditando = null;

// Uma ação num item (suspender, apagar...) e recarrega a ficha
async function acaoNoItem(caminho, { metodo = "POST", corpo, textoOk, botao }) {
  try {
    const pedir = () => api(caminho, { method: metodo, corpo });
    await (botao ? comProgresso(botao, pedir, { texto: "Salvando…", textoOk: "Pronto" }) : pedir());
    mostrarToast(textoOk);
    await recarregarFicha();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
}

function botaoPequeno(texto, aoClicar, classeExtra = "") {
  const botao = criarElemento("button", `botao botao--pequeno ${classeExtra}`.trim(), texto);
  botao.type = "button";
  botao.addEventListener("click", () => aoClicar(botao));
  return botao;
}

// "50 mg · 1 comprimido de manhã · obs."
const detalhesDoItem = (i) => [i.dose, i.comoUsar, i.observacao].filter(Boolean).join(" · ");

function mostrarItens(tipo) {
  const config = TIPOS[tipo];
  const { paciente, podeEditar } = fichaAberta;
  const base = `/api/pacientes/${paciente.id}/itens`;
  const itens = fichaAberta.itens.filter((i) => i.tipo === tipo);
  const caixa = document.querySelector(config.caixa);
  caixa.replaceChildren();

  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", config.titulo));
  if (podeEditar && itemEditando !== `novo-${tipo}`) {
    topo.appendChild(botaoPequeno(config.botao, () => {
      itemEditando = `novo-${tipo}`;
      mostrarItens(tipo);
    }));
  }
  caixa.appendChild(topo);

  // Formulário de um item novo
  if (itemEditando === `novo-${tipo}`) {
    caixa.appendChild(montarFormulario({
      campos: config.campos(),
      textoBotao: "Adicionar",
      cancelar: () => {
        itemEditando = null;
        mostrarItens(tipo);
      },
      salvar: async (valores) => {
        await api(base, { method: "POST", corpo: { ...valores, tipo } });
        itemEditando = null;
        mostrarToast("Adicionado.");
        await recarregarFicha();
      },
    }));
  }

  // 1) Sugestões da IA (esperando a equipe) — em amarelo, no topo
  for (const item of itens.filter((i) => i.situacao === "SUGERIDO")) {
    const bloco = criarElemento("div", "ficha__sugestao ficha__sugestao--item");
    if (itemEditando === `aceitar-${item.id}`) {
      // Adicionar corrigindo antes (ex.: a IA entendeu a dose errada)
      bloco.appendChild(montarFormulario({
        campos: config.campos(item),
        textoBotao: "Adicionar",
        cancelar: () => {
          itemEditando = null;
          mostrarItens(tipo);
        },
        salvar: async (valores) => {
          await api(`${base}/${item.id}/aceitar`, { method: "POST", corpo: valores });
          itemEditando = null;
          mostrarToast("Adicionado à ficha.");
          await recarregarFicha();
        },
      }));
    } else {
      const texto = criarElemento("span", "");
      texto.appendChild(criarElemento("strong", "", `💡 A IA ouviu: ${item.nome}`));
      if (detalhesDoItem(item)) texto.appendChild(criarElemento("span", "", detalhesDoItem(item)));
      if (item.trechoIA) texto.appendChild(criarElemento("em", "ficha__trecho", `“${item.trechoIA}”`));
      bloco.appendChild(texto);
      if (podeEditar) {
        bloco.append(
          botaoPequeno("Adicionar", (b) => acaoNoItem(`${base}/${item.id}/aceitar`, { corpo: {}, textoOk: "Adicionado à ficha.", botao: b })),
          botaoPequeno("Corrigir e adicionar", () => {
            itemEditando = `aceitar-${item.id}`;
            mostrarItens(tipo);
          }),
          botaoPequeno("Ignorar", (b) => acaoNoItem(`${base}/${item.id}/ignorar`, { textoOk: "Sugestão ignorada.", botao: b }))
        );
      }
    }
    caixa.appendChild(bloco);
  }

  // 2) Em uso (ATIVO) e 3) suspensos (embaixo, mais apagados)
  const ativos = itens.filter((i) => i.situacao === "ATIVO");
  const suspensos = itens.filter((i) => i.situacao === "SUSPENSO");
  if (!ativos.length && !itens.some((i) => i.situacao === "SUGERIDO") && itemEditando !== `novo-${tipo}`) {
    // Só tem itens parados? Diz que nada está em uso agora (eles aparecem logo abaixo)
    caixa.appendChild(criarElemento("p", "ficha__vazio", suspensos.length ? "Nada em uso agora. Os que pararam estão abaixo." : config.vazio));
  }
  const ul = criarElemento("ul", "ficha__itens");
  for (const item of [...ativos, ...suspensos]) ul.appendChild(linhaDoItem(item, tipo, base, podeEditar));
  caixa.appendChild(ul);
}

function linhaDoItem(item, tipo, base, podeEditar) {
  const config = TIPOS[tipo];
  const li = criarElemento("li", item.situacao === "SUSPENSO" ? "ficha__item ficha__item--suspenso" : "ficha__item");
  if (itemEditando === item.id) {
    li.appendChild(montarFormulario({
      campos: config.campos(item),
      textoBotao: "Salvar",
      soMudancas: true,
      cancelar: () => {
        itemEditando = null;
        mostrarItens(tipo);
      },
      salvar: async (valores) => {
        await api(`${base}/${item.id}`, { method: "PATCH", corpo: valores });
        itemEditando = null;
        mostrarToast("Salvo.");
        await recarregarFicha();
      },
    }));
    return li;
  }
  const texto = criarElemento("div", "ficha__item-texto");
  const nome = criarElemento("strong", "", item.nome);
  if (item.situacao === "SUSPENSO") nome.append(" ", criarElemento("span", "ficha__conferir", "suspenso"));
  texto.appendChild(nome);
  if (detalhesDoItem(item)) texto.appendChild(criarElemento("span", "", detalhesDoItem(item)));
  // Quem registrou e quando (e quem suspendeu)
  const historico = [
    `adicionado${item.criadoPor ? ` por ${item.criadoPor}` : ""} em ${formatarData(item.criadoEm)}`,
    item.suspensoEm && `suspenso${item.suspensoPor ? ` por ${item.suspensoPor}` : ""} em ${formatarData(item.suspensoEm)}`,
  ].filter(Boolean).join(" · ");
  texto.appendChild(criarElemento("span", "contatos__detalhe", historico));
  li.appendChild(texto);

  if (podeEditar) {
    const botoes = criarElemento("div", "ficha__botoes-topo");
    botoes.appendChild(botaoPequeno("Editar", () => {
      itemEditando = item.id;
      mostrarItens(tipo);
    }));
    if (item.situacao === "ATIVO") {
      botoes.appendChild(botaoPequeno(tipo === "REMEDIO" ? "Parou de tomar" : "Não vale mais", (b) =>
        acaoNoItem(`${base}/${item.id}/suspender`, { textoOk: "Marcado como suspenso (fica no histórico).", botao: b })));
    } else {
      botoes.appendChild(botaoPequeno("Voltou", (b) =>
        acaoNoItem(`${base}/${item.id}/reativar`, { textoOk: "Voltou a valer.", botao: b })));
    }
    // Apagar = só para o que foi escrito por engano (pede confirmação)
    botoes.appendChild(botaoPequeno("Apagar", async (b) => {
      const ok = await confirmar({
        titulo: `Apagar "${item.nome}"?`,
        mensagem: "Use só se foi escrito por engano. Se o paciente parou, use \"Parou de tomar\": assim fica o histórico.",
        textoBotao: "Apagar",
        perigo: true,
      });
      if (ok) acaoNoItem(`${base}/${item.id}`, { metodo: "DELETE", textoOk: "Apagado.", botao: b });
    }, "botao--perigo-texto"));
    li.appendChild(botoes);
  }
  return li;
}

// ---------- Observações ----------
let editandoObservacoes = false;

function mostrarObservacoes() {
  const { paciente, podeEditar } = fichaAberta;
  const caixa = document.querySelector("#ficha-observacoes");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", "Observações"));
  if (podeEditar && !editandoObservacoes) {
    topo.appendChild(botaoPequeno(paciente.observacoes ? "Editar" : "Escrever", () => {
      editandoObservacoes = true;
      mostrarObservacoes();
    }));
  }
  caixa.appendChild(topo);
  if (editandoObservacoes) {
    caixa.appendChild(montarFormulario({
      campos: [{
        nome: "observacoes", rotulo: "Observações", valor: paciente.observacoes, tipo: "textarea", largura: "cheia",
        dica: "Ex.: acamado, mora com a filha, prefere visitas de manhã.",
      }],
      textoBotao: "Salvar",
      soMudancas: true,
      cancelar: () => {
        editandoObservacoes = false;
        mostrarObservacoes();
      },
      salvar: async (valores) => {
        await api(`/api/pacientes/${paciente.id}`, { method: "PATCH", corpo: valores });
        editandoObservacoes = false;
        mostrarToast("Observações salvas.");
        await recarregarFicha();
      },
    }));
    return;
  }
  caixa.appendChild(paciente.observacoes
    ? criarElemento("p", "ficha__resumo", paciente.observacoes)
    : criarElemento("p", "ficha__vazio", "Nenhuma observação."));
}

// ---------- Contatos ligados (quem fala por ele) ----------
let ligandoContato = false;

function mostrarContatos() {
  const { paciente, contatos, podeEditar } = fichaAberta;
  const caixa = document.querySelector("#ficha-contatos");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", "Quem fala por ele"));
  if (podeEditar && !ligandoContato) {
    topo.appendChild(botaoPequeno("Ligar contato", () => {
      ligandoContato = true;
      mostrarContatos();
    }));
  }
  caixa.appendChild(topo);
  if (ligandoContato) caixa.appendChild(formularioLigarContato(paciente));
  if (!contatos.length && !ligandoContato) {
    caixa.appendChild(criarElemento("p", "ficha__vazio", "Nenhum contato ligado. Use Ligar contato para dizer quem fala por este paciente."));
  }
  const ul = criarElemento("ul", "ficha__itens");
  for (const contato of contatos) {
    const li = criarElemento("li", "ficha__item");
    const link = criarElemento("a", "ficha__contato");
    link.href = `contatos.html#${contato.id}`; // a ficha do contato (telefone, outras conversas)
    link.appendChild(montarAvatar(contato));
    const texto = criarElemento("div", "ficha__item-texto");
    texto.appendChild(criarElemento("strong", "", nomeDoContato(contato)));
    texto.appendChild(criarElemento("span", "contatos__detalhe",
      [contato.parentesco, formatarTelefone(contato.telefone)].filter(Boolean).join(" · ")));
    link.appendChild(texto);
    li.appendChild(link);
    if (podeEditar) {
      const base = `/api/pacientes/${paciente.id}/contatos/${contato.id}`;
      const botoes = criarElemento("div", "ficha__botoes-topo");
      botoes.append(
        botaoPequeno("Mudar ligação", async (b) => {
          const parentesco = await pedirTexto({
            titulo: "Quem é este contato para o paciente?",
            mensagem: "Ex.: filha, esposo, médico, cuidadora.",
            textoBotao: "Salvar",
            inicial: contato.parentesco ?? "",
          });
          if (parentesco != null) acaoNoItem(base, { metodo: "PATCH", corpo: { parentesco }, textoOk: "Ligação salva.", botao: b });
        }),
        botaoPequeno("Desligar", async (b) => {
          const ok = await confirmar({
            titulo: `Desligar ${nomeDoContato(contato)}?`,
            mensagem: "O contato continua no sistema; só deixa de aparecer como alguém que fala por este paciente.",
            textoBotao: "Desligar",
          });
          if (ok) acaoNoItem(base, { metodo: "DELETE", textoOk: "Contato desligado.", botao: b });
        })
      );
      li.appendChild(botoes);
    }
    ul.appendChild(li);
  }
  caixa.appendChild(ul);
}

// Busca um contato (pela lista de Contatos) e liga ao paciente com o parentesco
function formularioLigarContato(paciente) {
  const form = criarElemento("form", "ficha__form");
  const rotuloBusca = criarElemento("label", "ficha__campo");
  rotuloBusca.appendChild(criarElemento("span", "", "Contato (nome ou telefone)"));
  const busca = criarElemento("input", "login__campo");
  busca.type = "search";
  busca.autocomplete = "off";
  rotuloBusca.appendChild(busca);
  const rotuloParentesco = criarElemento("label", "ficha__campo");
  rotuloParentesco.appendChild(criarElemento("span", "", "Quem é para o paciente"));
  const parentesco = criarElemento("input", "login__campo");
  parentesco.placeholder = "filha, esposo, médico...";
  rotuloParentesco.appendChild(parentesco);
  const resultados = criarElemento("ul", "ficha__resultados ficha__campo--cheio");
  const erro = criarElemento("p", "formulario__msg formulario__msg--erro");
  erro.hidden = true;
  const botoes = criarElemento("div", "ficha__botoes");
  const ligar = criarElemento("button", "botao botao--principal", "Ligar");
  ligar.type = "submit";
  ligar.disabled = true;
  const cancelar = criarElemento("button", "botao", "Cancelar");
  cancelar.type = "button";
  cancelar.addEventListener("click", () => {
    ligandoContato = false;
    mostrarContatos();
  });
  botoes.append(ligar, cancelar);
  form.append(rotuloBusca, rotuloParentesco, resultados, erro, botoes);

  let escolhido = null;
  let espera;
  busca.addEventListener("input", () => {
    clearTimeout(espera);
    escolhido = null;
    ligar.disabled = true;
    espera = setTimeout(async () => {
      const termo = busca.value.trim();
      resultados.replaceChildren();
      if (termo.length < 2) return;
      const { itens } = await api(`/api/contatos?busca=${encodeURIComponent(termo)}`);
      for (const contato of itens.slice(0, 6)) {
        const li = criarElemento("li");
        const opcao = criarElemento("button", "ficha__resultado", `${nomeDoContato(contato)} · ${formatarTelefone(contato.telefone)}`);
        opcao.type = "button";
        opcao.addEventListener("click", () => {
          escolhido = contato;
          busca.value = nomeDoContato(contato);
          resultados.replaceChildren();
          ligar.disabled = false;
          parentesco.focus();
        });
        li.appendChild(opcao);
        resultados.appendChild(li);
      }
      if (!itens.length) resultados.appendChild(criarElemento("li", "ficha__vazio", "Nenhum contato com essa busca."));
    }, 300);
  });
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (!escolhido) return;
    try {
      await comProgresso(ligar, () => api(`/api/pacientes/${paciente.id}/contatos`, {
        method: "POST",
        corpo: { contatoId: escolhido.id, parentesco: parentesco.value },
      }), { texto: "Ligando…", textoOk: "Ligado" });
      ligandoContato = false;
      mostrarToast("Contato ligado.");
      await recarregarFicha();
    } catch (e) {
      erro.textContent = e.message;
      erro.hidden = false;
    }
  });
  setTimeout(() => busca.focus(), 0);
  return form;
}

// ============================================================
// PROFISSIONAIS QUE ACOMPANHAM (médicos, enfermeiros, fisioterapeutas...)
// ============================================================
// O cadastro do profissional é UM só (o mesmo médico acompanha vários pacientes):
// aqui a equipe escolhe um que já existe ou cadastra na hora, e diz o papel dele com
// ESTE paciente ("médica responsável", "curativo 3x por semana").
// profissionalEditando: null | "buscar" | "novo" | id do profissional (editando)
let profissionalEditando = null;
let funcoesProfissionais = null; // sugestões do campo Função (carregadas uma vez)

async function carregarFuncoes() {
  if (!funcoesProfissionais) funcoesProfissionais = await api("/api/profissionais/funcoes").catch(() => []);
  return funcoesProfissionais;
}

// "Médico(a) · Geriatria · CRM-CE 1234"
const sobreProfissional = (p) => [p.funcao, p.especialidade, p.registro].filter(Boolean).join(" · ");

// Os campos do cadastro do profissional (+ o papel com este paciente)
function camposDoProfissional(p = {}, funcoes = []) {
  return [
    { nome: "nome", rotulo: "Nome", valor: p.nome, dica: "Dra. Ana Souza" },
    { nome: "funcao", rotulo: "Função", valor: p.funcao, dica: "Médico(a), Enfermeiro(a)...", opcoes: funcoes },
    { nome: "especialidade", rotulo: "Especialidade", valor: p.especialidade, dica: "Geriatria, Cardiologia..." },
    { nome: "registro", rotulo: "Registro (CRM, COREN...)", valor: p.registro, dica: "CRM-CE 12345" },
    { nome: "telefone", rotulo: "Telefone", valor: p.telefone, inputmode: "tel" },
    { nome: "papel", rotulo: "O que faz com este paciente", valor: p.papel, dica: "médica responsável, visita 2x por semana...", largura: "cheia" },
  ];
}

async function mostrarProfissionais() {
  const { paciente, profissionais, podeEditar } = fichaAberta;
  const caixa = document.querySelector("#ficha-profissionais");
  caixa.replaceChildren();
  const topo = criarElemento("div", "ficha__titulo");
  topo.appendChild(criarElemento("h2", "", "Profissionais que acompanham"));
  if (podeEditar && profissionalEditando === null) {
    topo.appendChild(botaoPequeno("Adicionar profissional", () => {
      profissionalEditando = "buscar";
      mostrarProfissionais();
    }));
  }
  caixa.appendChild(topo);
  const base = `/api/pacientes/${paciente.id}/profissionais`;

  if (profissionalEditando === "buscar") caixa.appendChild(formularioBuscarProfissional(paciente));
  if (profissionalEditando === "novo") {
    caixa.appendChild(montarFormulario({
      campos: camposDoProfissional({}, await carregarFuncoes()),
      textoBotao: "Cadastrar e adicionar",
      cancelar: () => {
        profissionalEditando = null;
        mostrarProfissionais();
      },
      salvar: async ({ papel, ...novo }) => {
        await api(base, { method: "POST", corpo: { novo, papel } });
        profissionalEditando = null;
        funcoesProfissionais = null; // pode ter função nova
        mostrarToast("Profissional adicionado.");
        await recarregarFicha();
      },
    }));
  }

  if (!profissionais.length && profissionalEditando === null) {
    caixa.appendChild(criarElemento("p", "ficha__vazio", "Nenhum profissional registrado. Adicione os médicos, enfermeiros e outros que acompanham este paciente."));
  }
  const ul = criarElemento("ul", "ficha__itens");
  for (const pro of profissionais) {
    const li = criarElemento("li", "ficha__item");
    if (profissionalEditando === pro.id) {
      // Editar: os dados do profissional (valem para todos os pacientes dele) + o papel com este
      li.appendChild(criarElemento("p", "ficha__aviso ficha__campo--cheio",
        "Nome, função, registro e telefone mudam em todos os pacientes que este profissional acompanha."));
      li.appendChild(montarFormulario({
        campos: camposDoProfissional(pro, await carregarFuncoes()),
        textoBotao: "Salvar",
        soMudancas: true,
        cancelar: () => {
          profissionalEditando = null;
          mostrarProfissionais();
        },
        salvar: async ({ papel, ...dados }) => {
          if (Object.keys(dados).length) await api(`/api/profissionais/${pro.id}`, { method: "PATCH", corpo: dados });
          if (papel !== undefined) await api(`${base}/${pro.id}`, { method: "PATCH", corpo: { papel } });
          profissionalEditando = null;
          mostrarToast("Salvo.");
          await recarregarFicha();
        },
      }));
      ul.appendChild(li);
      continue;
    }
    // Nome e avatar levam à ficha do profissional (página Profissionais: quem mais ele atende)
    const link = criarElemento("a", "ficha__contato");
    link.href = `profissionais.html#${pro.id}`;
    link.appendChild(montarAvatar({ nome: pro.nome }));
    const texto = criarElemento("div", "ficha__item-texto");
    texto.appendChild(criarElemento("strong", "", pro.nome));
    texto.appendChild(criarElemento("span", "", sobreProfissional(pro)));
    if (pro.papel) texto.appendChild(criarElemento("span", "", `Com este paciente: ${pro.papel}`));
    const contato = [pro.telefone, `desde ${formatarData(pro.desde)}`].filter(Boolean).join(" · ");
    texto.appendChild(criarElemento("span", "contatos__detalhe", contato));
    link.appendChild(texto);
    li.appendChild(link);
    if (podeEditar) {
      const botoes = criarElemento("div", "ficha__botoes-topo");
      botoes.append(
        botaoPequeno("Editar", () => {
          profissionalEditando = pro.id;
          mostrarProfissionais();
        }),
        botaoPequeno("Tirar", async (b) => {
          const ok = await confirmar({
            titulo: `Tirar ${pro.nome} deste paciente?`,
            mensagem: "Use quando ele deixar de acompanhar este paciente. O cadastro do profissional continua para os outros pacientes dele.",
            textoBotao: "Tirar",
          });
          if (ok) acaoNoItem(`${base}/${pro.id}`, { metodo: "DELETE", textoOk: "Profissional tirado da ficha.", botao: b });
        })
      );
      li.appendChild(botoes);
    }
    ul.appendChild(li);
  }
  caixa.appendChild(ul);
}

// Procura um profissional já cadastrado; se não achar, "Cadastrar novo"
function formularioBuscarProfissional(paciente) {
  const form = criarElemento("form", "ficha__form");
  const rotuloBusca = criarElemento("label", "ficha__campo");
  rotuloBusca.appendChild(criarElemento("span", "", "Profissional (nome, função ou registro)"));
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
  const novo = criarElemento("button", "botao", "Cadastrar novo profissional");
  novo.type = "button";
  novo.addEventListener("click", () => {
    profissionalEditando = "novo";
    mostrarProfissionais();
  });
  const cancelar = criarElemento("button", "botao", "Cancelar");
  cancelar.type = "button";
  cancelar.addEventListener("click", () => {
    profissionalEditando = null;
    mostrarProfissionais();
  });
  botoes.append(adicionar, novo, cancelar);
  form.append(rotuloBusca, rotuloPapel, resultados, erro, botoes);

  const jaNaFicha = new Set(fichaAberta.profissionais.map((p) => p.id));
  let escolhido = null;
  let espera;
  async function procurar() {
    const termo = busca.value.trim();
    const { itens: lista } = await api(`/api/profissionais?busca=${encodeURIComponent(termo)}`);
    resultados.replaceChildren();
    for (const pro of lista.filter((p) => !jaNaFicha.has(p.id)).slice(0, 6)) {
      const li = criarElemento("li");
      const acompanha = pro.pacientes ? ` · acompanha ${pro.pacientes} paciente${pro.pacientes > 1 ? "s" : ""}` : "";
      const opcao = criarElemento("button", "ficha__resultado", `${pro.nome} · ${sobreProfissional(pro)}${acompanha}`);
      opcao.type = "button";
      opcao.addEventListener("click", () => {
        escolhido = pro;
        busca.value = pro.nome;
        resultados.replaceChildren();
        adicionar.disabled = false;
        papel.focus();
      });
      li.appendChild(opcao);
      resultados.appendChild(li);
    }
    if (!resultados.children.length) {
      resultados.appendChild(criarElemento("li", "ficha__vazio",
        termo ? "Ninguém com essa busca. Use Cadastrar novo profissional." : "Nenhum profissional cadastrado ainda. Use Cadastrar novo profissional."));
    }
  }
  busca.addEventListener("input", () => {
    clearTimeout(espera);
    escolhido = null;
    adicionar.disabled = true;
    espera = setTimeout(procurar, 300);
  });
  procurar(); // já mostra os cadastrados ao abrir
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (!escolhido) return;
    try {
      await comProgresso(adicionar, () => api(`/api/pacientes/${paciente.id}/profissionais`, {
        method: "POST",
        corpo: { profissionalId: escolhido.id, papel: papel.value },
      }), { texto: "Adicionando…", textoOk: "Adicionado" });
      profissionalEditando = null;
      mostrarToast("Profissional adicionado.");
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
  editandoDados = editandoObservacoes = ligandoContato = false;
  itemEditando = profissionalEditando = null;
  window.scrollTo(0, 0);
  if (ehFicha) carregarFicha(id);
  else if (ehNovo) mostrarNovo();
  else carregarLista();
}
window.addEventListener("hashchange", mostrarTela);

async function iniciar() {
  const eu = await api("/api/eu");
  document.querySelector("#pacientes-setor").textContent = eu.admin
    ? "Todos os pacientes · você edita todos (admin)"
    : "Todos os pacientes · você edita os que conversaram com o seu setor e os cadastrados à mão";
  mostrarTela();
  carregarPlanos().catch(console.error);
}

iniciar().catch((erro) => console.warn(erro.message));
