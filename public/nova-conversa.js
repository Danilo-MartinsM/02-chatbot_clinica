// ============================================================
// nova-conversa.js — o botão "Nova conversa" do painel (18/12).
//
// A atendente procura a pessoa pelo NOME (nos contatos que já conversaram com a clínica e,
// no modo QR Code, na agenda do celular do setor) ou digita o NÚMERO, escreve a primeira
// mensagem e envia. A conversa nasce em "Atendendo", com ela, sem passar pela IA.
//
// Usa o que o script.js já tem: api(), eu, abrirAtendimento(), mostrarAba(), criarElemento().
// As regras (limite por hora, 24 h da Meta, lista de números) ficam no servidor
// (src/nova-conversa.js); aqui só mostramos o aviso e o erro que ele devolver.
// ============================================================
(() => {
  const janela = document.querySelector("#nova-conversa");
  const form = document.querySelector("#form-nova-conversa");
  const campoPara = document.querySelector("#nova-para");
  const resultados = document.querySelector("#nova-resultados");
  const escolhido = document.querySelector("#nova-escolhido");
  const escolhidoTexto = document.querySelector("#nova-escolhido-texto");
  const blocoNovo = document.querySelector("#nova-novo");
  const campoNome = document.querySelector("#nova-nome");
  const campoPerfil = document.querySelector("#nova-perfil");
  const caixaSetor = document.querySelector("#nova-setor-caixa");
  const campoSetor = document.querySelector("#nova-setor");
  const campoTexto = document.querySelector("#nova-texto");
  const aviso = document.querySelector("#nova-aviso");
  const erro = document.querySelector("#nova-erro");
  const botaoEnviar = document.querySelector("#nova-enviar");

  const PERFIS = { FAMILIAR: "Familiar ou responsável", MEDICO: "Profissional de saúde", PACIENTE: "Paciente" };
  let pessoa = null; // { nome, telefone } escolhida na lista (null = vale o que foi digitado)
  let esperaBusca;
  let ultimaBusca = 0; // ignora respostas atrasadas de uma busca antiga

  // "5585999990000" → "(85) 99999-0000" (só para mostrar; números de fora ficam com "+")
  function telefoneBonito(numero) {
    const n = String(numero ?? "");
    const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(n);
    return br ? `(${br[1]}) ${br[2]}-${br[3]}` : `+${n}`;
  }

  function mostrarErro(texto) {
    erro.textContent = texto;
    erro.hidden = !texto;
  }

  // O aviso embaixo da mensagem muda conforme o WhatsApp ligado
  function textoDoAviso() {
    if (eu?.whatsappProvedor === "web") {
      return "Só envia para números da lista liberada do sistema e que têm WhatsApp. Para proteger o número, cada setor inicia no máximo algumas conversas por hora.";
    }
    return "Pela API oficial do WhatsApp, só dá para iniciar conversa com quem escreveu para a clínica nas últimas 24 horas (para os outros a Meta exige um modelo de mensagem aprovado).";
  }

  function abrir() {
    form.reset();
    pessoa = null;
    mostrarEscolhido();
    fecharResultados();
    mostrarErro("");
    aviso.textContent = textoDoAviso();
    // Quem atende em mais de um setor escolhe por qual número a mensagem sai
    const setores = eu?.setores ?? [];
    caixaSetor.hidden = setores.length < 2;
    campoSetor.replaceChildren(...setores.map((s) => new Option(s.nome, s.id)));
    if (setores.length) campoSetor.value = String(eu.setorId ?? setores[0].id);
    janela.showModal();
    campoPara.focus();
  }

  // ---------- Procurar pelo nome ----------
  function fecharResultados() {
    resultados.hidden = true;
    resultados.replaceChildren();
    campoPara.setAttribute("aria-expanded", "false");
  }

  async function procurar() {
    const texto = campoPara.value.trim();
    const minha = ++ultimaBusca;
    // Só número (ou quase): não precisa procurar, vale o que foi digitado
    if (texto.length < 2 || /^[\d\s()+-]+$/.test(texto) && texto.replace(/\D/g, "").length >= 8) {
      fecharResultados();
      return;
    }
    let lista;
    try {
      lista = await api(`/api/atendimentos/nova/procurar?texto=${encodeURIComponent(texto)}`);
    } catch {
      return; // a busca é só uma ajuda: se falhar, dá para digitar o número
    }
    if (minha !== ultimaBusca) return; // chegou uma busca mais nova antes desta
    resultados.replaceChildren();
    if (!lista.length) {
      resultados.appendChild(criarElemento("li", "nova-resultados__vazio", "Ninguém com esse nome. Digite o número com DDD."));
    }
    for (const r of lista) {
      const item = criarElemento("li", "nova-resultados__item", "");
      item.setAttribute("role", "option");
      item.tabIndex = -1;
      item.appendChild(criarElemento("span", "nova-resultados__nome", r.nome));
      const detalhes = [telefoneBonito(r.telefone)];
      if (r.perfil) detalhes.push(PERFIS[r.perfil]);
      if (r.pacientes) detalhes.push(`paciente: ${r.pacientes}`);
      item.appendChild(criarElemento("span", "nova-resultados__detalhe", detalhes.join(" · ")));
      // De onde veio: dos contatos do sistema ou da agenda do celular
      item.appendChild(criarElemento("span", `nova-resultados__origem nova-resultados__origem--${r.origem}`, r.origem === "celular" ? "agenda do celular" : "contato"));
      item.addEventListener("click", () => escolher(r));
      item.addEventListener("keydown", (evento) => {
        if (evento.key === "Enter" || evento.key === " ") {
          evento.preventDefault();
          escolher(r);
        }
        if (evento.key === "ArrowDown") item.nextElementSibling?.focus();
        if (evento.key === "ArrowUp") (item.previousElementSibling ?? campoPara).focus();
      });
      resultados.appendChild(item);
    }
    resultados.hidden = false;
    campoPara.setAttribute("aria-expanded", "true");
  }

  function escolher(r) {
    pessoa = r;
    fecharResultados();
    mostrarEscolhido();
    campoTexto.focus();
  }

  // Escolheu alguém: troca o campo pela "ficha" escolhida. Contato do sistema já tem nome e
  // perfil (não pede de novo); da agenda do celular, o nome já vem preenchido.
  function mostrarEscolhido() {
    escolhido.hidden = !pessoa;
    campoPara.hidden = Boolean(pessoa);
    blocoNovo.hidden = pessoa?.origem === "sistema";
    if (!pessoa) return;
    escolhidoTexto.textContent = `${pessoa.nome} · ${telefoneBonito(pessoa.telefone)}`;
    if (pessoa.origem === "celular") campoNome.value = pessoa.nome;
  }

  campoPara.addEventListener("input", () => {
    clearTimeout(esperaBusca);
    esperaBusca = setTimeout(procurar, 250); // espera parar de digitar
  });
  campoPara.addEventListener("keydown", (evento) => {
    if (evento.key === "ArrowDown" && !resultados.hidden) {
      evento.preventDefault();
      resultados.querySelector(".nova-resultados__item")?.focus();
    }
  });
  document.querySelector("#nova-trocar").addEventListener("click", () => {
    pessoa = null;
    campoNome.value = "";
    mostrarEscolhido();
    campoPara.focus();
  });

  // ---------- Enviar ----------
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    mostrarErro("");
    const telefone = pessoa?.telefone ?? campoPara.value.trim();
    const texto = campoTexto.value.trim();
    if (!telefone) return mostrarErro("Escolha um contato ou digite o número com DDD.");
    if (!texto) return mostrarErro("Escreva a primeira mensagem.");

    const corpo = {
      telefone,
      texto,
      nome: campoNome.value.trim() || undefined,
      perfil: campoPerfil.value || undefined,
      setorId: Number(campoSetor.value) || undefined,
    };
    let resposta;
    let dados;
    try {
      // comProgresso (ui.js): o botão vira "Enviando…" com a rodinha enquanto espera
      await comProgresso(botaoEnviar, async () => {
        // fetch direto (e não api()): no 409 precisamos do id da conversa que já existe
        resposta = await fetch("/api/atendimentos/nova", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corpo),
        });
        dados = await resposta.json().catch(() => ({}));
        if (resposta.status === 401) window.location.href = "login.html";
        if (!resposta.ok && resposta.status !== 409) throw new Error(dados.erro || "Não foi possível iniciar a conversa.");
      }, { texto: "Enviando…", textoOk: "Enviada" });
    } catch (falha) {
      return mostrarErro(falha.message);
    }

    // Já tinha conversa aberta com o número: abre ela em vez de criar outra
    if (resposta.status === 409) {
      if (!dados.atendimentoId) return mostrarErro(dados.erro + " Ela está com outro setor.");
      janela.close();
      mostrarToast("Já existe uma conversa aberta com este número. Abrimos ela.");
      abrirAtendimento(dados.atendimentoId);
      return;
    }
    janela.close();
    mostrarAba("ABERTAS", "EM_ATENDIMENTO"); // a conversa nova está em "Atendendo"
    abrirAtendimento(dados.id);
    if (dados.statusEntrega === "FALHOU") mostrarToast("Conversa criada, mas a mensagem não saiu. Veja o erro no balão.", "erro");
    else mostrarToast("Conversa iniciada");
  });

  document.querySelector("#nova-cancelar").addEventListener("click", () => janela.close());
  janela.addEventListener("click", (evento) => {
    if (evento.target === janela) janela.close(); // clicar no fundo escuro fecha
  });
  document.querySelector("#botao-nova-conversa").addEventListener("click", abrir);
})();
