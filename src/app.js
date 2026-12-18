// ============================================================
// app.js — MONTA o servidor (middlewares + rotas), mas NÃO liga.
// Quem liga é o server.js (app.listen). Separar assim deixa os
// testes automáticos (pasta test/) usarem o mesmo app numa porta própria.
// ============================================================
import express from "express";
import cookieParser from "cookie-parser";
import { rotasAuth, exigirLogin, exigirAdmin } from "./auth.js";
import { rotasAdmin } from "./rotas/admin.js";
import { rotasRespostas, rotasConfiguracoesAdmin } from "./rotas/configuracoes.js";
import { rotasAtendimentos } from "./rotas/atendimentos.js";
import { rotasSetoresAdmin } from "./rotas/setores.js";
import { rotasWhatsappConexoes } from "./rotas/whatsapp-conexoes.js";
import { rotasMetricas } from "./rotas/metricas.js";
import { rotasAnexos, rotasContatos } from "./rotas/anexos.js";
import { rotasFichaContatos } from "./rotas/contatos.js";
import { rotasPacientes } from "./rotas/pacientes.js";
import { rotasProfissionais } from "./rotas/profissionais.js";
import { rotasMensagens } from "./rotas/mensagens.js";
import { rotasEtiquetas, rotasEtiquetasAdmin } from "./rotas/etiquetas.js";
import { rotasGrupos } from "./rotas/grupos.js";
import { rotasWhatsapp } from "./whatsapp.js";
import { rotasTwilio } from "./twilio.js";
import { rotasSimulador } from "./simulador.js";
import { rotasClinica } from "./clinica.js";
import { rotaEventos } from "./eventos.js";
import { prisma } from "./db.js";
import { simuladorEstaLigado } from "./config.js";

export const app = express();

// Em produção o servidor fica atrás de um "proxy" (o Caddy, que cuida do HTTPS).
// Quem conversa com o app é SEMPRE o Caddy, então sem esta linha o "IP de quem pediu" (req.ip)
// seria o do Caddy para todo mundo — e o bloqueio de login por IP travaria a clínica inteira.
// Com CONFIAR_PROXY="1", o Express usa o IP que o Caddy informa no cabeçalho X-Forwarded-For.
// O "1" quer dizer: confie em UM proxy só (o último da fila). Do cabeçalho, ele pega só o
// endereço que o Caddy acrescentou; o que um espertinho escrever antes disso é ignorado,
// então ninguém consegue inventar outro IP para fugir do bloqueio.
// Isso só é seguro porque o app NÃO fica exposto direto na internet: no
// docker-compose.producao.yml só o Caddy tem portas abertas (80 e 443).
if (process.env.CONFIAR_PROXY === "1") app.set("trust proxy", 1);
else if (process.env.NODE_ENV === "production") {
  console.warn(
    'AVISO: produção sem CONFIAR_PROXY="1". Se houver um proxy (Caddy) na frente, todos vão parecer o mesmo IP ' +
      "e 5 senhas erradas de qualquer pessoa bloqueiam o login de todo mundo."
  );
}
app.disable("x-powered-by"); // não conta para estranhos que o servidor é Express

// CABEÇALHOS DE SEGURANÇA: instruções que o navegador segue em todas as páginas
app.use((_req, res, next) => {
  res.set({
    // Só carrega scripts, estilos e imagens do PRÓPRIO servidor (bloqueia código injetado)
    "Content-Security-Policy":
      "default-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self'; " +
      "connect-src 'self'; media-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    "X-Content-Type-Options": "nosniff", // não "adivinha" o tipo dos arquivos
    "X-Frame-Options": "DENY", // ninguém coloca o painel dentro de outro site (golpe do clique)
    "Referrer-Policy": "no-referrer", // não vaza endereços para outros sites
    // Recursos do navegador que o painel pode usar: só o microfone (gravar áudio), e só
    // pelo próprio site. Câmera, localização e pagamentos ficam bloqueados para qualquer código.
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=(), payment=()",
  });
  if (process.env.NODE_ENV === "production") {
    // Diz ao navegador: "use sempre HTTPS neste site" (por 1 ano)
    res.set("Strict-Transport-Security", "max-age=31536000");
  }
  next();
});

