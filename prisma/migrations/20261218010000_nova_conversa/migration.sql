-- Nova conversa iniciada pela equipe (18/12): conta separado nas métricas de triagem
ALTER TYPE "ResultadoTriagem" ADD VALUE 'INICIADA_PELA_EQUIPE';

-- Agenda do celular de cada setor (só modo Baileys), usada para buscar pelo nome na "Nova conversa"
CREATE TABLE "ContatoAgenda" (
    "id" SERIAL NOT NULL,
    "setorId" INTEGER NOT NULL,
    "telefone" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContatoAgenda_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContatoAgenda_setorId_telefone_key" ON "ContatoAgenda"("setorId", "telefone");

ALTER TABLE "ContatoAgenda" ADD CONSTRAINT "ContatoAgenda_setorId_fkey"
  FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
