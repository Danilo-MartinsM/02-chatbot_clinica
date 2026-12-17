-- Controle do que a IA grava no Contato e no Paciente (17/12): campos conferidos pela equipe,
-- de qual conversa a IA tirou cada dado e as sugestões esperando a atendente.
-- Só acrescenta colunas: os dados que já existem continuam iguais (e aparecem "a conferir").
-- AlterTable
ALTER TABLE "Contato" ADD COLUMN "conferidos" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "origemIA" JSONB,
ADD COLUMN "sugestoesIA" JSONB;

-- AlterTable
ALTER TABLE "Paciente" ADD COLUMN "conferidos" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "origemIA" JSONB,
ADD COLUMN "sugestoesIA" JSONB;
