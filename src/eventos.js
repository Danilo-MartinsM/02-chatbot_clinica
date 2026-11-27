// ============================================================
// eventos.js — TEMPO REAL: avisar o painel que algo mudou.
//
// Usamos "Server-Sent Events" (SSE): o navegador abre uma conexão
// que fica aberta, e o servidor escreve nela sempre que acontece algo
// ("chegou mensagem", "alguém assumiu"). O painel ouve e se atualiza
// sozinho, sem a atendente apertar F5.
// (É mais simples que WebSocket porque só o servidor fala.)
// ============================================================

// Painéis conectados agora. Cada um: { setorId, res }
const conexoes = new Set();

// Rota GET /api/eventos — o painel chama uma vez e fica ouvindo
export function rotaEventos(req, res) {
  // Cabeçalhos que dizem ao navegador "isto é um fluxo de eventos"
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();

  const conexao = { setorId: req.atendente.setorId, res };
  conexoes.add(conexao);

  // A cada 25 s manda um "comentário" vazio para a conexão não cair
  const batimento = setInterval(() => res.write(": ping\n\n"), 25000);

  // Quando o navegador fecha a aba, tiramos da lista
  req.on("close", () => {
    clearInterval(batimento);
    conexoes.delete(conexao);
  });
}

// Avisa todos os painéis de um setor. Ex.: emitir(1, "mensagem", { atendimentoId: 7 })
export function emitir(setorId, tipo, dados = {}) {
  const texto = `event: ${tipo}\ndata: ${JSON.stringify(dados)}\n\n`;
  for (const conexao of conexoes) {
    if (conexao.setorId === setorId) {
      conexao.res.write(texto);
    }
  }
}
