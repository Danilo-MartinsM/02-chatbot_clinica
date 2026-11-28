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

// Mostra uma mensagem de sucesso (verde) ou erro (vermelho) embaixo de um formulário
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
    mostrarMsg(msg, "Senha trocada! Os logins em outros computadores foram encerrados.");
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
        if (pessoa.ativo && !confirm(`Desativar ${pessoa.nome}? Ela não conseguirá mais entrar.`)) return;
        await acao(() => api(`/api/admin/atendentes/${pessoa.id}`, { method: "PATCH", corpo: { ativo: !pessoa.ativo } }));
      });
      acoes.appendChild(botaoAtivo);

      // Tornar admin / tirar admin
      const botaoAdmin = criarElemento("button", "botao", pessoa.admin ? "Tirar admin" : "Tornar admin");
      botaoAdmin.addEventListener("click", () =>
        acao(() => api(`/api/admin/atendentes/${pessoa.id}`, { method: "PATCH", corpo: { admin: !pessoa.admin } }))
      );
      acoes.appendChild(botaoAdmin);
    }
    // Nova senha provisória (para quem esqueceu)
    const botaoSenha = criarElemento("button", "botao", "Nova senha");
    botaoSenha.addEventListener("click", async () => {
      const senha = prompt(`Senha provisória para ${pessoa.nome} (mínimo 8 caracteres):`);
      if (!senha) return;
      await acao(() => api(`/api/admin/atendentes/${pessoa.id}/senha`, { method: "POST", corpo: { senha } }));
      alert("Senha definida. No próximo acesso ela vai precisar criar uma senha própria.");
    });
    acoes.appendChild(botaoSenha);

    linha.appendChild(acoes);
    corpo.appendChild(linha);
  }
}

// Roda uma ação; se der erro, mostra; depois recarrega a tabela
async function acao(funcao) {
  try {
    await funcao();
  } catch (erro) {
    alert(erro.message);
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
    mostrarMsg(msg, "Conta criada. Passe o usuário e a senha provisória para a pessoa.");
    await carregarAtendentes();
  } catch (erro) {
    mostrarMsg(msg, erro.message, true);
  }
});

// ---------- Começo ----------
async function iniciar() {
  eu = await api("/api/eu");
  document.querySelector("#conta-quem").textContent = `${eu.nome} (${eu.usuario}) · ${eu.setor}`;
  if (eu.precisaTrocarSenha) {
    document.querySelector("#aviso-trocar").hidden = false;
    document.querySelector("#link-voltar").hidden = true; // primeiro troca a senha
  }
  if (eu.admin) {
    document.querySelector("#secao-atendentes").hidden = false;
    await carregarAtendentes();
  }
}

iniciar().catch((erro) => console.warn(erro.message));
