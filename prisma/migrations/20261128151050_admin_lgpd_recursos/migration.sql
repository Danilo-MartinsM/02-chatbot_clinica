-- AlterTable
ALTER TABLE "Atendente" ADD COLUMN     "precisaTrocarSenha" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sessaoVersao" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Setor" ADD COLUMN     "diasAtendimento" TEXT NOT NULL DEFAULT '1,2,3,4,5',
ADD COLUMN     "horarioFim" TEXT,
ADD COLUMN     "horarioInicio" TEXT,
ADD COLUMN     "mensagemForaHorario" TEXT;

-- CreateTable
CREATE TABLE "RespostaRapida" (
    "id" SERIAL NOT NULL,
    "setorId" INTEGER NOT NULL,
    "titulo" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RespostaRapida_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegistroAcesso" (
    "id" SERIAL NOT NULL,
    "atendenteId" INTEGER,
    "acao" TEXT NOT NULL,
    "atendimentoId" INTEGER,
    "detalhe" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistroAcesso_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RegistroAcesso_criadoEm_idx" ON "RegistroAcesso"("criadoEm");

-- AddForeignKey
ALTER TABLE "RespostaRapida" ADD CONSTRAINT "RespostaRapida_setorId_fkey" FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistroAcesso" ADD CONSTRAINT "RegistroAcesso_atendenteId_fkey" FOREIGN KEY ("atendenteId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
