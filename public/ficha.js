// ============================================================
// ficha.js — peças usadas pelas DUAS fichas: Contatos (contatos.js) e Pacientes (pacientes.js).
//
// O HTML carrega este arquivo ANTES do contatos.js / pacientes.js. Cada página precisa ter:
//   let fichaAberta        → a resposta do servidor da ficha na tela (com podeEditar e conversas)
//   recarregarFicha()      → busca a ficha de novo e redesenha
// (Arquivos <script> comuns dividem as variáveis de cima: por isso dá para usar daqui.)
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
      // opcoes: sugestões ao digitar (<datalist>), mas dá para escrever outra coisa
      if (campo.opcoes?.length) {
        const lista = document.createElement("datalist");
        lista.id = `opcoes-${campo.nome}-${Math.random().toString(36).slice(2, 8)}`;
        for (const opcao of campo.opcoes) lista.appendChild(new Option(opcao));
        entrada.setAttribute("list", lista.id);
        rotulo.appendChild(lista);
      }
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
    await recarregarFicha();
  } catch (erro) {
    mostrarToast(erro.message, "erro");
  }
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
    // Na ficha do PACIENTE as conversas vêm de vários contatos: diz quem escreveu
    const deQuem = conversa.contato ? ` · ${conversa.contato} escreveu` : "";
    const titulo = criarElemento("strong", "", `${formatarDataHora(conversa.criadoEm)} · ${quem}${deQuem}`);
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
