-- Profissionais de saúde que acompanham os pacientes (médicos, enfermeiros...) e a ligação N:N com Paciente
-- CreateTable
CREATE TABLE "Profissional" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "funcao" TEXT NOT NULL,
    "especialidade" TEXT,
    "registro" TEXT,
    "telefone" TEXT,
    "observacoes" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Profissional_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PacienteProfissional" (
    "pacienteId" INTEGER NOT NULL,
    "profissionalId" INTEGER NOT NULL,
    "papel" TEXT,
    "desde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PacienteProfissional_pkey" PRIMARY KEY ("pacienteId","profissionalId")
);

-- CreateIndex
CREATE INDEX "PacienteProfissional_profissionalId_idx" ON "PacienteProfissional"("profissionalId");

-- AddForeignKey
ALTER TABLE "PacienteProfissional" ADD CONSTRAINT "PacienteProfissional_pacienteId_fkey" FOREIGN KEY ("pacienteId") REFERENCES "Paciente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PacienteProfissional" ADD CONSTRAINT "PacienteProfissional_profissionalId_fkey" FOREIGN KEY ("profissionalId") REFERENCES "Profissional"("id") ON DELETE CASCADE ON UPDATE CASCADE;

