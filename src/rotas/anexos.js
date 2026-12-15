// ============================================================
// rotas/anexos.js — abrir o ARQUIVO de uma mensagem (foto, áudio, PDF...).
//
//   GET /api/anexos/:mensagemId            → mostra no navegador (foto, áudio, vídeo, PDF)
//   GET /api/anexos/:mensagemId?baixar=1   → baixa como arquivo
//
// Exige login (o app.js coloca o exigirLogin antes) e só abre arquivos de
// conversas do MEU setor. É a única porta para a pasta de anexos (LGPD).
// ============================================================
import { Router } from "express";
import { prisma } from "../db.js";
import { caminhoDoAnexo } from "../anexos.js";
import { conferirIds } from "./id-valido.js";

export const rotasAnexos = Router();
conferirIds(rotasAnexos, "id"); // id que não é número → 404 (veja id-valido.js)

// Tipos que o navegador mostra com segurança. Os outros (Word, planilha, texto)
// sempre BAIXAM: assim um arquivo nunca "roda" dentro do painel.
const MOSTRAR_NA_TELA = /^(image\/(jpeg|png|webp)|audio\/|video\/|application\/pdf)/;

// GET /api/anexos/:id — abre o arquivo de uma mensagem (foto, áudio...), só se a conversa é do MEU setor
rotasAnexos.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  const mensagem = Number.isInteger(id)
    ? await prisma.mensagem.findFirst({
        // O setor vem do atendimento: conversa de outro setor = "não existe"
        where: { id, anexoArquivo: { not: null }, atendimento: { setorId: { in: req.atendente.setores } } },
      })
    : null;
  if (!mensagem) return res.status(404).json({ erro: "Arquivo não encontrado." });

  const baixar = req.query.baixar === "1" || !MOSTRAR_NA_TELA.test(mensagem.anexoMime);
  // filename*=UTF-8''... = jeito certo de mandar nome com acento ("exame de sangue.pdf")
  res.set({
    "Content-Type": mensagem.anexoMime,
    "Content-Disposition": `${baixar ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(mensagem.anexoNome ?? "arquivo")}`,
    "Cache-Control": "private, max-age=3600", // "private": só o navegador de quem pediu guarda
  });
  // sendFile já entende "pedaços" (Range): dá para pular para o meio de um áudio ou vídeo
  res.sendFile(caminhoDoAnexo(mensagem.anexoArquivo), (erro) => {
    if (erro && !res.headersSent) res.status(404).json({ erro: "Arquivo não encontrado na pasta." });
  });
});

// ---------- Foto do perfil do contato ----------
//   GET /api/contatos/:id/foto → a foto (só se o contato conversou com o MEU setor)
export const rotasContatos = Router();
conferirIds(rotasContatos, "id"); // id que não é número → 404 (veja id-valido.js)

// GET /api/contatos/:id/foto — a foto do perfil do contato, só se ele tem conversa no MEU setor
rotasContatos.get("/:id/foto", async (req, res) => {
  const id = Number(req.params.id);
  const contato = Number.isInteger(id)
    ? await prisma.contato.findFirst({
        where: { id, fotoArquivo: { not: null }, atendimentos: { some: { setorId: { in: req.atendente.setores } } } },
      })
    : null;
  if (!contato) return res.status(404).json({ erro: "Foto não encontrada." });
  res.set("Cache-Control", "private, max-age=86400"); // o tipo (jpg/png) o sendFile descobre pela extensão
  res.sendFile(caminhoDoAnexo(contato.fotoArquivo), (erro) => {
    if (erro && !res.headersSent) res.status(404).json({ erro: "Foto não encontrada." });
  });
});
