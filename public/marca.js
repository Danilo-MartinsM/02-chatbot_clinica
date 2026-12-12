// ============================================================
// marca.js — coloca o NOME e o LOGO da clínica nas telas.
//
// Pede ao servidor GET /api/clinica (configurado no .env: CLINICA_NOME, e o arquivo
// public/logo.svg ou public/logo.png) e preenche os lugares marcados no HTML:
//   <span data-clinica-nome>       → recebe o nome
//   <img data-clinica-logo hidden> → recebe o logo (e aparece só se ele existir)
//   <html data-titulo="Métricas">  → o título da aba vira "Métricas · Nome da clínica"
// Usado no login, no painel, na Conta e nas Métricas.
// ============================================================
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

  // O "(●) " do aviso de mensagem nova (script.js) é mantido se já estiver no título
  const titulo = document.documentElement.dataset.titulo;
  if (titulo) {
    const aviso = document.title.startsWith("(●) ") ? "(●) " : "";
    document.title = `${aviso}${titulo} · ${clinica.nome}`;
  }
})();
