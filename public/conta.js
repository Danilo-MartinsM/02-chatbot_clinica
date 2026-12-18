// ============================================================
// conta.js — página "Configurações".
// Mesmo jeito do painel: pede dados ao servidor (fetch) e desenha.
// ============================================================

// Igual ao api() do script.js: todos os pedidos passam por aqui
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
  const dados = await resposta.json();
  if (!resposta.ok) throw new Error(dados.erro || "Erro no servidor");
  return dados;
}

// Cria um elemento HTML com classe e texto (textContent: seguro, não interpreta HTML)
function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.classList.add(classe);
  elemento.textContent = texto ?? "";
  return elemento;
}

// Mostra um ERRO embaixo do formulário (perto de onde a pessoa está olhando).
// Os SUCESSOS aparecem como toast no canto (mostrarToast, do ui.js).
function mostrarMsg(elemento, texto, ehErro) {
  elemento.textContent = texto;
  elemento.classList.toggle("formulario__msg--erro", Boolean(ehErro)); // toggle(classe, sim/não)
  elemento.hidden = false;
}

let eu = null;
let setores = []; // lista de setores (usada na tabela de setores, no "Novo atendente" e no "Mudar setor")

// ---------- Minha senha ----------
document.querySelector("#form-senha").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#senha-msg");
  const senhaNova = document.querySelector("#senha-nova").value;
  if (senhaNova !== document.querySelector("#senha-repetir").value) {
    return mostrarMsg(msg, "As duas senhas novas não são iguais.", true);
  }
  try {
    await api("/api/minha-senha", {
      method: "POST",
      corpo: { senhaAtual: document.querySelector("#senha-atual").value, senhaNova },
    });
    // Era senha provisória (primeiro acesso)? Vai direto para o painel.
    // O servidor já gravou um login novo para ESTE computador, então a pessoa continua logada.
    // O toast "Senha criada" é mostrado pelo painel (script.js lê este recado do sessionStorage),
    // porque um toast feito aqui sumiria junto com a página.
    if (eu.precisaTrocarSenha) {
      sessionStorage.setItem("toastAoAbrir", "Senha criada");
      window.location.href = "index.html";
      return;
    }
    evento.target.reset(); // limpa os campos
    msg.hidden = true;
    mostrarToast("Senha trocada! Os logins em outros computadores foram encerrados.");
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Páginas das listas longas (contas e registro de acesso) ----------
// Em qual página cada lista está. O servidor manda uma página por vez.
const paginas = { atendentes: 1, registros: 1 };

// Mostra "Página 2 de 3 · 23 contas" e liga/desliga os botões nas pontas.
// "nome" escolhe QUAL lista: os ids no HTML seguem o padrão
//   #paginacao-<nome>, #<nome>-pagina, #<nome>-anterior, #<nome>-proxima
function mostrarPaginacao(nome, { pagina, totalPaginas, total }, singular, plural) {
  paginas[nome] = pagina; // o servidor pode ter corrigido (ex.: pedi a 3, só existem 2)
  document.querySelector(`#${nome}-pagina`).textContent =
    `Página ${pagina} de ${totalPaginas} · ${total} ${total === 1 ? singular : plural}`;
  document.querySelector(`#${nome}-anterior`).disabled = pagina <= 1;
  document.querySelector(`#${nome}-proxima`).disabled = pagina >= totalPaginas;
  // Uma página só? Esconde os botões (só ocupariam espaço)
  document.querySelector(`#paginacao-${nome}`).hidden = totalPaginas <= 1;
}

// Liga os botões Anterior/Próxima de uma lista: mudam a página e chamam "carregar" de novo
function ligarPaginacao(nome, carregar) {
  document.querySelector(`#${nome}-anterior`).addEventListener("click", () => {
    paginas[nome] -= 1;
    carregar();
  });
  document.querySelector(`#${nome}-proxima`).addEventListener("click", () => {
    paginas[nome] += 1;
    carregar();
  });
}

// ---------- Atendentes (admin) ----------
async function carregarAtendentes() {
  // Blocos cinza na tabela enquanto o servidor responde (ui.js → mostrarEsqueleto)
  mostrarEsqueleto(document.querySelector("#tabela-atendentes"), "tabela");
  const resposta = await api(`/api/admin/atendentes?pagina=${paginas.atendentes}`);
  mostrarPaginacao("atendentes", resposta, "conta", "contas");
  const lista = resposta.itens;

  const corpo = document.querySelector("#tabela-atendentes");
  corpo.innerHTML = "";
  terminarEsqueleto(corpo);

  for (const pessoa of lista) {
    const linha = document.createElement("tr");
    if (!pessoa.ativo) linha.classList.add("tabela__linha--inativa");
    linha.appendChild(criarElemento("td", "", pessoa.nome));
    linha.appendChild(criarElemento("td", "", pessoa.usuario));
    // Setor principal + os extras ("Central + Enfermagem")
    linha.appendChild(criarElemento("td", "", [pessoa.setor, ...(pessoa.setoresExtras ?? []).map((x) => x.nome)].join(" + ")));
    linha.appendChild(criarElemento("td", "", pessoa.admin ? "Admin" : "Atendente"));
    let situacao = pessoa.ativo ? "Ativa" : "Desativada";
    if (pessoa.ativo && pessoa.precisaTrocarSenha) situacao += " (senha provisória)";
    linha.appendChild(criarElemento("td", "", situacao));

    // Ações: "Editar" e "Desativar/Reativar" juntos, do mesmo tamanho (alinhados em todas as linhas)
    const celulaAcoes = document.createElement("td");
    const acoes = criarElemento("div", "acoes-conta", "");
    celulaAcoes.appendChild(acoes);
    // Editar: nome, setor, perfil e nova senha provisória, numa janela só (abrirEdicao, abaixo)
    const botaoEditar = criarElemento("button", "botao", "Editar");
    botaoEditar.addEventListener("click", () => abrirEdicao(pessoa));
    acoes.appendChild(botaoEditar);

    if (pessoa.id !== eu.id) {
      // Ativar / desativar
      const botaoAtivo = criarElemento("button", "botao", pessoa.ativo ? "Desativar" : "Reativar");
      if (pessoa.ativo) botaoAtivo.classList.add("botao--perigo"); // vermelho: desativar tira o acesso dela
      botaoAtivo.addEventListener("click", async () => {
        if (pessoa.ativo) {
          const ok = await confirmar({
            titulo: `Desativar ${pessoa.nome}?`,
            mensagem: "Ela não conseguirá mais entrar, e o login aberto agora é encerrado na hora. " +
              "As conversas que ela atendeu continuam no histórico. Dá para reativar depois.",
            textoBotao: "Desativar",
            perigo: true,
          });
          if (!ok) return;
        }
        await acao(
          () => api(`/api/admin/atendentes/${pessoa.id}`, { method: "PATCH", corpo: { ativo: !pessoa.ativo } }),
          pessoa.ativo ? `${pessoa.nome} foi desativada.` : `${pessoa.nome} foi reativada.`
        );
      });
      acoes.appendChild(botaoAtivo);
    } else {
      // A própria conta: ninguém desativa a si mesmo. O texto ocupa o lugar do botão.
      acoes.appendChild(criarElemento("span", "acoes-conta__voce", "é você"));
    }
    linha.appendChild(celulaAcoes);
    corpo.appendChild(linha);
  }
}

ligarPaginacao("atendentes", carregarAtendentes);

// ---------- Janela "Editar conta" ----------
// Junta o que antes eram botões soltos em cada linha (tornar/tirar admin, mudar setor,
// nova senha). Salvar manda só o que MUDOU: PATCH para nome/setor/perfil e, se a senha
// foi preenchida, POST da senha provisória.
const janelaEdicao = document.querySelector("#editar-conta");
const formEdicao = document.querySelector("#form-editar-conta");
const campoEdNome = document.querySelector("#editar-nome");
const campoEdSetor = document.querySelector("#editar-setor");
const campoEdPerfil = document.querySelector("#editar-perfil");
const campoEdSenha = document.querySelector("#editar-senha");
const erroEdicao = document.querySelector("#editar-erro");
let pessoaEmEdicao = null;

function abrirEdicao(pessoa) {
  pessoaEmEdicao = pessoa;
  const ehEu = pessoa.id === eu.id;
  document.querySelector("#editar-titulo").textContent = `Editar ${pessoa.nome}`;
  document.querySelector("#editar-usuario").textContent =
    `Usuário: ${pessoa.usuario} · ${pessoa.ativo ? "Ativa" : "Desativada"}`;
  campoEdNome.value = pessoa.nome;

  // Setores: um <option> para cada (textContent: seguro)
  campoEdSetor.innerHTML = "";
  for (const setor of setores) {
    const opcao = document.createElement("option");
    opcao.value = setor.id;
    opcao.textContent = setor.nome;
    campoEdSetor.appendChild(opcao);
  }
  campoEdSetor.value = pessoa.setorId;
  desenharExtras(new Set((pessoa.setoresExtras ?? []).map((x) => x.id)));
  campoEdPerfil.value = pessoa.admin ? "admin" : "atendente";
  campoEdSenha.value = "";

  // Na própria conta: setor e perfil travados (o servidor também não deixa tirar o próprio admin)
  campoEdSetor.disabled = ehEu;
  campoEdPerfil.disabled = ehEu;
  document.querySelector("#editar-eu-ajuda").hidden = !ehEu;
  erroEdicao.hidden = true;
  mostrarAjudasEdicao();
  janelaEdicao.showModal();
  campoEdNome.focus();
}

// "Também atende em": parece um <select>; ao clicar abre uma lista com uma caixinha por setor
// (menos o principal escolhido no menu "Setor" acima). Dá para marcar vários.
const lugarExtras = document.querySelector("#editar-extras");
const botaoExtras = document.querySelector("#editar-extras-botao");
const textoExtras = document.querySelector("#editar-extras-texto");
const caixasExtras = () => [...lugarExtras.querySelectorAll("input")];
function desenharExtras(marcados) {
  lugarExtras.replaceChildren();
  for (const setor of setores) {
    if (setor.id === Number(campoEdSetor.value)) continue; // o principal não aparece aqui
    const rotulo = document.createElement("label");
    rotulo.className = "multi-select__opcao";
    const caixa = document.createElement("input");
    caixa.type = "checkbox";
    caixa.value = setor.id;
    caixa.checked = marcados.has(setor.id);
    caixa.dataset.nome = setor.nome;
    caixa.addEventListener("change", () => {
      atualizarTextoExtras();
      mostrarAjudasEdicao();
    });
    rotulo.append(caixa, ` ${setor.nome}`);
    lugarExtras.appendChild(rotulo);
  }
  // Só existe um setor? Não há o que escolher: esconde o campo inteiro
  document.querySelector("#editar-extras-caixa").hidden = lugarExtras.children.length === 0;
  botaoExtras.disabled = pessoaEmEdicao.id === eu.id; // na própria conta fica travado
  fecharExtras();
  atualizarTextoExtras();
}
const extrasMarcados = () => caixasExtras().filter((c) => c.checked).map((c) => Number(c.value));

// O texto do "select" resume o que está marcado: "Nenhum outro setor", "Financeiro", "Financeiro, Agenda"...
function atualizarTextoExtras() {
  const nomes = caixasExtras().filter((c) => c.checked).map((c) => c.dataset.nome);
  textoExtras.textContent = nomes.length ? nomes.join(", ") : "Nenhum outro setor";
  botaoExtras.classList.toggle("multi-select__botao--vazio", nomes.length === 0);
}

function abrirExtras() {
  lugarExtras.hidden = false;
  botaoExtras.setAttribute("aria-expanded", "true");
  caixasExtras()[0]?.focus();
}
function fecharExtras() {
  lugarExtras.hidden = true;
  botaoExtras.setAttribute("aria-expanded", "false");
}
botaoExtras.addEventListener("click", () => (lugarExtras.hidden ? abrirExtras() : fecharExtras()));
// Clicou fora da lista (em qualquer outro lugar da janela)? Fecha a lista
janelaEdicao.addEventListener("click", (evento) => {
  if (!lugarExtras.hidden && !evento.target.closest("#editar-extras-caixa")) fecharExtras();
});
// Esc com a lista aberta fecha só a lista, não a janela inteira
janelaEdicao.addEventListener("keydown", (evento) => {
  if (evento.key === "Escape" && !lugarExtras.hidden) {
    evento.preventDefault();
    fecharExtras();
    botaoExtras.focus();
  }
});

// Os setores mudaram (principal ou extras)? Comparando como conjunto (a ordem não importa)
function setoresMudaram() {
  const pessoa = pessoaEmEdicao;
  const antes = new Set([pessoa.setorId, ...(pessoa.setoresExtras ?? []).map((x) => x.id)]);
  const depois = new Set([Number(campoEdSetor.value), ...extrasMarcados()]);
  return Number(campoEdSetor.value) !== pessoa.setorId || antes.size !== depois.size || [...antes].some((id) => !depois.has(id));
}

// As explicações aparecem só quando a pessoa muda o setor ou o perfil
function mostrarAjudasEdicao() {
  const pessoa = pessoaEmEdicao;
  document.querySelector("#editar-setor-ajuda").hidden = !setoresMudaram();
  const virouAdmin = campoEdPerfil.value === "admin";
  const ajudaPerfil = document.querySelector("#editar-perfil-ajuda");
  ajudaPerfil.hidden = virouAdmin === pessoa.admin;
  ajudaPerfil.textContent = virouAdmin
    ? "Como admin, ela poderá criar e desativar contas, redefinir senhas, ver o registro de acesso e apagar dados de contatos."
    : "Ela continua atendendo, mas não gerencia mais contas, respostas, horário e LGPD.";
}
campoEdSetor.addEventListener("change", () => {
  // Trocou o principal: redesenha os extras (o novo principal sai da lista, o antigo entra)
  desenharExtras(new Set(extrasMarcados()));
  mostrarAjudasEdicao();
});
campoEdPerfil.addEventListener("change", mostrarAjudasEdicao);

document.querySelector("#editar-cancelar").addEventListener("click", () => janelaEdicao.close());
// Clicar no fundo escuro fora da caixa também fecha (Esc o <dialog> já fecha sozinho)
janelaEdicao.addEventListener("click", (evento) => {
  if (evento.target === janelaEdicao) janelaEdicao.close();
});

formEdicao.addEventListener("submit", async (evento) => {
  evento.preventDefault(); // não fecha ainda: só fecha se der tudo certo
  const pessoa = pessoaEmEdicao;
  const senha = campoEdSenha.value;
  if (senha && senha.length < 8) {
    erroEdicao.textContent = "A senha provisória precisa ter no mínimo 8 caracteres.";
    erroEdicao.hidden = false;
    return campoEdSenha.focus();
  }

  // Só o que mudou
  const corpo = {};
  const nome = campoEdNome.value.trim();
  if (nome && nome !== pessoa.nome) corpo.nome = nome;
  if (!campoEdSetor.disabled && Number(campoEdSetor.value) !== pessoa.setorId) corpo.setorId = Number(campoEdSetor.value);
  if (!campoEdSetor.disabled && setoresMudaram()) corpo.setoresExtras = extrasMarcados();
  const admin = campoEdPerfil.value === "admin";
  if (!campoEdPerfil.disabled && admin !== pessoa.admin) corpo.admin = admin;

  if (!Object.keys(corpo).length && !senha) {
    janelaEdicao.close(); // nada mudou
    return;
  }

  const botaoSalvar = document.querySelector("#editar-salvar");
  try {
    // Rodinha no "Salvar" enquanto o servidor grava (ui.js → comProgresso)
    await comProgresso(botaoSalvar, async () => {
      if (Object.keys(corpo).length) {
        await api(`/api/admin/atendentes/${pessoa.id}`, { method: "PATCH", corpo });
      }
      if (senha) {
        await api(`/api/admin/atendentes/${pessoa.id}/senha`, { method: "POST", corpo: { senha } });
      }
    }, { texto: "Salvando…", textoOk: "Salvo" });
    janelaEdicao.close();
    mostrarToast(senha
      ? `Alterações salvas. Passe a senha provisória para ${nome || pessoa.nome}.`
      : `Alterações salvas para ${nome || pessoa.nome}.`);
    if ("setorId" in corpo || "setoresExtras" in corpo) await carregarSetores(); // a contagem de atendentes por setor mudou
    await carregarAtendentes();
  } catch (erro) {
    // Ex.: "está com 2 conversas em atendimento" — mostra na própria janela, sem fechar
    erroEdicao.textContent = erro.message;
    erroEdicao.hidden = false;
  }
});

// Roda uma ação, mostra um toast de sucesso ou de erro, e recarrega a tabela
// (na MESMA página: a pessoa continua onde estava)
async function acao(funcao, textoSucesso) {
  try {
    await funcao();
    mostrarToast(textoSucesso);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
  await carregarAtendentes();
}

document.querySelector("#form-nova").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#nova-msg");
  try {
    await api("/api/admin/atendentes", {
      method: "POST",
      corpo: {
        nome: document.querySelector("#nova-nome").value,
        usuario: document.querySelector("#nova-usuario").value,
        senha: document.querySelector("#nova-senha").value,
        admin: document.querySelector("#nova-admin").checked,
        setorId: Number(document.querySelector("#nova-setor").value),
      },
    });
    evento.target.reset();
    document.querySelector("#nova-setor").value = eu.setorId; // o reset volta para o 1º da lista
    await carregarSetores();
    msg.hidden = true;
    mostrarToast("Conta criada. Passe o usuário e a senha provisória para a pessoa.");
    await carregarAtendentes();
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Setores (admin) ----------
const formSetor = document.querySelector("#form-setor");
let setorEmEdicao = null; // null = o formulário está CRIANDO; o setor = está EDITANDO esse setor

// Carrega e desenha a tabela de setores (Configurações → Setores)
async function carregarSetores() {
  // Blocos cinza na tabela enquanto o servidor responde (ui.js → mostrarEsqueleto)
  mostrarEsqueleto(document.querySelector("#tabela-setores"), "tabela", 3);
  setores = await api("/api/admin/setores");

  // Tabela
  const corpo = document.querySelector("#tabela-setores");
  corpo.innerHTML = "";
  terminarEsqueleto(corpo);
  for (const setor of setores) {
    const linha = document.createElement("tr");
    linha.appendChild(criarElemento("td", "", setor.nome));
    linha.appendChild(criarElemento("td", "", setor.telefoneWhatsapp));
    linha.appendChild(criarElemento("td", "", setor.whatsappPhoneNumberId ?? "— (não ligado)"));
    linha.appendChild(criarElemento("td", "", String(setor.atendentesAtivas)));
    linha.appendChild(celulaAvaliacao(setor));
    linha.appendChild(celulaRetorno(setor));
    const acoes = document.createElement("td");
    const editar = criarElemento("button", "botao", "Editar");
    editar.addEventListener("click", () => editarSetor(setor));
    acoes.appendChild(editar);
    linha.appendChild(acoes);
    corpo.appendChild(linha);
  }

  // Menu "Setor" do formulário Novo atendente (mantém o que estava escolhido)
  const menu = document.querySelector("#nova-setor");
  const escolhido = menu.value || String(eu.setorId);
  menu.innerHTML = "";
  for (const setor of setores) {
    const opcao = criarElemento("option", "", setor.nome);
    opcao.value = setor.id;
    menu.appendChild(opcao);
  }
  menu.value = escolhido;
}

// Liga/desliga a avaliação de 1 a 5 do setor. Salva na hora (sem botão "Salvar").
function celulaAvaliacao(setor) {
  const celula = document.createElement("td");
  const rotulo = criarElemento("label", "formulario__check");
  const caixa = document.createElement("input");
  caixa.type = "checkbox";
  caixa.checked = setor.pedirAvaliacao;
  caixa.setAttribute("aria-label", `Pedir nota no setor ${setor.nome}`);
  caixa.addEventListener("change", async () => {
    caixa.disabled = true; // evita dois cliques seguidos
    try {
      await api(`/api/admin/setores/${setor.id}`, { method: "PATCH", corpo: { pedirAvaliacao: caixa.checked } });
      setor.pedirAvaliacao = caixa.checked;
      mostrarToast(
        caixa.checked
          ? `${setor.nome}: o robô vai pedir a nota ao encerrar.`
          : `${setor.nome}: avaliação desligada.`
      );
    } catch (erro) {
      caixa.checked = !caixa.checked; // não salvou: volta como estava
      mostrarToast(erro.message, "erro");
    } finally {
      caixa.disabled = false;
    }
  });
  rotulo.append(caixa, " Pedir nota");
  celula.appendChild(rotulo);
  return celula;
}

// Retorno sem IA: até quantos minutos depois de encerrar. Salva na hora, como a avaliação.
const OPCOES_RETORNO = [0, 5, 10, 15, 30, 60];
function celulaRetorno(setor) {
  const celula = document.createElement("td");
  const menu = document.createElement("select");
  menu.setAttribute("aria-label", `Retorno sem IA no setor ${setor.nome}`);
  // Se alguém gravou um valor fora da lista (pela API), ele aparece também
  const opcoes = OPCOES_RETORNO.includes(setor.minutosRetorno)
    ? OPCOES_RETORNO
    : [...OPCOES_RETORNO, setor.minutosRetorno].sort((a, b) => a - b);
  for (const minutos of opcoes) {
    const opcao = criarElemento("option", "", minutos === 0 ? "Desligado" : `${minutos} min`);
    opcao.value = String(minutos);
    menu.appendChild(opcao);
  }
  menu.value = String(setor.minutosRetorno);
  menu.addEventListener("change", async () => {
    const minutos = Number(menu.value);
    menu.disabled = true;
    try {
      await api(`/api/admin/setores/${setor.id}`, { method: "PATCH", corpo: { minutosRetorno: minutos } });
      setor.minutosRetorno = minutos;
      mostrarToast(
        minutos === 0
          ? `${setor.nome}: retorno desligado (mensagem nova sempre passa pela IA).`
          : `${setor.nome}: até ${minutos} min depois de encerrar, a conversa volta direto para a fila.`
      );
    } catch (erro) {
      menu.value = String(setor.minutosRetorno); // não salvou: volta como estava
      mostrarToast(erro.message, "erro");
    } finally {
      menu.disabled = false;
    }
  });
  celula.appendChild(menu);
  return celula;
}

// Coloca os dados do setor no formulário e troca para o modo "editar"
function editarSetor(setor) {
  setorEmEdicao = setor;
  document.querySelector("#setor-nome").value = setor.nome;
  document.querySelector("#setor-telefone").value = setor.telefoneWhatsapp;
  document.querySelector("#setor-idmeta").value = setor.whatsappPhoneNumberId ?? "";
  document.querySelector("#setor-form-titulo").textContent = `Editar setor: ${setor.nome}`;
  document.querySelector("#setor-botao").textContent = "Salvar alterações";
  document.querySelector("#setor-cancelar").hidden = false;
  document.querySelector("#setor-nome").focus();
}

// Volta o formulário para o modo "criar"
function limparFormSetor() {
  setorEmEdicao = null;
  formSetor.reset();
  document.querySelector("#setor-form-titulo").textContent = "Novo setor";
  document.querySelector("#setor-botao").textContent = "Criar";
  document.querySelector("#setor-cancelar").hidden = true;
  document.querySelector("#setor-msg").hidden = true;
}

document.querySelector("#setor-cancelar").addEventListener("click", limparFormSetor);

formSetor.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#setor-msg");
  const corpo = {
    nome: document.querySelector("#setor-nome").value,
    telefoneWhatsapp: document.querySelector("#setor-telefone").value,
    whatsappPhoneNumberId: document.querySelector("#setor-idmeta").value,
  };
  try {
    // Mesmo formulário, dois pedidos diferentes: PATCH (editar) ou POST (criar)
    if (setorEmEdicao) {
      // Na edição, manda SÓ o que mudou: assim dá para trocar só o nome de um setor
      // que ainda tem um número de teste (que não passaria na validação do número)
      const original = {
        nome: setorEmEdicao.nome,
        telefoneWhatsapp: setorEmEdicao.telefoneWhatsapp,
        whatsappPhoneNumberId: setorEmEdicao.whatsappPhoneNumberId ?? "",
      };
      for (const campo of Object.keys(corpo)) {
        if (corpo[campo].trim() === original[campo]) delete corpo[campo];
      }
      corpo.nome ??= original.nome; // para o aviso de sucesso abaixo (mandar o mesmo nome não muda nada)
      await api(`/api/admin/setores/${setorEmEdicao.id}`, { method: "PATCH", corpo });
      mostrarToast(`Setor ${corpo.nome.trim()} atualizado.`);
    } else {
      await api("/api/admin/setores", { method: "POST", corpo });
      mostrarToast(`Setor ${corpo.nome.trim()} criado. Agora crie a primeira conta dele em Atendentes.`);
    }
    limparFormSetor();
    await Promise.all([carregarSetores(), carregarAtendentes()]); // o nome pode ter mudado nas duas tabelas
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- WhatsApp: conectar os números (admin) ----------
// O servidor diz a situação de cada setor; aqui só desenhamos e ligamos os botões.
// Enquanto algum setor está iniciando ou esperando o QR, perguntamos de novo a cada
// 3 segundos (o QR do WhatsApp troca sozinho a cada ~20 s). Quando está tudo parado,
// a cada 15 s (para notar se alguém desconectou pelo celular).
const NOMES_ESTADOS = {
  DESCONECTADO: "Desconectado",
  INICIANDO: "Iniciando…",
  AGUARDANDO_QR: "Aguardando o QR Code",
  AGUARDANDO_CODIGO: "Aguardando o código",
  CONECTADO: "Conectado",
};
let ultimoWhatsapp = ""; // o último desenho (em texto): só redesenha se algo mudou
let timerWhatsapp = null;

// Seção WhatsApp (só no modo de teste): pergunta a situação de cada setor e redesenha.
// Enquanto algum está ligando ou mostrando QR Code, pergunta de novo a cada 3 s; senão, a cada 15 s.
async function carregarWhatsapp() {
  clearTimeout(timerWhatsapp);
  let dados;
  try {
    dados = await api("/api/admin/whatsapp");
  } catch (erro) {
    timerWhatsapp = setTimeout(carregarWhatsapp, 15000);
    return console.warn(erro.message);
  }
  // Comparar o JSON evita redesenhar a cada 3 s (a imagem do QR "piscaria")
  const textoNovo = JSON.stringify(dados);
  if (textoNovo !== ultimoWhatsapp) {
    ultimoWhatsapp = textoNovo;
    desenharWhatsapp(dados);
  }
  const mudando = dados.setores.some((s) => ["INICIANDO", "AGUARDANDO_QR", "AGUARDANDO_CODIGO"].includes(s.estado));
  if (document.querySelector("#secao-whatsapp").hidden) return; // saiu da seção enquanto esperava
  if (dados.modoWeb) timerWhatsapp = setTimeout(carregarWhatsapp, mudando || !dados.iniciado ? 3000 : 15000);
}

// Desenha um cartão por setor: situação, QR Code (quando há) e os botões Conectar/Desconectar
function desenharWhatsapp({ modoWeb, iniciado, setores: lista }) {
  const aviso = document.querySelector("#whatsapp-aviso");
  aviso.hidden = modoWeb && iniciado;
  aviso.textContent = !modoWeb
    ? "Este servidor usa a API oficial da Meta: os números são ligados no site da Meta (veja o ID da Meta em Setores). Para conectar por QR Code, rode o modo de teste: npm run dev:whatsapp-web (porta 3001)."
    : "O WhatsApp de teste ainda está iniciando no servidor. Aguarde alguns segundos.";

  const grade = document.querySelector("#whatsapp-grade");
  grade.innerHTML = "";
  for (const setor of lista) {
    const cartao = criarElemento("article", "whatsapp-cartao");
    cartao.appendChild(criarElemento("h3", "", setor.nome));

    // Etiqueta colorida com a situação (a cor vem do CSS: whatsapp-estado--CONECTADO etc.)
    const estado = criarElemento("span", "whatsapp-estado", NOMES_ESTADOS[setor.estado] ?? setor.estado);
    estado.classList.add(`whatsapp-estado--${setor.estado}`);
    cartao.appendChild(estado);

    if (setor.estado === "CONECTADO") {
      cartao.appendChild(criarElemento("p", "whatsapp-numero", `Número: +${setor.numero}`));
      // O número conectado é outro? Avisa: o cadastro do setor pode estar desatualizado
      if (setor.numero && setor.numero !== setor.telefoneWhatsapp) {
        cartao.appendChild(
          criarElemento("p", "cartao__ajuda", `Atenção: no cadastro do setor o número é ${setor.telefoneWhatsapp}. Atualize em Setores, se for o caso.`)
        );
      }
    } else {
      cartao.appendChild(criarElemento("p", "cartao__ajuda", `Número do cadastro: ${setor.telefoneWhatsapp}`));
    }

    // A imagem do QR já vem pronta do servidor (data:image/png...)
    if (setor.estado === "AGUARDANDO_QR" && setor.qr) {
      const qr = document.createElement("img");
      qr.className = "whatsapp-qr";
      qr.src = setor.qr;
      qr.alt = `QR Code para conectar o WhatsApp do setor ${setor.nome}`;
      cartao.appendChild(qr);
      cartao.appendChild(criarElemento("p", "cartao__ajuda", "No celular: WhatsApp → Aparelhos conectados → Conectar aparelho."));
    }
    // Conectando pelo número: o código de 8 letras, grande, para digitar no celular
    if (setor.estado === "AGUARDANDO_CODIGO" && setor.codigo) {
      cartao.appendChild(criarElemento("p", "whatsapp-codigo", setor.codigo));
      cartao.appendChild(
        criarElemento("p", "cartao__ajuda", "No celular do chip: WhatsApp → Aparelhos conectados → Conectar aparelho → \"Conectar com número de telefone\" e digite este código.")
      );
    }
    if (setor.erro) cartao.appendChild(criarElemento("p", "whatsapp-erro", setor.erro));

    if (modoWeb && iniciado) {
      const botoes = criarElemento("div", "whatsapp-botoes");
      if (setor.estado === "DESCONECTADO") {
        const conectar = criarElemento("button", "botao", "Conectar com QR Code");
        conectar.classList.add("botao--principal");
        conectar.addEventListener("click", () => conectarWhatsapp(setor, conectar));
        botoes.appendChild(conectar);
        // Outra forma: pelo NÚMERO do chip (o celular recebe um aviso e a pessoa digita um código)
        const telefone = document.createElement("input");
        telefone.className = "whatsapp-telefone";
        telefone.type = "tel";
        telefone.inputMode = "numeric";
        telefone.placeholder = "Número do chip (ex.: 558581234567)";
        telefone.setAttribute("aria-label", `Número do chip do setor ${setor.nome}, com DDI e DDD`);
        telefone.value = setor.telefoneWhatsapp ?? "";
        const comNumero = criarElemento("button", "botao", "Conectar com número");
        comNumero.addEventListener("click", () => conectarWhatsapp(setor, comNumero, telefone.value));
        botoes.append(telefone, comNumero);
      } else {
        // "Cancelar" enquanto espera o QR; "Desconectar" quando já está conectado
        const texto = setor.estado === "CONECTADO" ? "Desconectar" : "Cancelar";
        const desconectar = criarElemento("button", "botao", texto);
        desconectar.classList.add("botao--perigo");
        desconectar.addEventListener("click", () => desconectarWhatsapp(setor, desconectar));
        botoes.appendChild(desconectar);
      }
      cartao.appendChild(botoes);
    }
    grade.appendChild(cartao);
  }
}

// Botão Conectar: pede ao servidor para abrir o WhatsApp do setor (o QR aparece em seguida).
// Com telefone ("Conectar com número"), em vez do QR aparece um código de 8 letras.
async function conectarWhatsapp(setor, botao, telefone) {
  const digitos = String(telefone ?? "").replace(/\D/g, "");
  if (telefone !== undefined && !/^\d{10,15}$/.test(digitos)) {
    return mostrarToast("Digite o número do chip com DDI e DDD, só números (ex.: 558581234567).", "erro");
  }
  botao.disabled = true; // evita clicar duas vezes
  try {
    await api(`/api/admin/whatsapp/${setor.id}/conectar`, {
      method: "POST",
      ...(digitos ? { corpo: { telefone: digitos } } : {}),
    });
    mostrarToast(digitos
      ? `Abrindo o WhatsApp de ${setor.nome}. O código aparece aqui e o celular recebe um aviso.`
      : `Abrindo o WhatsApp de ${setor.nome}. O QR Code aparece em alguns segundos.`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
  await carregarWhatsapp();
}

// Botão Desconectar: confirma antes (o número para de receber no painel até escanear de novo)
async function desconectarWhatsapp(setor, botao) {
  if (setor.estado === "CONECTADO") {
    const ok = await confirmar({
      titulo: `Desconectar o WhatsApp de ${setor.nome}?`,
      mensagem: "O aparelho sai da lista do celular e as mensagens deste número param de chegar no painel até alguém escanear o QR Code de novo.",
      textoBotao: "Desconectar",
      perigo: true,
    });
    if (!ok) return;
  }
  botao.disabled = true;
  try {
    await api(`/api/admin/whatsapp/${setor.id}/desconectar`, { method: "POST" });
    mostrarToast(`WhatsApp de ${setor.nome} desconectado.`);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
  await carregarWhatsapp();
}

// ---------- Etiquetas (admin) ----------
// As cores da paleta: o "valor" é o que o servidor guarda (CORES_ETIQUETA em src/rotas/etiquetas.js)
const CORES_ETIQUETA = [
  { valor: "verde", texto: "Verde" },
  { valor: "azul", texto: "Azul" },
  { valor: "roxo", texto: "Roxo" },
  { valor: "rosa", texto: "Rosa" },
  { valor: "vermelho", texto: "Vermelho" },
  { valor: "laranja", texto: "Laranja" },
  { valor: "amarelo", texto: "Amarelo" },
  { valor: "cinza", texto: "Cinza" },
];

// Uma pílula colorida (o mesmo desenho do painel: classes .etiqueta e .etiqueta--cor do style.css)
function pilulaDeEtiqueta(etiqueta) {
  const pilula = criarElemento("span", "etiqueta", etiqueta.nome);
  pilula.classList.add(`etiqueta--${etiqueta.cor}`);
  return pilula;
}

// Muda a etiqueta (nome ou cor) e redesenha a lista
async function salvarEtiqueta(etiqueta, mudancas, aviso) {
  try {
    await api(`/api/admin/etiquetas/${etiqueta.id}`, { method: "PATCH", corpo: mudancas });
    mostrarToast(aviso);
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
  await carregarEtiquetasAdmin();
}

// Carrega a lista de etiquetas do setor (Configurações → Etiquetas), com Editar e Apagar em cada uma
async function carregarEtiquetasAdmin() {
  // Só as do MEU setor principal (quem atende em vários setores recebe as de todos)
  const lista = (await api("/api/etiquetas")).filter((e) => e.setorId === eu.setorId);
  const ul = document.querySelector("#lista-etiquetas-admin");
  ul.innerHTML = "";
  if (!lista.length) ul.appendChild(criarElemento("li", "", "Nenhuma ainda."));
  for (const etiqueta of lista) {
    const li = criarElemento("li", "lista-simples__item", "");
    li.appendChild(pilulaDeEtiqueta(etiqueta));
    const botoes = criarElemento("div", "lista-simples__botoes", "");

    const renomear = criarElemento("button", "botao", "Renomear");
    renomear.type = "button";
    renomear.addEventListener("click", async () => {
      const nome = await pedirTexto({
        titulo: "Renomear etiqueta",
        mensagem: "O nome novo aparece em todas as conversas que já têm esta etiqueta.",
        textoBotao: "Salvar",
        inicial: etiqueta.nome,
        minimo: 1,
      });
      if (nome) await salvarEtiqueta(etiqueta, { nome }, "Etiqueta renomeada.");
    });

    const mudarCor = criarElemento("button", "botao", "Mudar cor");
    mudarCor.type = "button";
    mudarCor.addEventListener("click", async () => {
      const escolha = await escolherOpcao({
        titulo: `Cor da etiqueta "${etiqueta.nome}"`,
        opcoes: CORES_ETIQUETA.filter((c) => c.valor !== etiqueta.cor),
        textoBotao: "Salvar",
      });
      if (escolha) await salvarEtiqueta(etiqueta, { cor: escolha.opcao }, "Cor trocada.");
    });

    const apagar = criarElemento("button", "botao", "Apagar");
    apagar.type = "button";
    apagar.addEventListener("click", async () => {
      const ok = await confirmar({
        titulo: "Apagar etiqueta?",
        mensagem: `"${etiqueta.nome}" sai de todas as conversas que a têm.`,
        textoBotao: "Apagar",
        perigo: true,
      });
      if (!ok) return;
      try {
        await api(`/api/admin/etiquetas/${etiqueta.id}`, { method: "DELETE" });
        mostrarToast("Etiqueta apagada.");
      } catch (erro) {
        mostrarToast(erro.message, "erro");
      }
      await carregarEtiquetasAdmin();
    });

    botoes.append(renomear, mudarCor, apagar);
    li.appendChild(botoes);
    ul.appendChild(li);
  }
}

// Formulário "nova etiqueta": opções de cor + prévia que muda junto com o nome e a cor
const campoCorEtiqueta = document.querySelector("#etiqueta-cor");
const previaEtiqueta = document.querySelector("#etiqueta-previa");
for (const cor of CORES_ETIQUETA) campoCorEtiqueta.appendChild(new Option(cor.texto, cor.valor));
// Mostra como a etiqueta vai ficar (nome + cor) enquanto o admin escolhe
function atualizarPreviaEtiqueta() {
  previaEtiqueta.className = `etiqueta etiqueta--${campoCorEtiqueta.value}`;
  previaEtiqueta.textContent = document.querySelector("#etiqueta-nome").value.trim() || "Prévia";
}
campoCorEtiqueta.addEventListener("change", atualizarPreviaEtiqueta);
document.querySelector("#etiqueta-nome").addEventListener("input", atualizarPreviaEtiqueta);
atualizarPreviaEtiqueta();

document.querySelector("#form-etiqueta").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#etiqueta-msg");
  try {
    await api("/api/admin/etiquetas", {
      method: "POST",
      corpo: { nome: document.querySelector("#etiqueta-nome").value, cor: campoCorEtiqueta.value },
    });
    evento.target.reset();
    atualizarPreviaEtiqueta();
    msg.hidden = true;
    mostrarToast("Etiqueta criada.");
    await carregarEtiquetasAdmin();
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Respostas rápidas (admin) ----------
async function carregarRespostasAdmin() {
  // Só as do MEU setor principal (quem atende em vários setores recebe as de todos)
  const lista = (await api("/api/respostas-rapidas")).filter((r) => r.setorId === eu.setorId);
  const ul = document.querySelector("#lista-respostas-admin");
  ul.innerHTML = "";
  if (!lista.length) ul.appendChild(criarElemento("li", "", "Nenhuma ainda."));
  for (const resposta of lista) {
    const li = criarElemento("li", "lista-simples__item", "");
    const textos = criarElemento("div", "", "");
    textos.appendChild(criarElemento("strong", "", resposta.titulo));
    textos.appendChild(criarElemento("p", "lista-simples__texto", resposta.texto));
    li.appendChild(textos);
    const apagar = criarElemento("button", "botao", "Apagar");
    apagar.addEventListener("click", async () => {
      const ok = await confirmar({
        titulo: "Apagar resposta rápida?",
        mensagem: `"${resposta.titulo}" deixa de aparecer no botão Respostas do painel.`,
        textoBotao: "Apagar",
        perigo: true,
      });
      if (!ok) return;
      try {
        await api(`/api/admin/respostas-rapidas/${resposta.id}`, { method: "DELETE" });
        mostrarToast("Resposta apagada.");
      } catch (erro) {
        mostrarToast(erro.message, "erro");
      }
      await carregarRespostasAdmin();
    });
    li.appendChild(apagar);
    ul.appendChild(li);
  }
}

document.querySelector("#form-resposta").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#resposta-msg");
  try {
    await api("/api/admin/respostas-rapidas", {
      method: "POST",
      corpo: {
        titulo: document.querySelector("#resposta-titulo").value,
        texto: document.querySelector("#resposta-texto").value,
      },
    });
    evento.target.reset();
    msg.hidden = true;
    mostrarToast("Resposta rápida adicionada.");
    await carregarRespostasAdmin();
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Horário de funcionamento (admin) ----------
const caixasDias = document.querySelectorAll('input[name="dia"]');

// Preenche o formulário de horário de funcionamento com o que está salvo
async function carregarHorario() {
  const h = await api("/api/admin/horario");
  document.querySelector("#horario-inicio").value = h.horarioInicio ?? "";
  document.querySelector("#horario-fim").value = h.horarioFim ?? "";
  const dias = h.diasAtendimento.split(",");
  for (const caixa of caixasDias) caixa.checked = dias.includes(caixa.value);
  const mensagem = document.querySelector("#horario-mensagem");
  mensagem.value = h.mensagemForaHorario ?? "";
  mensagem.placeholder = h.mensagemPadrao; // mostra a padrão como exemplo
}

document.querySelector("#form-horario").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const msg = document.querySelector("#horario-msg");
  // Junta os dias marcados: ["1","2","3"] → "1,2,3"
  const dias = [...caixasDias].filter((c) => c.checked).map((c) => c.value).join(",");
  try {
    await api("/api/admin/horario", {
      method: "PUT",
      corpo: {
        horarioInicio: document.querySelector("#horario-inicio").value,
        horarioFim: document.querySelector("#horario-fim").value,
        diasAtendimento: dias,
        mensagemForaHorario: document.querySelector("#horario-mensagem").value,
      },
    });
    msg.hidden = true;
    mostrarToast("Horário de funcionamento salvo.");
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Registro de acesso (admin) ----------
// Nomes das ações em português claro (o servidor grava com "_")
const NOMES_ACOES = {
  login: "Entrou no sistema",
  abriu_conversa: "Abriu a conversa",
  assumiu: "Assumiu o atendimento",
  devolveu: "Devolveu para a fila",
  encerrou: "Encerrou o atendimento",
  transferiu: "Transferiu a conversa",
  editou_mensagem: "Editou uma mensagem",
  apagou_mensagem: "Apagou uma mensagem para todos",
  encaminhou: "Encaminhou mensagens",
  criou_setor: "Criou setor",
  alterou_setor: "Alterou setor",
  conectou_whatsapp: "Conectou o WhatsApp de um setor",
  desconectou_whatsapp: "Desconectou o WhatsApp de um setor",
  buscou_historico: "Fez uma busca de conversas",
  buscou_contatos: "Fez uma busca de contatos",
  abriu_contato: "Abriu a ficha de um contato",
  editou_contato: "Alterou um contato",
  cadastrou_paciente: "Cadastrou um paciente",
  editou_paciente: "Alterou um paciente",
  conferiu_dados: "Conferiu dados (✓)",
  buscou_pacientes: "Fez uma busca de pacientes",
  abriu_paciente: "Abriu a ficha de um paciente",
  cadastrou_paciente: "Cadastrou um paciente",
  editou_paciente: "Alterou um paciente",
  ligou_contato_paciente: "Ligou um contato a um paciente",
  desligou_contato_paciente: "Desligou um contato de um paciente",
  adicionou_item_paciente: "Adicionou remédio/alergia/cuidado",
  editou_item_paciente: "Alterou remédio/alergia/cuidado",
  suspendeu_item_paciente: "Marcou remédio/cuidado como parado",
  reativou_item_paciente: "Reativou remédio/cuidado",
  aceitou_sugestao_item: "Aceitou sugestão da IA (ficha do paciente)",
  ignorou_sugestao_item: "Ignorou sugestão da IA (ficha do paciente)",
  apagou_item_paciente: "Apagou remédio/alergia/cuidado",
  cadastrou_profissional: "Cadastrou um profissional de saúde",
  editou_profissional: "Alterou um profissional de saúde",
  abriu_profissional: "Abriu a ficha de um profissional de saúde",
  apagou_profissional: "Apagou o cadastro de um profissional de saúde",
  ligou_profissional_paciente: "Adicionou profissional a um paciente",
  desligou_profissional_paciente: "Tirou profissional de um paciente",
  usou_sugestao_ia: "Aceitou uma sugestão da IA",
  ignorou_sugestao_ia: "Ignorou uma sugestão da IA",
  criou_atendente: "Criou conta",
  alterou_atendente: "Alterou conta",
  redefiniu_senha: "Redefiniu senha de outra pessoa",
  trocou_a_propria_senha: "Trocou a própria senha",
  logout: "Saiu do sistema",
  criou_resposta_rapida: "Criou resposta rápida",
  apagou_resposta_rapida: "Apagou resposta rápida",
  alterou_horario: "Alterou o horário",
  exportou_dados_contato: "Exportou dados de um contato (LGPD)",
  apagou_dados_contato: "Apagou dados de um contato (LGPD)",
  limpeza_automatica: "Limpeza automática (prazo de guarda)",
  exportou_metricas: "Baixou planilha de métricas",
  criou_etiqueta: "Criou etiqueta",
  editou_etiqueta: "Alterou etiqueta",
  apagou_etiqueta: "Apagou etiqueta",
};

// Carrega uma página do registro de acesso (LGPD), 20 ações por página
async function carregarRegistros() {
  // Blocos cinza na tabela enquanto o servidor responde (ui.js → mostrarEsqueleto)
  mostrarEsqueleto(document.querySelector("#tabela-registros"), "tabela", 6);
  const resposta = await api(`/api/admin/registros?pagina=${paginas.registros}`);
  mostrarPaginacao("registros", resposta, "ação", "ações");
  const registros = resposta.itens;
  const corpo = document.querySelector("#tabela-registros");
  corpo.innerHTML = "";
  terminarEsqueleto(corpo);
  for (const r of registros) {
    const linha = document.createElement("tr");
    linha.appendChild(criarElemento("td", "", new Date(r.quando).toLocaleString("pt-BR")));
    linha.appendChild(criarElemento("td", "", r.quem));
    linha.appendChild(criarElemento("td", "", NOMES_ACOES[r.acao] ?? r.acao));
    const detalhe = [r.atendimentoId && `atendimento ${r.atendimentoId}`, r.detalhe].filter(Boolean).join(" · ");
    linha.appendChild(criarElemento("td", "", detalhe));
    corpo.appendChild(linha);
  }
}

ligarPaginacao("registros", carregarRegistros);

// ---------- Uma seção por vez (o "#" do endereço diz qual) ----------
// Cada seção é um item do menu lateral (menu.js). Trocar de item só muda o "#",
// então a página NÃO recarrega: o "hashchange" avisa e a gente troca a seção.
// Cada seção carrega os dados ao aparecer (sempre frescos, e só o que está na tela).
const CARREGAR_SECAO = {
  senha: async () => {},
  equipe: async () => {
    await carregarSetores(); // a tabela de contas usa a lista de setores ("Mudar setor", "Novo atendente")
    await carregarAtendentes();
  },
  setores: carregarSetores,
  whatsapp: carregarWhatsapp,
  respostas: carregarRespostasAdmin,
  etiquetas: carregarEtiquetasAdmin,
  horario: carregarHorario,
  privacidade: carregarRegistros,
};

// Endereços antigos (de antes do menu) continuam funcionando
const NOMES_ANTIGOS = { atendentes: "equipe", registros: "privacidade" };

async function mostrarSecao() {
  let nome = location.hash.slice(1); // "#etiquetas" → "etiquetas"
  nome = NOMES_ANTIGOS[nome] ?? nome;
  // Seção que não existe, ou de admin para quem não é admin (ou ainda vai criar a senha): "Minha conta"
  if (!(nome in CARREGAR_SECAO) || (nome !== "senha" && (!eu.admin || eu.precisaTrocarSenha))) nome = "senha";

  let titulo = "Configurações";
  for (const secao of document.querySelectorAll("[data-secao]")) {
    secao.hidden = secao.dataset.secao !== nome;
    if (!secao.hidden) titulo = secao.dataset.tituloSecao;
  }
  // Título no topo da página e na aba do navegador ("Etiquetas · Life Saúde Home Care")
  document.querySelector("#conta-titulo").textContent = titulo;
  document.documentElement.dataset.titulo = titulo;
  mostrarTituloDaPagina(titulo); // marca.js

  // O WhatsApp pergunta a situação dos números de tempos em tempos: só enquanto a seção está aberta
  if (nome !== "whatsapp") clearTimeout(timerWhatsapp);
  window.scrollTo(0, 0);
  await CARREGAR_SECAO[nome]();
}

// ---------- Começo ----------
async function iniciar() {
  eu = await api("/api/eu");
  document.querySelector("#conta-quem").textContent = `${eu.nome} (${eu.usuario}) · ${eu.setor}`;
  if (eu.precisaTrocarSenha) {
    // Primeiro acesso: a página vira só o cartão "Crie sua senha", no meio da tela (ver style.css),
    // sem o menu lateral (primeiro troca a senha)
    document.body.classList.add("conta--primeiro-acesso");
    document.querySelector("#senha-titulo").textContent = "Crie sua senha";
    document.querySelector("#senha-botao").textContent = "Criar senha";
    document.querySelector('label[for="senha-atual"]').textContent = "Senha provisória (a que você recebeu)";
    document.querySelector("#aviso-trocar").hidden = false;
  }
  window.addEventListener("hashchange", () => mostrarSecao().catch((erro) => console.warn(erro.message)));
  await mostrarSecao();
}

iniciar().catch((erro) => console.warn(erro.message));
