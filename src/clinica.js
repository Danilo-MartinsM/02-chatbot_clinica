// ============================================================
// clinica.js — o NOME e o LOGO da clínica que aparecem nas telas.
//
//   GET /api/clinica → { "nome": "Atendimento", "logo": "/logo.svg" ou null }
//
// Não precisa de login: a tela de LOGIN também mostra o nome e o logo (e eles não
// são segredo nenhum). Por isso fica fora do exigirLogin no app.js.
//
// Como configurar (sem mexer no código):
//   - Nome: CLINICA_NOME no .env (sem nada, fica "Atendimento")
//   - Logo: coloque o arquivo public/logo.svg ou public/logo.png. Sem arquivo, só o nome aparece.
// O arquivo é procurado a cada pedido: dá para trocar o logo sem reiniciar o servidor.
// ============================================================
import { Router } from "express";
import { existsSync } from "node:fs";

export const rotasClinica = Router();

const NOME_PADRAO = "Atendimento";
// Na ordem de preferência: o SVG (vetor) fica nítido em qualquer tamanho
const LOGOS_POSSIVEIS = ["logo.svg", "logo.png"];

// Monta { nome, logo }. Recebe env e existe como parâmetros só para os testes poderem
// fingir outros valores (sem mexer no .env nem criar arquivos de verdade).
export function dadosDaClinica(env = process.env, existe = existsSync) {
  const nome = String(env.CLINICA_NOME ?? "").trim() || NOME_PADRAO;
  const arquivo = LOGOS_POSSIVEIS.find((nomeArquivo) => existe(`public/${nomeArquivo}`));
  return { nome: nome.slice(0, 80), logo: arquivo ? `/${arquivo}` : null };
}

// GET /api/clinica
rotasClinica.get("/", (_req, res) => {
  res.json(dadosDaClinica());
});
