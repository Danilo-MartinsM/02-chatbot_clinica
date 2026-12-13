// ============================================================
// midia.js — desenha os ANEXOS nos balões (foto, áudio, vídeo, documento)
// e o VISUALIZADOR de fotos (zoom, girar, baixar), inspirado no Ticketz.
//
// Usado pelo painel (script.js) e pelo simulador (simulador.js):
//   montarAnexo(mensagem)  → o elemento para colocar dentro do balão (ou null)
//   abrirVisualizador(url, nome)
//
// Os arquivos vêm sempre de /api/anexos/:id (exige login). O navegador manda o
// cookie de login sozinho, inclusive para <img> e <audio>.
// ============================================================

// "1,2 MB" / "340 KB"
function formatarTamanho(bytes) {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

// Ícone do documento pela extensão (só um rótulo curto: PDF, DOC, XLS...)
function rotuloDoArquivo(nome) {
  const extensao = String(nome ?? "").split(".").pop().toUpperCase();
  return extensao.length <= 4 ? extensao : "ARQ";
}

// Guarda o elemento de cada anexo já desenhado (pelo endereço do arquivo).
// Por quê? O painel redesenha a conversa a cada novidade, e o simulador a cada 2 s.
// Se criássemos um <audio> novo toda vez, o áudio PARARIA no meio. Reaproveitando o
// mesmo elemento (só mudando de lugar, na mesma hora), ele continua tocando.
const anexosDesenhados = new Map();

// Devolve o elemento do anexo da mensagem: o já desenhado (reaproveitado) ou um novo
function montarAnexo(mensagem) {
  const anexo = mensagem.anexo;
  if (!anexo) return null;
  const jaDesenhado = anexosDesenhados.get(anexo.url);
  if (jaDesenhado) return jaDesenhado;
  const caixa = criarAnexo(mensagem, anexo);
  anexosDesenhados.set(anexo.url, caixa);
  return caixa;
}

// Desenha o anexo conforme o tipo: foto (clicável, abre grande), áudio, vídeo ou documento (link para baixar)
function criarAnexo(mensagem, anexo) {
  const caixa = document.createElement("div");
  caixa.className = "anexo";

  if (mensagem.tipo === "IMAGEM" || mensagem.tipo === "FIGURINHA") {
    const img = document.createElement("img");
    img.className = mensagem.tipo === "FIGURINHA" ? "anexo__figurinha" : "anexo__imagem";
    img.src = anexo.url;
    img.alt = mensagem.tipo === "FIGURINHA" ? "Figurinha" : anexo.nome || "Foto";
    img.loading = "lazy"; // só baixa quando aparece na tela
    if (mensagem.tipo === "IMAGEM") {
      img.tabIndex = 0;
      img.title = "Abrir foto";
      const abrir = () => abrirVisualizador(anexo.url, anexo.nome);
      img.addEventListener("click", abrir);
      img.addEventListener("keydown", (e) => e.key === "Enter" && abrir());
    }
    caixa.appendChild(img);
  } else if (mensagem.tipo === "AUDIO") {
    const audio = document.createElement("audio");
    audio.className = "anexo__audio";
    audio.controls = true; // play/pausa, barra de tempo, volume (do próprio navegador)
    audio.preload = "metadata"; // baixa só a duração, não o áudio inteiro
    audio.src = anexo.url;
    caixa.appendChild(audio);
  } else if (mensagem.tipo === "VIDEO") {
    const video = document.createElement("video");
    video.className = "anexo__video";
    video.controls = true;
    video.preload = "metadata";
    video.src = anexo.url;
    caixa.appendChild(video);
  } else {
    // Documento: um "cartão" com o tipo, o nome, o tamanho e o link para baixar
    const link = document.createElement("a");
    link.className = "anexo__documento";
    link.href = `${anexo.url}?baixar=1`;
    link.download = anexo.nome || "arquivo";
    const icone = document.createElement("span");
    icone.className = "anexo__icone";
    icone.textContent = rotuloDoArquivo(anexo.nome);
    const textos = document.createElement("span");
    textos.className = "anexo__textos";
    const nome = document.createElement("span");
    nome.className = "anexo__nome";
    nome.textContent = anexo.nome || "Documento";
    const detalhe = document.createElement("span");
    detalhe.className = "anexo__detalhe";
    detalhe.textContent = `${formatarTamanho(anexo.tamanho)} · Baixar`;
    textos.append(nome, detalhe);
    link.append(icone, textos);
    caixa.appendChild(link);
  }
  return caixa;
}

// ============================================================
// VISUALIZADOR DE FOTOS (tela escura por cima de tudo)
// Barra de cima: aumentar, diminuir, baixar, girar para a esquerda e para a direita, fechar.
// Também: rodinha do mouse = zoom; arrastar = mover a foto ampliada; Esc = fechar.
// ============================================================
const visualizador = document.createElement("dialog");
visualizador.className = "visualizador";
visualizador.setAttribute("aria-label", "Visualizar foto");
// innerHTML com texto FIXO (escrito por nós): seguro. O nome da foto entra com textContent.
visualizador.innerHTML = `
  <div class="visualizador__barra">
    <span class="visualizador__nome"></span>
    <button type="button" data-acao="mais" title="Aumentar" aria-label="Aumentar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zm.5-7H9v2H7v1h2v2h1v-2h2V9h-2z"/></svg>
    </button>
    <button type="button" data-acao="menos" title="Diminuir" aria-label="Diminuir">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zM7 9h5v1H7z"/></svg>
    </button>
    <a data-acao="baixar" title="Baixar" aria-label="Baixar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>
    </a>
    <button type="button" data-acao="esquerda" title="Girar para a esquerda" aria-label="Girar para a esquerda">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.11 8.53 5.7 7.11C4.8 8.27 4.24 9.61 4.07 11h2.02c.14-.87.49-1.72 1.02-2.47zM6.09 13H4.07c.17 1.39.72 2.73 1.62 3.89l1.41-1.42c-.52-.75-.87-1.59-1.01-2.47zm1.01 5.32c1.16.9 2.51 1.44 3.9 1.61V17.9c-.87-.15-1.71-.49-2.46-1.03L7.1 18.32zM13 4.07V1L8.45 5.55 13 10V6.09c2.84.48 5 2.94 5 5.91s-2.16 5.43-5 5.91v2.02c3.95-.49 7-3.85 7-7.93s-3.05-7.44-7-7.93z"/></svg>
    </button>
    <button type="button" data-acao="direita" title="Girar para a direita" aria-label="Girar para a direita">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.55 5.55 11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11a7.906 7.906 0 0 0-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42 1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z"/></svg>
    </button>
    <button type="button" data-acao="fechar" title="Fechar (Esc)" aria-label="Fechar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
    </button>
  </div>
  <div class="visualizador__palco">
    <img class="visualizador__foto" alt="" draggable="false" />
  </div>`;
document.body.appendChild(visualizador);

const fotoGrande = visualizador.querySelector(".visualizador__foto");
const palco = visualizador.querySelector(".visualizador__palco");
// O "estado" da foto na tela: tamanho, giro e deslocamento
let zoom = 1;
let giro = 0;
let deslocamento = { x: 0, y: 0 };

// Aplica no CSS o zoom, o giro e a posição atuais da foto ampliada
function aplicarTransformacao() {
  // translate = mover; scale = aumentar; rotate = girar (tudo numa linha de CSS)
  fotoGrande.style.transform =
    `translate(${deslocamento.x}px, ${deslocamento.y}px) scale(${zoom}) rotate(${giro}deg)`;
  palco.classList.toggle("visualizador__palco--ampliado", zoom > 1);
}

// Aumenta (fator > 1) ou diminui (fator < 1) o zoom da foto
function mudarZoom(fator) {
  zoom = Math.min(Math.max(zoom * fator, 0.5), 6); // entre 50% e 600%
  if (zoom <= 1) deslocamento = { x: 0, y: 0 }; // de volta ao centro
  aplicarTransformacao();
}

// Abre a foto em tela cheia, começando sem zoom e sem giro
function abrirVisualizador(url, nome) {
  zoom = 1;
  giro = 0;
  deslocamento = { x: 0, y: 0 };
  aplicarTransformacao();
  fotoGrande.src = url;
  fotoGrande.alt = nome || "Foto";
  visualizador.querySelector(".visualizador__nome").textContent = nome || "";
  const baixar = visualizador.querySelector('[data-acao="baixar"]');
  // Se o endereço já tem "?" (ex.: foto do perfil "...?v=123"), junta com "&"
  baixar.href = `${url}${url.includes("?") ? "&" : "?"}baixar=1`;
  baixar.download = nome || "foto";
  visualizador.showModal(); // o <dialog> já escurece o fundo e fecha com Esc
}

visualizador.addEventListener("click", (evento) => {
  const acao = evento.target.closest("[data-acao]")?.dataset.acao;
  if (acao === "mais") mudarZoom(1.25);
  if (acao === "menos") mudarZoom(1 / 1.25);
  if (acao === "esquerda") giro -= 90;
  if (acao === "direita") giro += 90;
  if (acao === "esquerda" || acao === "direita") aplicarTransformacao();
  if (acao === "fechar") visualizador.close();
  // Clicar no fundo escuro (fora da foto) também fecha
  if (evento.target === palco) visualizador.close();
});

// Rodinha do mouse: zoom (passive: false para poder impedir a página de rolar)
palco.addEventListener(
  "wheel",
  (evento) => {
    evento.preventDefault();
    mudarZoom(evento.deltaY < 0 ? 1.15 : 1 / 1.15);
  },
  { passive: false }
);

// Arrastar a foto ampliada (pointer = mouse, dedo ou caneta)
let arrastando = null;
fotoGrande.addEventListener("pointerdown", (evento) => {
  if (zoom <= 1) return;
  arrastando = { x: evento.clientX - deslocamento.x, y: evento.clientY - deslocamento.y };
  fotoGrande.setPointerCapture(evento.pointerId); // continua recebendo o movimento mesmo fora da foto
});
fotoGrande.addEventListener("pointermove", (evento) => {
  if (!arrastando) return;
  deslocamento = { x: evento.clientX - arrastando.x, y: evento.clientY - arrastando.y };
  aplicarTransformacao();
});
fotoGrande.addEventListener("pointerup", () => (arrastando = null));
fotoGrande.addEventListener("pointercancel", () => (arrastando = null));
