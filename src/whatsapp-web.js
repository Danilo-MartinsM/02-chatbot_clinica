// Adaptador experimental. Importado apenas quando WHATSAPP_PROVEDOR=web.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function localizarNavegador({ env = process.env, plataforma = process.platform, existe = existsSync, padrao } = {}) {
  const configurado = env.WHATSAPP_TESTE_BROWSER_PATH;
  if (configurado) {
    if (!existe(configurado)) throw new Error("WHATSAPP_TESTE_BROWSER_PATH não aponta para um navegador existente.");
    return configurado;
  }
  if (padrao && existe(padrao)) return padrao;
  if (plataforma === "win32") {
    const candidatos = [
      join(env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe")] : []),
      join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
      join(env.PROGRAMFILES || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    const encontrado = candidatos.find(existe);
    if (encontrado) return encontrado;
  }
  throw new Error("Navegador não encontrado. Execute: npm run browser:whatsapp-web. Ou configure WHATSAPP_TESTE_BROWSER_PATH no arquivo local.");
}
export function criarAdaptadorWeb({ client, permitidos, receber, setorId, diagnosticar = (texto) => console.log(`[WhatsApp teste] ${texto}`) }) {
  let pronto = false;
  const destinos = new Map();
  client.on("ready", () => { pronto = true; console.log("WhatsApp de teste conectado."); });
  client.on("disconnected", (motivo) => {
    pronto = false;
    console.warn(`WhatsApp desconectado (${motivo || "motivo não informado"}).`);
    console.warn(motivo === "LOGOUT"
      ? "A sessão foi revogada. Pare com Ctrl+C, execute npm run reset:whatsapp-web e inicie novamente para escanear um novo QR Code."
      : "Reinicie o teste para reconectar.");
  });
  client.on("auth_failure", () => { pronto = false; console.error("Falha de autenticação do WhatsApp de teste."); });
  client.on("message", (msg) => {
    processar(msg).catch((erro) => console.error("Falha ao processar mensagem de teste:", erro.message));
  });

  async function processar(msg) {
    if (!pronto) { diagnosticar("Mensagem ignorada: conexão ainda não está pronta."); return; }
    if (msg.fromMe) { diagnosticar("Mensagem ignorada: enviada pelo próprio número conectado. Use outro celular autorizado."); return; }
    if (!/@(c\.us|lid)$/.test(msg.from)) { diagnosticar("Mensagem ignorada: grupo, status ou canal."); return; }
    if (msg.type !== "chat" || !msg.body?.trim()) { diagnosticar("Mensagem ignorada: este teste recebe somente texto."); return; }
    let telefone = msg.from.endsWith("@c.us") ? msg.from.split("@")[0] : null;
    if (!telefone) {
      const pares = await client.getContactLidAndPhone([msg.from]);
      telefone = pares?.[0]?.pn?.split("@")[0];
    }
    if (!telefone) { diagnosticar("Mensagem ignorada: não foi possível resolver o número do remetente."); return; }
    const numeroMascarado = `***${telefone.slice(-4)} (${telefone.length} dígitos)`;
    if (!permitidos.has(telefone)) {
      diagnosticar(`Mensagem ignorada: remetente ${numeroMascarado} fora de WHATSAPP_TESTE_NUMEROS. Confira DDI, DDD e nono dígito no arquivo local e reinicie.`);
      return;
    }
    diagnosticar(`Texto recebido de ${numeroMascarado}; encaminhando ao setor ${setorId}.`);
    destinos.set(telefone, msg.from);
    await receber({ telefone, texto: msg.body, setorId, idExterno: `web:${msg.id._serialized}` });
    diagnosticar("Processamento concluído; atendimento disponível no painel.");
  }

  return {
    processar,
    async enviar(telefone, texto) {
      if (!permitidos.has(telefone)) return { statusEntrega: "FALHOU", erroEntrega: "Número fora da lista de testes." };
      if (!pronto) return { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste desconectado." };
      try {
        const msg = await client.sendMessage(destinos.get(telefone) || `${telefone}@c.us`, texto);
        return { idExterno: `web:${msg.id._serialized}`, statusEntrega: "ENVIADA" };
      } catch (erro) {
        return { statusEntrega: "FALHOU", erroEntrega: erro.message };
      }
    },
  };
}

let client;
let adaptador;
export async function iniciarWhatsappWeb(receber) {
  const requireTeste = createRequire(new URL("../experiments/whatsapp-web/package.json", import.meta.url));
  const whatsapp = requireTeste("whatsapp-web.js");
  const qr = requireTeste("qrcode-terminal");
  const puppeteer = requireTeste("puppeteer");
  let padrao;
  try { padrao = puppeteer.executablePath(); } catch { /* tenta navegador instalado */ }
  const executablePath = localizarNavegador({ padrao });
  console.log(`Navegador do WhatsApp de teste: ${executablePath}`);
  client = new whatsapp.Client({
    authStrategy: new whatsapp.LocalAuth({ clientId: "teste-clinica" }),
    puppeteer: { headless: true, executablePath },
  });
  const permitidos = new Set((process.env.WHATSAPP_TESTE_NUMEROS || "").split(",").map((n) => n.trim()).filter(Boolean));
  adaptador = criarAdaptadorWeb({ client, permitidos, receber, setorId: Number(process.env.WHATSAPP_TESTE_SETOR_ID) });
  client.on("qr", (codigo) => {
    console.log("No celular: WhatsApp > Aparelhos conectados > Conectar aparelho.");
    qr.generate(codigo, { small: true });
  });
  await client.initialize();
}

export async function enviarTextoWeb(telefone, texto) {
  return adaptador ? adaptador.enviar(telefone, texto) : { statusEntrega: "FALHOU", erroEntrega: "WhatsApp de teste ainda não iniciou." };
}

export async function pararWhatsappWeb() {
  if (client) await client.destroy();
}
