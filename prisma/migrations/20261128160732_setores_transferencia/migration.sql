-- ============================================================
-- Vários setores + transferência (escrita à mão a partir do que o Prisma gerou).
-- O Prisma queria criar a coluna setorEntradaId já obrigatória (NOT NULL), mas os
-- atendimentos que já existem ficariam sem valor. Por isso fazemos em 3 passos:
--   1. cria a coluna aceitando vazio
--   2. preenche: até hoje, o número de entrada = o setor (nunca houve transferência)
--   3. agora sim, torna obrigatória
-- ============================================================

-- Remetente novo: nota interna do sistema (ex.: transferência)
ALTER TYPE "Remetente" ADD VALUE 'SISTEMA';

-- 1
ALTER TABLE "Atendimento" ADD COLUMN "setorEntradaId" INTEGER;
-- 2
UPDATE "Atendimento" SET "setorEntradaId" = "setorId";
-- 3
ALTER TABLE "Atendimento" ALTER COLUMN "setorEntradaId" SET NOT NULL;

-- Deixa rápida a busca "este contato tem conversa aberta neste número?"
CREATE INDEX "Atendimento_contatoId_setorEntradaId_status_idx" ON "Atendimento"("contatoId", "setorEntradaId", "status");

-- Garante que o número de entrada aponta para um setor que existe
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_setorEntradaId_fkey" FOREIGN KEY ("setorEntradaId") REFERENCES "Setor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
