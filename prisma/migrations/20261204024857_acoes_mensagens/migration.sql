-- AlterTable
ALTER TABLE "Mensagem" ADD COLUMN     "apagadaEm" TIMESTAMP(3),
ADD COLUMN     "editadaEm" TIMESTAMP(3),
ADD COLUMN     "encaminhada" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "respondeAId" INTEGER;

-- CreateTable
CREATE TABLE "Reacao" (
    "id" SERIAL NOT NULL,
    "mensagemId" INTEGER NOT NULL,
    "deContato" BOOLEAN NOT NULL,
    "emoji" TEXT NOT NULL,
    "atendenteId" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reacao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Reacao_mensagemId_deContato_key" ON "Reacao"("mensagemId", "deContato");

-- AddForeignKey
ALTER TABLE "Reacao" ADD CONSTRAINT "Reacao_mensagemId_fkey" FOREIGN KEY ("mensagemId") REFERENCES "Mensagem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reacao" ADD CONSTRAINT "Reacao_atendenteId_fkey" FOREIGN KEY ("atendenteId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mensagem" ADD CONSTRAINT "Mensagem_respondeAId_fkey" FOREIGN KEY ("respondeAId") REFERENCES "Mensagem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
