-- Página Contatos (16/12): o plano (convênio) do paciente passa a ficar no cadastro.
-- Só acrescenta uma coluna vazia: nada que já existe muda.
-- AlterTable
ALTER TABLE "Paciente" ADD COLUMN "plano" TEXT;
