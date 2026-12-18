// ============================================================
// menu.js — o MENU LATERAL que aparece em todas as páginas do painel
// (Conversas, Contatos, Pacientes, Profissionais, Grupos, Métricas e Configurações).
//
// Fechado: uma faixa fina só com os ícones (passe o mouse para ver o nome).
// Aberto (botão ☰): ícone + nome de cada página.
// A escolha aberto/fechado fica guardada no navegador (localStorage "menuAberto")
// e o tema.js já aplica antes da página aparecer, para o menu não "pular".
// No celular (menos de 900 px) o menu some e vira uma gaveta que abre por cima,
// pelo ☰ que este arquivo coloca no topo da página.
//
// Por que um arquivo só? Assim o menu é escrito UMA vez: para mudar um item,
// mude a lista ITENS abaixo e todas as páginas mudam juntas.
//
// Ordem dos <script>: este arquivo vem ANTES do script.js, do conta.js e do tema.js
// terminar de montar a página, porque eles procuram os botões que nascem aqui
// (#botao-som, #botao-avisos, #botao-tema, #botao-atalhos).
// ============================================================

(function () {
  // ---------- Os desenhos dos ícones (SVG = vetor, sem arquivo de imagem) ----------
  const ICONES = {
    menu: "M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z",
    conversas: "M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm0 14H5.17L4 17.17V4h16v12z",
    metricas: "M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z",
    grupos: "M12 12.75c1.63 0 3.07.39 4.24.9 1.08.48 1.76 1.56 1.76 2.73V18H6v-1.61c0-1.18.68-2.26 1.76-2.73 1.17-.52 2.61-.91 4.24-.91zM4 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm1.13 1.1c-.37-.06-.74-.1-1.13-.1-.99 0-1.93.21-2.78.58A2.01 2.01 0 0 0 0 16.43V18h4.5v-1.61c0-.83.23-1.61.63-2.29zM20 13c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm4 3.43c0-.81-.48-1.53-1.22-1.85A6.95 6.95 0 0 0 20 14c-.39 0-.76.04-1.13.1.4.68.63 1.46.63 2.29V18H24v-1.57zM12 6c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3z",
    contatos: "M20 0H4v2h16V0zM4 24h16v-2H4v2zM20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 2.75c1.24 0 2.25 1.01 2.25 2.25s-1.01 2.25-2.25 2.25S9.75 10.24 9.75 9 10.76 6.75 12 6.75zM17 17H7v-1.5c0-1.67 3.33-2.5 5-2.5s5 .83 5 2.5V17z",
    respostas: "M11 21h-1l1-7H7.5c-.88 0-.33-.75-.31-.78C8.48 10.94 10.42 7.54 13.01 3h1l-1 7h3.51c.4 0 .62.19.4.66C12.97 17.55 11 21 11 21z",
    etiquetas: "M17.63 5.84A2 2 0 0 0 16 5L5 5.01A2 2 0 0 0 3 7v10a2 2 0 0 0 2 1.99L16 19a2 2 0 0 0 1.63-.84L22 12l-4.37-6.16zM16 17H5V7h11l3.55 5L16 17z",
    horario: "M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z",
    equipe: "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z",
    setores: "M12 7V3H2v18h20V7H12zM6 19H4v-2h2v2zm0-4H4v-2h2v2zm0-4H4V9h2v2zm0-4H4V5h2v2zm4 12H8v-2h2v2zm0-4H8v-2h2v2zm0-4H8V9h2v2zm0-4H8V5h2v2zm10 12h-8v-2h2v-2h-2v-2h2v-2h-2V9h8v10zm-2-8h-2v2h2v-2zm0 4h-2v2h2v-2z",
    whatsapp: "M17 1.01 7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14z",
    privacidade: "M12 1 3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z",
    simulador: "M19.8 18.4 14 10.67V6.5l1.35-1.69c.26-.33.03-.81-.39-.81H9.04c-.42 0-.65.48-.39.81L10 6.5v4.17L4.2 18.4c-.49.66-.02 1.6.8 1.6h14c.82 0 1.29-.94.8-1.6z",
    atalhos: "M20 5H4c-1.1 0-1.99.9-1.99 2L2 17c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z",
    som: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
    avisos: "M12 22c1.1 0 2-.9 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z",
    preferencias: "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z",
    // pacientes: prancheta com cruz (ficha de saúde)
    pacientes: "M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm4 12h-3v3h-2v-3H8v-2h3v-3h2v3h3v2z",
    // profissionais: crachá (médicos, enfermeiros...)
    profissionais: "M20 7h-5V4c0-1.1-.9-2-2-2h-2c-1.1 0-2 .9-2 2v3H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2zM9 12c.83 0 1.5.67 1.5 1.5S9.83 15 9 15s-1.5-.67-1.5-1.5S8.17 12 9 12zm3 6H6v-.75c0-1 2-1.5 3-1.5s3 .5 3 1.5V18zm1-9h-2V4h2v5zm5 7.5h-4V15h4v1.5zm0-3h-4V12h4v1.5z",
    tema: "M12 22c5.52 0 10-4.48 10-10S17.52 2 12 2 2 6.48 2 12s4.48 10 10 10zm1-17.93c3.94.49 7 3.85 7 7.93s-3.05 7.44-7 7.93V4.07z",
    conta: "M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z",
    sair: "M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z",
  };

  // ---------- Os itens do menu ----------
  // grupo: o título que aparece acima (só com o menu aberto).
  // admin: true = só administradores veem (o servidor também confere: esconder é só conforto).
  // href: a página. As seções de Configurações são a MESMA página (conta.html) com um "#" diferente.
  const ITENS = [
    { grupo: "Atendimento" },
    { icone: "conversas", nome: "Conversas", href: "index.html" },
    { icone: "contatos", nome: "Contatos", href: "contatos.html" },
    { icone: "pacientes", nome: "Pacientes", href: "pacientes.html" }, // ficha do paciente: remédios, alergias, cuidados
    { icone: "profissionais", nome: "Profissionais", href: "profissionais.html" }, // médicos, enfermeiros... e quem atendem
    { icone: "grupos", nome: "Grupos", href: "grupos.html" }, // grupos do WhatsApp (a IA não participa)
    { icone: "metricas", nome: "Métricas", href: "metricas.html" },

    { grupo: "Configurar atendimento", admin: true },
    { icone: "respostas", nome: "Respostas rápidas", href: "conta.html#respostas", admin: true },
    { icone: "etiquetas", nome: "Etiquetas", href: "conta.html#etiquetas", admin: true },
    { icone: "horario", nome: "Horário", href: "conta.html#horario", admin: true },

    { grupo: "Administração", admin: true },
    { icone: "equipe", nome: "Equipe", href: "conta.html#equipe", admin: true },
    { icone: "setores", nome: "Setores", href: "conta.html#setores", admin: true },
    { icone: "whatsapp", nome: "WhatsApp", href: "conta.html#whatsapp", admin: true },
    { icone: "privacidade", nome: "Privacidade (LGPD)", href: "conta.html#privacidade", admin: true },
  ];

  // Qual página está aberta? (para pintar o item dela). "/" também é o painel.
  const arquivo = location.pathname.split("/").pop() || "index.html";
  const ehPainel = arquivo === "index.html";

  // Cria um <svg> com o desenho pedido (aria-hidden: o leitor de tela lê só o nome)
  function icone(nome) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("menu__icone");
    const caminho = document.createElementNS("http://www.w3.org/2000/svg", "path");
    caminho.setAttribute("d", ICONES[nome]);
    svg.appendChild(caminho);
    return svg;
  }

  // Um item: <a> (vai para outra página) ou <button> (faz uma ação aqui mesmo)
  function criarItem({ icone: nomeIcone, nome, href, id, admin }) {
    const item = document.createElement(href ? "a" : "button");
    item.className = "menu__item";
    if (href) item.href = href;
    else item.type = "button";
    if (id) item.id = id;
    if (admin) {
      item.dataset.soAdmin = "";
      item.hidden = true; // aparece quando o /api/eu disser que é admin
    }
    item.appendChild(icone(nomeIcone));
    const rotulo = document.createElement("span");
    rotulo.className = "menu__rotulo"; // o script.js e o tema.js escrevem aqui ("Som: ligado"...)
    rotulo.textContent = nome;
    item.appendChild(rotulo);
    return item;
  }

  // ---------- Monta o menu ----------
  const menu = document.createElement("nav");
  menu.className = "menu";
  menu.id = "menu-lateral";
  menu.setAttribute("aria-label", "Menu principal");

  // Topo: o ☰ e a palavra "Menu" (o nome e o logo da clínica já ficam no topo de cada página)
  const topo = document.createElement("div");
  topo.className = "menu__topo";
  const botaoMenu = document.createElement("button");
  botaoMenu.type = "button";
  botaoMenu.className = "menu__hamburguer";
  botaoMenu.setAttribute("aria-controls", "menu-lateral");
  botaoMenu.appendChild(icone("menu"));
  const marca = document.createElement("span");
  marca.className = "menu__marca";
  marca.textContent = "Menu";
  topo.append(botaoMenu, marca);

  // Meio: as páginas (rola sozinho se a tela for baixa)
  const meio = document.createElement("div");
  meio.className = "menu__meio";
  for (const item of ITENS) {
    if (item.grupo) {
      const titulo = document.createElement("p");
      titulo.className = "menu__grupo";
      titulo.textContent = item.grupo;
      if (item.admin) {
        titulo.dataset.soAdmin = "";
        titulo.hidden = true;
      }
      meio.appendChild(titulo);
    } else {
      meio.appendChild(criarItem(item));
    }
  }

  // Rodapé: preferências e a conta de quem entrou
  const rodape = document.createElement("div");
  rodape.className = "menu__rodape";
  const simulador = criarItem({ icone: "simulador", nome: "Simulador", href: "simulador.html", admin: true });
  simulador.target = "_blank"; // abre numa aba nova: é o "celular" do paciente
  simulador.rel = "noopener";
  simulador.dataset.simulador = "";
  rodape.appendChild(simulador);
  // Preferências: um item só que abre uma caixinha com Som, Avisos, Tema e Atalhos
  // (um embaixo do outro no menu, eles não cabiam em telas de notebook).
  const botaoPreferencias = criarItem({ icone: "preferencias", nome: "Preferências" });
  botaoPreferencias.setAttribute("aria-haspopup", "true");
  botaoPreferencias.setAttribute("aria-expanded", "false");
  botaoPreferencias.setAttribute("aria-controls", "menu-preferencias");
  rodape.appendChild(botaoPreferencias);

  const preferencias = document.createElement("div");
  preferencias.className = "menu__caixa";
  preferencias.id = "menu-preferencias";
  preferencias.setAttribute("role", "group");
  preferencias.setAttribute("aria-label", "Preferências");
  preferencias.hidden = true;
  // Som, avisos e atalhos só existem no painel de conversas (quem cuida deles é o script.js/atalhos.js)
  if (ehPainel) {
    preferencias.appendChild(criarItem({ icone: "som", nome: "Som: ligado", id: "botao-som" }));
    const avisos = criarItem({ icone: "avisos", nome: "Avisos: desligados", id: "botao-avisos" });
    avisos.hidden = true; // o script.js mostra se o navegador tiver notificações
    preferencias.appendChild(avisos);
  }
  preferencias.appendChild(criarItem({ icone: "tema", nome: "Tema: automático", id: "botao-tema" }));
  if (ehPainel) preferencias.appendChild(criarItem({ icone: "atalhos", nome: "Atalhos de teclado", id: "botao-atalhos" }));

  const minhaConta = criarItem({ icone: "conta", nome: "Minha conta", href: "conta.html#senha" });
  rodape.appendChild(minhaConta);
  const sair = criarItem({ icone: "sair", nome: "Sair", id: "botao-sair" });
  rodape.appendChild(sair);

  menu.append(topo, meio, rodape);

  // Fundo escuro atrás da gaveta (só no celular): clicar fora fecha
  const fundo = document.createElement("div");
  fundo.className = "menu__fundo";
  document.body.prepend(menu, fundo);

  // Dicas (com o menu fechado): um balãozinho com o nome, ao lado do ícone
  const dica = document.createElement("div");
  dica.className = "menu__dica";
  dica.setAttribute("aria-hidden", "true"); // o leitor de tela já lê o nome do próprio item
  dica.hidden = true;
  document.body.appendChild(dica);
  document.body.appendChild(preferencias); // fora do menu, que corta o que passa da borda

  // ---------- Item da página atual: destacado ----------
  // Nas Configurações o "#" diz a seção; sem "#", é "Minha conta".
  function marcarAtual() {
    const atual = arquivo === "conta.html" ? `conta.html${location.hash || "#senha"}` : arquivo;
    for (const item of menu.querySelectorAll("a.menu__item")) {
      const ehEste = item.getAttribute("href") === atual;
      item.classList.toggle("menu__item--atual", ehEste);
      if (ehEste) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
  }
  marcarAtual();
  window.addEventListener("hashchange", marcarAtual);

  // ---------- Abrir e fechar ----------
  const celular = window.matchMedia("(max-width: 899px)");

  function menuAberto() {
    return celular.matches
      ? document.body.classList.contains("menu--gaveta-aberta")
      : document.documentElement.dataset.menu === "aberto";
  }

  // Escreve no ☰ o que ele vai fazer (para o leitor de tela e o "title" do mouse)
  function atualizarBotao() {
    const aberto = menuAberto();
    botaoMenu.setAttribute("aria-expanded", String(aberto));
    botaoMenu.setAttribute("aria-label", aberto ? "Fechar o menu" : "Abrir o menu");
    botaoMenu.title = aberto ? "Fechar o menu" : "Abrir o menu (ver os nomes)";
  }

  function alternar() {
    if (celular.matches) {
      document.body.classList.toggle("menu--gaveta-aberta");
    } else {
      const abrir = document.documentElement.dataset.menu !== "aberto";
      document.documentElement.dataset.menu = abrir ? "aberto" : "fechado";
      try {
        localStorage.setItem("menuAberto", abrir ? "sim" : "nao");
      } catch {
        // sem localStorage: vale só até recarregar
      }
      // A largura da página mudou: o painel reconfere a divisória lista × conversa
      // (depois da animação, que dura 0,2 s)
      setTimeout(() => window.dispatchEvent(new Event("resize")), 220);
    }
    dica.hidden = true;
    fecharPreferencias();
    atualizarBotao();
  }
  botaoMenu.addEventListener("click", alternar);

  // No celular, o ☰ fica no topo da página (a faixa do menu não aparece lá)
  const topoDaPagina = document.querySelector(".lateral__topo, .conta__topo");
  if (topoDaPagina) {
    const abrirCelular = document.createElement("button");
    abrirCelular.type = "button";
    abrirCelular.className = "menu__abrir-celular";
    abrirCelular.setAttribute("aria-label", "Abrir o menu");
    abrirCelular.setAttribute("aria-controls", "menu-lateral");
    abrirCelular.appendChild(icone("menu"));
    abrirCelular.addEventListener("click", alternar);
    topoDaPagina.prepend(abrirCelular);
  }

  // Fechar a gaveta do celular: clique no fundo, Esc, ou ao escolher um item
  function fecharGaveta() {
    if (!document.body.classList.contains("menu--gaveta-aberta")) return;
    document.body.classList.remove("menu--gaveta-aberta");
    fecharPreferencias();
    atualizarBotao();
  }
  fundo.addEventListener("click", fecharGaveta);
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") fecharGaveta();
  });
  meio.addEventListener("click", (evento) => {
    if (evento.target.closest("a")) fecharGaveta(); // ex.: trocar de seção nas Configurações
  });
  // Girou o celular / aumentou a janela: a gaveta não fica presa aberta
  celular.addEventListener("change", () => {
    document.body.classList.remove("menu--gaveta-aberta");
    atualizarBotao();
  });
  atualizarBotao();

  // ---------- Dicas com o menu fechado (mouse em cima ou foco pelo teclado) ----------
  function mostrarDica(evento) {
    const item = evento.target.closest(".menu__item, .menu__hamburguer");
    if (!item || menuAberto() || celular.matches) return;
    const texto = item.classList.contains("menu__hamburguer")
      ? "Abrir o menu"
      : item.dataset.dica || item.querySelector(".menu__rotulo").textContent; // "Som: ligado" muda: lê o texto de agora
    const caixa = item.getBoundingClientRect();
    dica.textContent = texto;
    dica.style.top = `${caixa.top + caixa.height / 2}px`; // style pelo JS é permitido pela CSP
    dica.style.left = `${caixa.right + 8}px`;
    dica.hidden = false;
  }
  function esconderDica() {
    dica.hidden = true;
  }
  menu.addEventListener("mouseover", mostrarDica);
  menu.addEventListener("focusin", mostrarDica);
  menu.addEventListener("mouseleave", esconderDica);
  menu.addEventListener("focusout", esconderDica);
  menu.addEventListener("click", esconderDica);

  // ---------- Caixinha "Preferências" ----------
  // Abre ao lado do botão (no celular, por cima dele). Fecha com Esc, clique fora ou no ☰.
  function abrirPreferencias() {
    const caixa = botaoPreferencias.getBoundingClientRect();
    if (celular.matches) {
      preferencias.style.left = "12px";
      preferencias.style.bottom = `${window.innerHeight - caixa.top + 6}px`;
    } else {
      preferencias.style.left = `${menu.getBoundingClientRect().right + 8}px`;
      preferencias.style.bottom = `${window.innerHeight - caixa.bottom}px`;
    }
    preferencias.hidden = false;
    botaoPreferencias.setAttribute("aria-expanded", "true");
    dica.hidden = true;
  }
  function fecharPreferencias() {
    preferencias.hidden = true;
    botaoPreferencias.setAttribute("aria-expanded", "false");
  }
  botaoPreferencias.addEventListener("click", () => {
    if (preferencias.hidden) abrirPreferencias();
    else fecharPreferencias();
  });
  document.addEventListener("click", (evento) => {
    if (!preferencias.hidden && !preferencias.contains(evento.target) && !botaoPreferencias.contains(evento.target)) {
      fecharPreferencias();
    }
  });
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape" && !preferencias.hidden) {
      fecharPreferencias();
      botaoPreferencias.focus();
    }
  });
  // "Atalhos de teclado" abre uma janela: a caixinha fecha para não ficar por cima
  preferencias.querySelector("#botao-atalhos")?.addEventListener("click", fecharPreferencias);
  window.addEventListener("resize", fecharPreferencias);

  // ---------- Sair (vale em todas as páginas) ----------
  sair.addEventListener("click", async () => {
    // Pede confirmação (janela do ui.js). Sem o ui.js na página, sai direto.
    if (typeof confirmar === "function") {
      const ok = await confirmar({
        titulo: "Sair do painel?",
        mensagem: "Você sai de todos os aparelhos onde estiver conectada e precisa entrar de novo com usuário e senha.",
        textoBotao: "Sair",
      });
      if (!ok) return;
    }
    try {
      await fetch("/api/logout", { method: "POST" });
    } finally {
      window.location.href = "login.html";
    }
  });

  // ---------- Quem sou eu? Mostra os itens de admin e o nome em "Minha conta" ----------
  fetch("/api/eu")
    .then((resposta) => (resposta.ok ? resposta.json() : null))
    .then((eu) => {
      if (!eu) return; // sem login: a própria página manda para o login
      // "Minha conta" com o nome de quem entrou embaixo, em letra menor
      const quem = document.createElement("small");
      quem.className = "menu__quem";
      quem.textContent = eu.nome;
      minhaConta.querySelector(".menu__rotulo").appendChild(quem);
      minhaConta.dataset.dica = `Minha conta (${eu.nome})`;
      if (!eu.admin) return;
      for (const elemento of menu.querySelectorAll("[data-so-admin]")) {
        // O simulador só aparece se estiver ligado no servidor (SIMULADOR no .env)
        if ("simulador" in elemento.dataset && !eu.simulador) continue;
        elemento.hidden = false;
      }
    })
    .catch(() => {
      // sem internet: o menu fica só com os itens de todo mundo
    });
})();
