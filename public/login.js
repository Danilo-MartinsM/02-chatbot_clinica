// ============================================================
// login.js — a tela de entrar.
// Manda usuário e senha para POST /api/login. Se der certo, o servidor
// grava o cookie de login e nós vamos para o painel (index.html).
// ============================================================
const formLogin = document.querySelector("#form-login");
const erro = document.querySelector("#login-erro");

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
  } else {
    const dados = await resposta.json();
    erro.textContent = dados.erro; // "Usuário ou senha incorretos."
    erro.hidden = false;
  }
});
