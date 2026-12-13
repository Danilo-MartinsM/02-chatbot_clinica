// ============================================================
// eventos.js — TEMPO REAL: avisar o painel que algo mudou.
//
// Usamos "Server-Sent Events" (SSE): o navegador abre uma conexão
// que fica aberta, e o servidor escreve nela sempre que acontece algo
// ("chegou mensagem", "alguém assumiu"). O painel ouve e se atualiza
// sozinho, sem a atendente apertar F5.
// (É mais simples que WebSocket porque só o servidor fala.)
// ============================================================

// Painéis conectados agora. Cada um: { setorId, atendenteId, res }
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

  const conexao = { setorId: req.atendente.setorId, atendenteId: req.atendente.id, res };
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

// Fecha o "tempo real" de uma atendente (conta desativada, senha trocada, Sair).
// O login é conferido só quando a conexão ABRE; sem isto, um painel já aberto continuaria
// recebendo os avisos do setor mesmo depois de a conta ser desativada.
// (Se o login ainda vale, o navegador reconecta sozinho em segundos; se não vale, recebe 401.)
export function desconectarAtendente(atendenteId) {
  for (const conexao of conexoes) {
    if (conexao.atendenteId === atendenteId) {
      conexao.res.end();
      conexoes.delete(conexao);
    }
  }
}
