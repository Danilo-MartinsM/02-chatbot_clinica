// ============================================================
// webhooks.test.js — os avisos que chegam da Meta e da Twilio.
// O mais importante aqui é a SEGURANÇA: aviso com assinatura falsa
// tem que ser recusado, senão qualquer um poderia "fingir" ser o WhatsApp.
// ============================================================
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { prepararBanco, ligarServidor, pedido, esperarAte, prisma } from "./ajuda.js";
import { aguardarFilas } from "../src/conversa.js";

let url, fechar;
before(async () => ({ url, fechar } = await ligarServidor()));
after(async () => {
  await aguardarFilas(); // termina o que os webhooks deixaram processando
  await fechar();
  await prisma.$disconnect();
});
beforeEach(prepararBanco);

// ---------- Meta ----------

// Monta um aviso no formato da Meta e assina com o segredo do .env.teste
function avisoMeta(valor, segredo = process.env.WHATSAPP_APP_SECRET) {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "1", changes: [{ field: "messages", value: { metadata: { phone_number_id: "999" }, ...valor } }] }],
  });
  const assinatura = "sha256=" + crypto.createHmac("sha256", segredo).update(corpo).digest("hex");
  return { corpo, headers: { "X-Hub-Signature-256": assinatura } };
}

function mensagemMeta(id, texto, telefone = "5511911112222") {
  return {
    contacts: [{ profile: { name: "Contato Meta" }, wa_id: telefone }],
    messages: [{ from: telefone, id, type: "text", text: { body: texto } }],
  };
}

test("META: verificação do webhook só responde com a senha certa", async () => {
  const certo = await pedido(
    url,
    "/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verifica-teste&hub.challenge=42"
  );
  assert.equal(certo.status, 200);
  assert.equal(certo.dados, 42);

  const errado = await pedido(
    url,
    "/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=chute&hub.challenge=42"
  );
  assert.equal(errado.status, 403);
});

test("META: aviso com assinatura FALSA é recusado e nada é salvo", async () => {
  const { corpo, headers } = avisoMeta(mensagemMeta("wamid.FALSO", "oi"), "segredo-errado");
  const r = await pedido(url, "/webhook/whatsapp", { metodo: "POST", corpo, headers });
  assert.equal(r.status, 401);
  assert.equal(await prisma.mensagem.count(), 0);
});

test("META: mensagem verdadeira cria contato e atendimento (canal WHATSAPP)", async () => {
  const { corpo, headers } = avisoMeta(mensagemMeta("wamid.1", "oi, preciso de ajuda"));
  const r = await pedido(url, "/webhook/whatsapp", { metodo: "POST", corpo, headers });
  assert.equal(r.status, 200);

  const atendimento = await esperarAte(() =>
    prisma.atendimento.findFirst({ include: { contato: true } })
  );
  assert.equal(atendimento.canal, "WHATSAPP");
  assert.equal(atendimento.contato.telefone, "5511911112222");
  assert.equal(atendimento.contato.nomePerfil, "Contato Meta"); // o nome do PERFIL do WhatsApp
});

test("META: o mesmo aviso repetido NÃO duplica a mensagem", async () => {
  const aviso = avisoMeta(mensagemMeta("wamid.REPETIDO", "oi"));
  await pedido(url, "/webhook/whatsapp", { metodo: "POST", ...aviso });
  await pedido(url, "/webhook/whatsapp", { metodo: "POST", ...aviso });
  // espera a resposta da IA (modo falso) para garantir que tudo foi processado
  await esperarAte(() => prisma.mensagem.findFirst({ where: { remetente: "IA" } }));
  const doContato = await prisma.mensagem.count({ where: { remetente: "CONTATO" } });
  assert.equal(doContato, 1);
});

test("META: status de entrega avança e nunca volta (lida não vira entregue)", async () => {
  // Prepara uma mensagem "nossa" já enviada, com o id que a Meta teria devolvido
  const aviso = avisoMeta(mensagemMeta("wamid.ENTRADA", "oi"));
  await pedido(url, "/webhook/whatsapp", { metodo: "POST", ...aviso });
  const ia = await esperarAte(() => prisma.mensagem.findFirst({ where: { remetente: "IA" } }));
  await prisma.mensagem.update({
    where: { id: ia.id },
    data: { idExterno: "wamid.SAIDA", statusEntrega: "ENVIADA" },
  });

  const status = (s, erros) => avisoMeta({ statuses: [{ id: "wamid.SAIDA", status: s, errors: erros }] });
  const ler = () => prisma.mensagem.findUnique({ where: { id: ia.id } });

  await pedido(url, "/webhook/whatsapp", { metodo: "POST", ...status("read") });
  await esperarAte(async () => (await ler()).statusEntrega === "LIDA");

  await pedido(url, "/webhook/whatsapp", { metodo: "POST", ...status("delivered") });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await ler()).statusEntrega, "LIDA"); // não voltou

  await pedido(url, "/webhook/whatsapp", {
    metodo: "POST",
    ...status("failed", [{ code: 130497, title: "restrito" }]),
  });
  const falhou = await esperarAte(async () => {
    const m = await ler();
    return m.statusEntrega === "FALHOU" && m;
  });
  assert.equal(falhou.erroEntrega, "130497 restrito");
});

