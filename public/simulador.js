// ============================================================
// simulador.js — o "celular de mentira".
// Aqui os lados são INVERTIDOS em relação ao painel:
// o que o contato (você) escreve fica à direita, como no seu WhatsApp.
// ============================================================
const area = document.querySelector("#sim-mensagens");
const form = document.querySelector("#sim-form");
const campoTexto = document.querySelector("#sim-texto");
const campoTelefone = document.querySelector("#sim-telefone");
const campoNumero = document.querySelector("#sim-numero");

// Preenche o menu "para qual número da clínica" (um por setor)
async function carregarNumeros() {
  const resposta = await fetch("/api/simulador/numeros");
  if (!resposta.ok) return;
  for (const setor of await resposta.json()) {
    const opcao = document.createElement("option");
    opcao.value = setor.id;
    opcao.textContent = setor.nome; // curto: o menu é estreito
    campoNumero.appendChild(opcao);
  }
}

// Mostra a conversa do telefone escolhido, com o número escolhido
// (no celular, cada número da clínica é uma conversa separada)
async function carregar() {
  const telefone = campoTelefone.value;
  const resposta = await fetch(
    `/api/simulador/conversa?telefone=${encodeURIComponent(telefone)}&setorId=${campoNumero.value}`
  );
  if (resposta.status === 401) {
    area.textContent = "Faça login no painel primeiro (http://localhost:3000/login.html).";
    return;
  }
  const mensagens = await resposta.json();

  const estavaNoFim = area.scrollHeight - area.scrollTop - area.clientHeight < 40;
  area.innerHTML = "";
  for (const mensagem of mensagens) {
    const balao = document.createElement("div");
    balao.classList.add("balao");
    // Do ponto de vista do celular: as minhas (CONTATO) à direita
    if (mensagem.remetente === "CONTATO") balao.classList.add("balao--atendente");
    // Foto, áudio, documento (o mesmo desenho do painel: midia.js)
    const anexo = montarAnexo(mensagem);
    if (anexo) {
      balao.appendChild(anexo);
      balao.classList.add("balao--com-anexo");
    }
    if (mensagem.texto || !anexo) {
      const texto = document.createElement("p");
      texto.classList.add("balao__texto");
      texto.textContent = mensagem.texto;
      balao.appendChild(texto);
    }
    area.appendChild(balao);
  }
  if (estavaNoFim) area.scrollTop = area.scrollHeight;
}

form.addEventListener("submit", async function (evento) {
  evento.preventDefault();
  const texto = campoTexto.value.trim();
  if (!texto) return;
  campoTexto.value = "";

  // Mostra "digitando..." enquanto a IA pensa
  const digitando = document.createElement("p");
  digitando.classList.add("simulador__digitando");
  digitando.textContent = "digitando...";
  area.appendChild(digitando);
  area.scrollTop = area.scrollHeight;

  await fetch("/api/simulador/mensagem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telefone: campoTelefone.value,
      nome: document.querySelector("#sim-nome").value,
      setorId: Number(campoNumero.value),
      texto,
    }),
  });
  await carregar();
  area.scrollTop = area.scrollHeight;
});

campoTelefone.addEventListener("change", carregar);

// 📎 O "familiar" manda um arquivo: vai "cru" no corpo; o texto do campo vira a legenda
const entradaArquivo = document.querySelector("#sim-arquivo");
document.querySelector("#sim-anexar").addEventListener("click", () => entradaArquivo.click());
entradaArquivo.addEventListener("change", async () => {
  const arquivo = entradaArquivo.files[0];
  entradaArquivo.value = "";
  if (!arquivo) return;
  const consulta = new URLSearchParams({ telefone: campoTelefone.value, setorId: campoNumero.value });
  await fetch(`/api/simulador/anexo?${consulta}`, {
    method: "POST",
    headers: {
      "Content-Type": arquivo.type || "application/octet-stream",
      "X-Nome-Arquivo": encodeURIComponent(arquivo.name),
      "X-Legenda": encodeURIComponent(campoTexto.value.trim()),
      "X-Nome-Perfil": encodeURIComponent(document.querySelector("#sim-nome").value),
    },
    body: arquivo,
  });
  campoTexto.value = "";
  await carregar();
  area.scrollTop = area.scrollHeight;
});
campoNumero.addEventListener("change", carregar);

// Primeiro os números (o carregar precisa saber qual está escolhido), depois a conversa.
// A cada 2 s busca de novo, para ver as respostas da atendente chegando.
carregarNumeros().then(() => {
  carregar();
  setInterval(carregar, 2000);
});
