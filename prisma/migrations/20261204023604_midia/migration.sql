-- CreateEnum
CREATE TYPE "TipoMensagem" AS ENUM ('TEXTO', 'IMAGEM', 'AUDIO', 'VIDEO', 'DOCUMENTO', 'FIGURINHA');

-- AlterTable
ALTER TABLE "Mensagem" ADD COLUMN     "anexoArquivo" TEXT,
ADD COLUMN     "anexoMime" TEXT,
ADD COLUMN     "anexoNome" TEXT,
ADD COLUMN     "anexoTamanho" INTEGER,
ADD COLUMN     "tipo" "TipoMensagem" NOT NULL DEFAULT 'TEXTO';
