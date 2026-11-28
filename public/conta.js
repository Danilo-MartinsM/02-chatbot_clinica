// ============================================================
// conta.js — página "Conta e administração".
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
    evento.target.reset(); // limpa os campos
    document.querySelector("#aviso-trocar").hidden = true;
    msg.hidden = true;
    mostrarToast("Senha trocada! Os logins em outros computadores foram encerrados.");
    // Era senha provisória? Agora pode usar o painel e (se admin) o resto da página
    if (eu.precisaTrocarSenha) setTimeout(() => window.location.reload(), 1200);
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Atendentes (admin) ----------
async function carregarAtendentes() {
  const lista = await api("/api/admin/atendentes");
  const corpo = document.querySelector("#tabela-atendentes");
  corpo.innerHTML = "";

  for (const pessoa of lista) {
    const linha = document.createElement("tr");
    if (!pessoa.ativo) linha.classList.add("tabela__linha--inativa");
    linha.appendChild(criarElemento("td", "", pessoa.nome));
    linha.appendChild(criarElemento("td", "", pessoa.usuario));
    linha.appendChild(criarElemento("td", "", pessoa.admin ? "Admin" : "Atendente"));
    let situacao = pessoa.ativo ? "Ativa" : "Desativada";
    if (pessoa.ativo && pessoa.precisaTrocarSenha) situacao += " (senha provisória)";
    linha.appendChild(criarElemento("td", "", situacao));

    const acoes = document.createElement("td");
    if (pessoa.id !== eu.id) {
      // Ativar / desativar
      const botaoAtivo = criarElemento("button", "botao", pessoa.ativo ? "Desativar" : "Reativar");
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

      // Tornar admin / tirar admin
      const botaoAdmin = criarElemento("button", "botao", pessoa.admin ? "Tirar admin" : "Tornar admin");
      botaoAdmin.addEventListener("click", async () => {
        const ok = await confirmar({
          titulo: pessoa.admin ? `Tirar o acesso de admin de ${pessoa.nome}?` : `Tornar ${pessoa.nome} admin?`,
          mensagem: pessoa.admin
            ? "Ela continua atendendo, mas não gerencia mais contas, respostas, horário e LGPD."
            : "Ela poderá criar e desativar contas, redefinir senhas, ver o registro de acesso e apagar dados de contatos.",
          textoBotao: pessoa.admin ? "Tirar admin" : "Tornar admin",
        });
        if (!ok) return;
        await acao(
          () => api(`/api/admin/atendentes/${pessoa.id}`, { method: "PATCH", corpo: { admin: !pessoa.admin } }),
          pessoa.admin ? `${pessoa.nome} não é mais admin.` : `${pessoa.nome} agora é admin.`
        );
      });
      acoes.appendChild(botaoAdmin);
    }
    // Nova senha provisória (para quem esqueceu)
    const botaoSenha = criarElemento("button", "botao", "Nova senha");
    botaoSenha.addEventListener("click", async () => {
      const senha = await pedirTexto({
        titulo: `Nova senha provisória para ${pessoa.nome}`,
        mensagem: "Passe esta senha para ela. No próximo acesso, ela vai precisar criar uma senha própria. " +
          "O login aberto agora é encerrado.",
        tipo: "password",
        placeholder: "Mínimo 8 caracteres",
        minimo: 8,
        textoBotao: "Definir senha",
      });
      if (!senha) return;
      await acao(
        () => api(`/api/admin/atendentes/${pessoa.id}/senha`, { method: "POST", corpo: { senha } }),
        `Senha provisória definida para ${pessoa.nome}.`
      );
    });
    acoes.appendChild(botaoSenha);

    linha.appendChild(acoes);
    corpo.appendChild(linha);
  }
}

// Roda uma ação, mostra um toast de sucesso ou de erro, e recarrega a tabela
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
      },
    });
    evento.target.reset();
    msg.hidden = true;
    mostrarToast("Conta criada. Passe o usuário e a senha provisória para a pessoa.");
    await carregarAtendentes();
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Respostas rápidas (admin) ----------
async function carregarRespostasAdmin() {
  const lista = await api("/api/respostas-rapidas");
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
  transferiu: "Transferiu para outro setor",
  buscou_historico: "Buscou no histórico",
  criou_atendente: "Criou conta",
  alterou_atendente: "Alterou conta",
  redefiniu_senha: "Redefiniu senha de outra pessoa",
  trocou_a_propria_senha: "Trocou a própria senha",
  criou_resposta_rapida: "Criou resposta rápida",
  apagou_resposta_rapida: "Apagou resposta rápida",
  alterou_horario: "Alterou o horário",
  exportou_dados_contato: "Exportou dados de um contato (LGPD)",
  apagou_dados_contato: "Apagou dados de um contato (LGPD)",
  limpeza_automatica: "Limpeza automática (prazo de guarda)",
};

async function carregarRegistros() {
  const registros = await api("/api/admin/registros");
  const corpo = document.querySelector("#tabela-registros");
  corpo.innerHTML = "";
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

// ---------- Começo ----------
async function iniciar() {
  eu = await api("/api/eu");
  document.querySelector("#conta-quem").textContent = `${eu.nome} (${eu.usuario}) · ${eu.setor}`;
  if (eu.precisaTrocarSenha) {
    document.querySelector("#aviso-trocar").hidden = false;
    document.querySelector("#link-voltar").hidden = true; // primeiro troca a senha
  }
  if (eu.admin && !eu.precisaTrocarSenha) {
    for (const id of ["#secao-atendentes", "#secao-respostas", "#secao-horario", "#secao-registros"]) {
      document.querySelector(id).hidden = false;
    }
    await Promise.all([carregarAtendentes(), carregarRespostasAdmin(), carregarHorario(), carregarRegistros()]);
  }
}

iniciar().catch((erro) => console.warn(erro.message));