// ---------- Twilio ----------

// A assinatura da Twilio: HMAC-SHA1 de "URL + campos em ordem alfabética"
function assinarTwilio(urlCompleta, campos) {
  const texto = Object.keys(campos)
    .sort()
    .reduce((acc, k) => acc + k + campos[k], urlCompleta);
  return crypto.createHmac("sha1", process.env.TWILIO_AUTH_TOKEN).update(texto).digest("base64");
}

async function avisoTwilio(caminho, campos, assinatura) {
  return pedido(url, caminho, {
    metodo: "POST",
    corpo: new URLSearchParams(campos).toString(),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Twilio-Signature": assinatura ?? assinarTwilio(url + caminho, campos),
    },
  });
}

const entradaTwilio = {
  MessageSid: "SM1",
  From: "whatsapp:+5511933334444",
  WaId: "5511933334444",
  ProfileName: "Contato Twilio",
  Body: "oi pela twilio",
  NumMedia: "0",
};

test("TWILIO: assinatura falsa é recusada", async () => {
  const r = await avisoTwilio("/webhook/twilio", entradaTwilio, "assinatura-falsa");
  assert.equal(r.status, 403);
  assert.equal(await prisma.mensagem.count(), 0);
});

test("TWILIO: mensagem verdadeira entra no mesmo fluxo da Meta", async () => {
  const r = await avisoTwilio("/webhook/twilio", entradaTwilio);
  assert.equal(r.status, 200);
  const contato = await esperarAte(() =>
    prisma.contato.findUnique({ where: { telefone: "5511933334444" } })
  );
  assert.equal(contato.nomePerfil, "Contato Twilio");
  await esperarAte(() => prisma.mensagem.findFirst({ where: { remetente: "IA" } }));
});

// Revisão de segurança (13/12/2026): sem o Auth Token no .env, a assinatura seria feita com
// chave VAZIA, que qualquer pessoa reproduz. Agora a porta da Twilio fica fechada.
test("TWILIO: sem Auth Token no .env, nem a assinatura com chave vazia entra", async () => {
  const tokenDeVerdade = process.env.TWILIO_AUTH_TOKEN;
  process.env.TWILIO_AUTH_TOKEN = "";
  try {
    const texto = Object.keys(entradaTwilio)
      .sort()
      .reduce((acc, k) => acc + k + entradaTwilio[k], url + "/webhook/twilio");
    const assinaturaVazia = crypto.createHmac("sha1", "").update(texto).digest("base64");
    const r = await avisoTwilio("/webhook/twilio", entradaTwilio, assinaturaVazia);
    assert.equal(r.status, 403);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(await prisma.contato.count(), 0);
  } finally {
    process.env.TWILIO_AUTH_TOKEN = tokenDeVerdade;
  }
});

// A mídia só é baixada de servidores da Twilio: um endereço qualquer (aqui, um servidor
// "da rede interna" que montamos) nunca é chamado, e a conversa segue com um aviso no texto.
test("TWILIO: mídia com endereço fora da Twilio não é baixada", async () => {
  let chamado = false;
  const interno = http.createServer((_req, res) => {
    chamado = true;
    res.end("segredo interno");
  });
  await new Promise((ok) => interno.listen(0, ok));
  try {
    const campos = {
      ...entradaTwilio,
      NumMedia: "1",
      MediaUrl0: `http://127.0.0.1:${interno.address().port}/segredo`,
      MediaContentType0: "text/plain",
    };
    const r = await avisoTwilio("/webhook/twilio", campos);
    assert.equal(r.status, 200);
    const mensagem = await esperarAte(() => prisma.mensagem.findFirst({ where: { remetente: "CONTATO" } }));
    assert.match(mensagem.texto, /não pôde ser baixada/);
    assert.equal(mensagem.anexoArquivo, null);
    assert.equal(chamado, false);
  } finally {
    await new Promise((ok) => interno.close(ok));
  }
});
