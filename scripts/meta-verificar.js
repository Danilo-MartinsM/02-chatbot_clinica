// ============================================================
// meta-verificar.js — "a Meta está pronta?" Pergunta à Meta (SÓ LEITURA, não envia
// mensagem para ninguém) e mostra em português:
//   1. se o token do .env ainda vale (o da página "Configuração da API" vence em 24 h)
//   2. como está o número (nome, qualidade, modo)
//   3. como está a conta do WhatsApp Business (análise, verificação da empresa)
//   4. se o app está inscrito para receber os avisos (webhook) dessa conta
//
// Rodar:  npm run meta:verificar
// Nunca imprime o token.
// ============================================================

const VERSAO = process.env.WHATSAPP_API_VERSAO || "v21.0";
const TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;

// GET na API da Meta. Devolve { ok, dados } sem estourar erro.
async function ler(caminho) {
  const separador = caminho.includes("?") ? "&" : "?";
  const resposta = await fetch(
    `https://graph.facebook.com/${VERSAO}/${caminho}${separador}access_token=${TOKEN}`
  );
  const dados = await resposta.json().catch(() => ({}));
  return { ok: resposta.ok, dados };
}

// Tudo dentro de uma função: assim dá para PARAR no meio com "return".
// Devolve true se está tudo certo para testar.
async function verificar() {
  if (!TOKEN || !PHONE_ID) {
    console.log("✗ Falta WHATSAPP_TOKEN ou WHATSAPP_PHONE_NUMBER_ID no .env (GUIA, seção 3.2).");
    return false;
  }

  // ---------- 1. O token ----------
  // debug_token: a Meta conta tudo sobre o token (vale? até quando? que permissões? que contas?)
  const token = await ler(`debug_token?input_token=${TOKEN}`);
  const info = token.dados.data;
  if (!token.ok || !info?.is_valid) {
    const motivo = token.dados.error?.message ?? info?.error?.message ?? "inválido";
    console.log(`✗ TOKEN não vale: ${motivo}`);
    console.log("  → Gere outro em developers.facebook.com → seu app → WhatsApp → Configuração da API,");
    console.log("    cole em WHATSAPP_TOKEN no .env e reinicie o npm run dev. (GUIA, seção 3)");
    return false;
  }
  const vence = info.expires_at ? new Date(info.expires_at * 1000).toLocaleString("pt-BR") : "nunca";
  console.log(`✓ TOKEN válido (vence: ${vence})`);
  let tudoCerto = true;
  for (const precisa of ["whatsapp_business_messaging", "whatsapp_business_management"]) {
    const tem = (info.scopes ?? []).includes(precisa);
    if (!tem) tudoCerto = false;
    console.log(`  ${tem ? "✓" : "✗ FALTA"} permissão ${precisa}`);
  }

  // ---------- 2. O número ----------
  const numero = await ler(
    `${PHONE_ID}?fields=display_phone_number,verified_name,quality_rating,name_status,account_mode,messaging_limit_tier`
  );
  if (!numero.ok) {
    console.log(`✗ NÚMERO ${PHONE_ID}: ${numero.dados.error?.message}`);
    return false;
  }
  const n = numero.dados;
  console.log(`✓ NÚMERO ${n.display_phone_number} ("${n.verified_name}")`);
  console.log(
    `  modo: ${n.account_mode ?? "?"} · qualidade: ${n.quality_rating ?? "?"} · nome: ${n.name_status ?? "?"}` +
      (n.messaging_limit_tier ? ` · limite: ${n.messaging_limit_tier}` : "")
  );

  // ---------- 3. A conta do WhatsApp Business (WABA) ----------
  // O id da conta vem nas permissões do token ("granular_scopes")
  const idsConta = new Set(
    (info.granular_scopes ?? [])
      .filter((g) => g.scope.startsWith("whatsapp_business"))
      .flatMap((g) => g.target_ids ?? [])
  );
  for (const idConta of idsConta) {
    const conta = await ler(
      `${idConta}?fields=name,account_review_status,business_verification_status,currency`
    );
    if (!conta.ok) {
      console.log(`✗ CONTA ${idConta}: ${conta.dados.error?.message}`);
      tudoCerto = false;
      continue;
    }
    const c = conta.dados;
    console.log(`✓ CONTA WhatsApp Business "${c.name}" (${idConta})`);
    console.log(
      `  análise da conta: ${c.account_review_status ?? "?"} · verificação da empresa: ` +
        `${c.business_verification_status ?? "?"}` +
        (c.currency ? ` · moeda: ${c.currency}` : "")
    );

    // ---------- 4. O app recebe os avisos dessa conta? ----------
    const inscritos = await ler(`${idConta}/subscribed_apps`);
    // Tem que ser O NOSSO app (o dono do token). Em 28/11 só o app interno da Meta
    // ("WA DevX Webhook Events 1P App") estava inscrito, e nenhuma mensagem chegava.
    const apps = inscritos.dados.data ?? [];
    const nosso = apps.find((a) => a.whatsapp_business_api_data?.id === info.app_id);
    if (nosso) {
      console.log(`✓ WEBHOOK: o app "${info.application}" está inscrito nesta conta`);
    } else {
      console.log(`✗ WEBHOOK: o app "${info.application}" NÃO está inscrito nesta conta (as mensagens não chegam)`);
      console.log(`  → Inscrever: POST https://graph.facebook.com/${VERSAO}/${idConta}/subscribed_apps com o token`);
      tudoCerto = false;
    }
  }
  return tudoCerto;
}

const ok = await verificar();
console.log('\nLembrete: isto não testa o envio. Para isso, mande um "oi" do seu celular (GUIA, seção 3.5).');
// exitCode só MARCA o erro (para scripts). Não usamos process.exit(): com a internet
// ainda fechando, ele derruba o Node no Windows ("Assertion failed ... UV_HANDLE_CLOSING").
process.exitCode = ok ? 0 : 1;
