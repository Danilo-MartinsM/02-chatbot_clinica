-- CreateTable
CREATE TABLE "Etiqueta" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "cor" TEXT NOT NULL,
    "setorId" INTEGER NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Etiqueta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AtendimentoEtiqueta" (
    "atendimentoId" INTEGER NOT NULL,
    "etiquetaId" INTEGER NOT NULL,
    "aplicadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AtendimentoEtiqueta_pkey" PRIMARY KEY ("atendimentoId","etiquetaId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Etiqueta_setorId_nome_key" ON "Etiqueta"("setorId", "nome");

-- CreateIndex
CREATE INDEX "AtendimentoEtiqueta_etiquetaId_idx" ON "AtendimentoEtiqueta"("etiquetaId");

-- AddForeignKey
ALTER TABLE "Etiqueta" ADD CONSTRAINT "Etiqueta_setorId_fkey" FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AtendimentoEtiqueta" ADD CONSTRAINT "AtendimentoEtiqueta_atendimentoId_fkey" FOREIGN KEY ("atendimentoId") REFERENCES "Atendimento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AtendimentoEtiqueta" ADD CONSTRAINT "AtendimentoEtiqueta_etiquetaId_fkey" FOREIGN KEY ("etiquetaId") REFERENCES "Etiqueta"("id") ON DELETE CASCADE ON UPDATE CASCADE;
