-- Índice da aba Resolvidos (13/12/2026).
-- Troca o índice (setorId, status) por (setorId, status, fechadoEm): ele continua servindo
-- às listas das abas e também já entrega os resolvidos na ordem "mais recentes primeiro".
-- Só mexe em índices: NENHUM dado é alterado ou apagado.

-- DropIndex
DROP INDEX "Atendimento_setorId_status_idx";

-- CreateIndex
CREATE INDEX "Atendimento_setorId_status_fechadoEm_idx" ON "Atendimento"("setorId", "status", "fechadoEm");
