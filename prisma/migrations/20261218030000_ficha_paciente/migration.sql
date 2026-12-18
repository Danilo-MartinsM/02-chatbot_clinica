-- Ficha clínica do paciente (18/12): remédios, alergias e cuidados. A IA só sugere (SUGERIDO).
-- Só cria tabela, tipos e uma coluna vazia (observações do paciente): nada que já existe muda.
-- CreateEnum
CREATE TYPE "TipoItemPaciente" AS ENUM ('REMEDIO', 'ALERGIA', 'CUIDADO');

-- CreateEnum
CREATE TYPE "SituacaoItem" AS ENUM ('SUGERIDO', 'ATIVO', 'SUSPENSO', 'IGNORADO');

-- CreateTable
CREATE TABLE "PacienteItem" (
    "id" SERIAL NOT NULL,
    "pacienteId" INTEGER NOT NULL,
    "tipo" "TipoItemPaciente" NOT NULL,
    "situacao" "SituacaoItem" NOT NULL DEFAULT 'ATIVO',
    "nome" TEXT NOT NULL,
    "dose" TEXT,
    "comoUsar" TEXT,
    "observacao" TEXT,
    "atendimentoId" INTEGER,
    "trechoIA" TEXT,
    "criadoPorId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "suspensoPorId" INTEGER,
    "suspensoEm" TIMESTAMP(3),

    CONSTRAINT "PacienteItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PacienteItem_pacienteId_tipo_idx" ON "PacienteItem"("pacienteId", "tipo");

-- AddForeignKey
ALTER TABLE "PacienteItem" ADD CONSTRAINT "PacienteItem_pacienteId_fkey" FOREIGN KEY ("pacienteId") REFERENCES "Paciente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PacienteItem" ADD CONSTRAINT "PacienteItem_criadoPorId_fkey" FOREIGN KEY ("criadoPorId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PacienteItem" ADD CONSTRAINT "PacienteItem_suspensoPorId_fkey" FOREIGN KEY ("suspensoPorId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- AlterTable
ALTER TABLE "Paciente" ADD COLUMN "observacoes" TEXT;
