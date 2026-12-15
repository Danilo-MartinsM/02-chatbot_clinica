-- Bloqueio de login por IP guardado no banco (15/12): sobrevive a atualizar a página e a reiniciar o servidor.
-- Só cria uma tabela nova: nada que já existe muda.
-- CreateTable
CREATE TABLE "TentativaLogin" (
    "chave" TEXT NOT NULL,
    "falhas" INTEGER NOT NULL DEFAULT 0,
    "desde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "bloqueadoAte" TIMESTAMP(3),

    CONSTRAINT "TentativaLogin_pkey" PRIMARY KEY ("chave")
);

-- CreateIndex
CREATE INDEX "TentativaLogin_desde_idx" ON "TentativaLogin"("desde");
