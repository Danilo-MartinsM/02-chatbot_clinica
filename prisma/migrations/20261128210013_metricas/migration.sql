-- CreateEnum
CREATE TYPE "ResultadoTriagem" AS ENUM ('CONCLUIDA', 'PEDIU_HUMANO', 'URGENTE', 'ERRO_IA', 'INTERROMPIDA');

-- AlterTable
ALTER TABLE "Atendimento" ADD COLUMN     "assumidoEm" TIMESTAMP(3),
ADD COLUMN     "triagem" "ResultadoTriagem";

-- CreateIndex
CREATE INDEX "Atendimento_setorId_criadoEm_idx" ON "Atendimento"("setorId", "criadoEm");