// MIDDLEWARES = funções que rodam em TODO pedido, antes das rotas.
// express.json lê o corpo em JSON e coloca em req.body.
// O "verify" guarda também o corpo cru: precisamos dele para conferir
// a assinatura da Meta (whatsapp.js).
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    },
  })
);
// A Twilio manda os avisos como FORMULÁRIO (não JSON): isto lê e coloca em req.body
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser()); // lê os cookies e coloca em req.cookies

// Arquivos do painel (HTML, CSS, JS do navegador) ficam na pasta public/
app.use(express.static("public"));

// ---------- Rotas ----------
// "Está tudo bem?": usado pelo Docker e pela hospedagem para saber se o servidor está vivo
app.get("/saude", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`; // o banco responde?
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.use("/api/clinica", rotasClinica); // nome e logo da clínica (sem login: a tela de login usa)
app.use("/api", rotasAuth); // /api/login, /api/logout, /api/eu
app.use("/api/atendimentos", exigirLogin, rotasAtendimentos);
app.get("/api/eventos", exigirLogin, rotaEventos);
app.use("/api/admin", exigirLogin, exigirAdmin, rotasAdmin, rotasConfiguracoesAdmin, rotasSetoresAdmin, rotasWhatsappConexoes, rotasEtiquetasAdmin);
app.use("/api/respostas-rapidas", exigirLogin, rotasRespostas);
app.use("/api/etiquetas", exigirLogin, rotasEtiquetas); // as etiquetas do setor (admin cria em /api/admin)
app.use("/api/mensagens", exigirLogin, rotasMensagens); // reagir, editar, apagar, encaminhar
app.use("/api/anexos", exigirLogin, rotasAnexos); // fotos, áudios e documentos das conversas
// Contatos: a foto do perfil (anexos.js) e a página Contatos (contatos.js: lista, ficha e edição)
app.use("/api/contatos", exigirLogin, rotasContatos, rotasFichaContatos);
app.use("/api/pacientes", exigirLogin, rotasPacientes); // página Pacientes: ficha, remédios, alergias, cuidados
app.use("/api/profissionais", exigirLogin, rotasProfissionais); // médicos, enfermeiros... que acompanham os pacientes
app.use("/api/metricas", exigirLogin, rotasMetricas); // cada setor vê o seu; admin escolhe
app.use("/api/grupos", exigirLogin, rotasGrupos); // aba Grupos (só modo WhatsApp Web; a IA não participa)
// O simulador é só para testes: em produção fica desligado, a não ser que SIMULADOR="1"
export const simuladorLigado = simuladorEstaLigado();
if (simuladorLigado) app.use("/api/simulador", exigirLogin, rotasSimulador);
if (process.env.WHATSAPP_PROVEDOR !== "web") app.use("/webhook/whatsapp", rotasWhatsapp); // sem login: quem chama é a Meta
if (process.env.WHATSAPP_PROVEDOR !== "web") app.use("/webhook/twilio", rotasTwilio); // sem login: quem chama é a Twilio

// Se alguma rota der erro inesperado, respondemos 500 sem derrubar o servidor
// (Erros "do pedido", como arquivo grande demais (413), voltam com o código e uma mensagem clara)
app.use((erro, _req, res, _next) => {
  if (erro.status >= 400 && erro.status < 500) {
    const mensagem = erro.status === 413 ? "Arquivo grande demais (máximo 16 MB)." : "Pedido inválido.";
    return res.status(erro.status).json({ erro: mensagem });
  }
  console.error(erro);
  res.status(500).json({ erro: "Erro interno." });
});
