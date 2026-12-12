-- AlterTable
ALTER TABLE "Atendimento" ADD COLUMN     "avaliacao" INTEGER,
ADD COLUMN     "avaliacaoPedidaEm" TIMESTAMP(3),
ADD COLUMN     "avaliadoEm" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Setor" ADD COLUMN     "pedirAvaliacao" BOOLEAN NOT NULL DEFAULT false;
