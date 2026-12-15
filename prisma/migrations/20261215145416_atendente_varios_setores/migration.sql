-- Atendente em mais de um setor (15/12): tabela de ligação Atendente <-> Setor (os setores EXTRAS dela).
-- Só cria uma tabela nova: nada que já existe muda.
-- CreateTable
CREATE TABLE "_SetoresExtras" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_SetoresExtras_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_SetoresExtras_B_index" ON "_SetoresExtras"("B");

-- AddForeignKey
ALTER TABLE "_SetoresExtras" ADD CONSTRAINT "_SetoresExtras_A_fkey" FOREIGN KEY ("A") REFERENCES "Atendente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SetoresExtras" ADD CONSTRAINT "_SetoresExtras_B_fkey" FOREIGN KEY ("B") REFERENCES "Setor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
