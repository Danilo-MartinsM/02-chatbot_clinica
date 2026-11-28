-- CreateEnum
CREATE TYPE "Canal" AS ENUM ('WHATSAPP', 'SIMULADOR');

-- AlterTable
ALTER TABLE "Atendimento" ADD COLUMN     "canal" "Canal" NOT NULL DEFAULT 'WHATSAPP';
