// ============================================================
// login.js — a tela de entrar.
// Manda usuário e senha para POST /api/login. Se der certo, o servidor
// grava o cookie de login e nós vamos para o painel (index.html).
//
// Senhas erradas: QUEM CONTA É O SERVIDOR (por IP, guardado no banco — ver src/limite-login.js).
// Esta tela só mostra o que ele responde. Por isso, ao abrir (ou ao atualizar a página),
// ela pergunta ao servidor se este computador está bloqueado e mostra a contagem regressiva.
// ============================================================
const formLogin = document.querySelector("#form-login");
const erro = document.querySelector("#login-erro");
const botaoEntrar = formLogin.querySelector('button[type="submit"]');

function mostrarErro(texto) {
  erro.textContent = texto;
  erro.hidden = false;
}

// ---------- Bloqueio com contagem regressiva ----------
let relogio = null; // o setInterval da contagem (para parar quando acabar)

// liberaEm = data/hora (texto ISO) em que o servidor libera este computador de novo
function mostrarBloqueio(liberaEm) {
  const fim = new Date(liberaEm).getTime();
  botaoEntrar.disabled = true; // não adianta tentar: o servidor recusaria
  clearInterval(relogio);

  function atualizar() {
    const faltam = Math.ceil((fim - Date.now()) / 1000); // segundos
    if (faltam <= 0) {
      // Acabou o tempo: libera o botão e apaga o aviso
      clearInterval(relogio);
      botaoEntrar.disabled = false;
      erro.hidden = true;
      return;
    }
    // Ex.: 754 segundos → "12:34"
    const mm = Math.floor(faltam / 60);
    const ss = String(faltam % 60).padStart(2, "0");
    mostrarErro(`Muitas tentativas erradas neste computador. Tente de novo em ${mm}:${ss}.`);
  }
  atualizar();
  relogio = setInterval(atualizar, 1000);
}

// Ao abrir a página: este computador já está bloqueado?
// (É isso que faz o bloqueio continuar aparecendo depois de atualizar a página.)
async function conferirBloqueio() {
  try {
    const resposta = await fetch("/api/login/situacao");
    const dados = await resposta.json();
    if (dados.bloqueado) mostrarBloqueio(dados.liberaEm);
  } catch {
    // Sem resposta do servidor: deixa a tela normal (o próprio login avisa se der erro)
  }
}
conferirBloqueio();

// ---------- Enviar o formulário ----------
formLogin.addEventListener("submit", async function (evento) {
  evento.preventDefault(); // não recarrega a página (igual à tarefa 2.4)
  erro.hidden = true;

  const resposta = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      usuario: document.querySelector("#usuario").value.trim(),
      senha: document.querySelector("#senha").value,
    }),
  });

  if (resposta.ok) {
    const dados = await resposta.json();
    // Senha provisória (criada pelo admin)? Primeiro troca, depois usa o painel
    window.location.href = dados.precisaTrocarSenha ? "conta.html" : "index.html";
    return;
  }

  const dados = await resposta.json();
  if (resposta.status === 429 && dados.liberaEm) {
    mostrarBloqueio(dados.liberaEm); // bloqueado (agora ou antes): contagem regressiva
  } else if (dados.restantes > 0 && dados.restantes <= 3) {
    // Faltam poucas chances: avisa antes de bloquear
    const chances = dados.restantes === 1 ? "Resta 1 tentativa" : `Restam ${dados.restantes} tentativas`;
    mostrarErro(`${dados.erro} ${chances} antes de este computador ser bloqueado por 15 minutos.`);
  } else {
    mostrarErro(dados.erro); // "Usuário ou senha incorretos."
  }
});
