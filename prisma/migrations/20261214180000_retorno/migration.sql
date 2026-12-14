-- Retorno: o contato voltou a escrever logo depois de a atendente encerrar
ALTER TYPE "ResultadoTriagem" ADD VALUE 'RETORNO';

-- Quantos minutos depois do encerramento ainda conta como "retorno" (0 = desligado)
ALTER TABLE "Setor" ADD COLUMN "minutosRetorno" INTEGER NOT NULL DEFAULT 10;

-- De qual conversa encerrada esta veio
ALTER TABLE "Atendimento" ADD COLUMN "retornoDeId" INTEGER;
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_retornoDeId_fkey"
  FOREIGN KEY ("retornoDeId") REFERENCES "Atendimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;
