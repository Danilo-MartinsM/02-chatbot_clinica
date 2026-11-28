-- CreateEnum
CREATE TYPE "StatusEntrega" AS ENUM ('ENVIADA', 'ENTREGUE', 'LIDA', 'FALHOU');

-- AlterTable
ALTER TABLE "Mensagem" ADD COLUMN     "erroEntrega" TEXT,
ADD COLUMN     "statusEntrega" "StatusEntrega";
