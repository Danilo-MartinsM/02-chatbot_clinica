// ============================================================
// marca.js — coloca o NOME e o LOGO da clínica nas telas.
//
// Pede ao servidor GET /api/clinica (configurado no .env: CLINICA_NOME, e o arquivo
// public/logo.svg ou public/logo.png) e preenche os lugares marcados no HTML:
//   <span data-clinica-nome>       → recebe o nome
//   <img data-clinica-logo hidden> → recebe o logo (e aparece só se ele existir)
//   <html data-titulo="Métricas">  → o título da aba vira "Métricas · Nome da clínica"
//   <html data-titulo="">          → só o nome da clínica (o painel: "(3) Life Saúde Home Care")
// Usado no login, no painel, nas Configurações e nas Métricas.
//
// Também cuida do NÚMERO no começo do título, como o WhatsApp Web: "(3) Life Saúde Home Care"
// = 3 conversas com mensagens não lidas. Quem sabe o número é o painel (script.js), que chama
// mostrarNumeroNoTitulo(n). O número fica guardado aqui porque o nome da clínica pode chegar
// DEPOIS do número (os dois pedidos ao servidor correm juntos): quem chegar por último
// redesenha o título com as duas partes.
// ============================================================
let numeroNoTitulo = 0; // conversas com não lidas (0 = sem número)
let tituloBase = document.title; // até o servidor responder, fica o <title> do HTML

// Escreve o título da aba: "(3) Nome da Clínica" (ou "(99+)" quando passa de 99)
function desenharTitulo() {
  const numero = numeroNoTitulo > 99 ? "99+" : String(numeroNoTitulo);
  document.title = (numeroNoTitulo > 0 ? `(${numero}) ` : "") + tituloBase;
}

// Chamado pelo painel sempre que a contagem chega (no começo e a cada atualização em tempo real)
function mostrarNumeroNoTitulo(numero) {
  numeroNoTitulo = numero;
  desenharTitulo();
}

// Troca o nome da página na aba do navegador (ex.: as seções das Configurações)
let nomeDaClinica = null; // fica sabendo quando o servidor responder
function mostrarTituloDaPagina(titulo) {
  if (!nomeDaClinica) return; // ainda carregando: o código lá embaixo usa o data-titulo
  tituloBase = titulo ? `${titulo} · ${nomeDaClinica}` : nomeDaClinica;
  desenharTitulo();
}

(async function () {
  let clinica = { nome: "Atendimento", logo: null }; // o mesmo padrão do servidor
  try {
    const resposta = await fetch("/api/clinica");
    if (resposta.ok) clinica = await resposta.json();
  } catch {
    // servidor fora do ar: fica o nome padrão
  }

  for (const lugar of document.querySelectorAll("[data-clinica-nome]")) lugar.textContent = clinica.nome;

  for (const img of document.querySelectorAll("[data-clinica-logo]")) {
    if (!clinica.logo) continue; // sem logo: fica escondido e só o nome aparece
    img.src = clinica.logo;
    img.alt = `Logo de ${clinica.nome}`;
    img.hidden = false;
  }

  // data-titulo="" (vazio) = só o nome da clínica; sem data-titulo = não mexe no título
  nomeDaClinica = clinica.nome;
  const titulo = document.documentElement.dataset.titulo;
  if (titulo !== undefined) {
    tituloBase = titulo ? `${titulo} · ${clinica.nome}` : clinica.nome;
    desenharTitulo();
  }
})();
