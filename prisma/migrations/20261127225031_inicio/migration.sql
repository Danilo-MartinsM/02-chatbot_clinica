-- CreateEnum
CREATE TYPE "StatusAtendimento" AS ENUM ('IA_ATENDENDO', 'AGUARDANDO', 'EM_ATENDIMENTO', 'FECHADO');

-- CreateEnum
CREATE TYPE "Remetente" AS ENUM ('CONTATO', 'IA', 'ATENDENTE');

-- CreateEnum
CREATE TYPE "TipoContato" AS ENUM ('FAMILIAR', 'MEDICO', 'PACIENTE');

-- CreateTable
CREATE TABLE "Setor" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "telefoneWhatsapp" TEXT NOT NULL,
    "whatsappPhoneNumberId" TEXT,

    CONSTRAINT "Setor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Atendente" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "usuario" TEXT NOT NULL,
    "senhaHash" TEXT NOT NULL,
    "email" TEXT,
    "admin" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "setorId" INTEGER NOT NULL,

    CONSTRAINT "Atendente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contato" (
    "id" SERIAL NOT NULL,
    "nome" TEXT,
    "telefone" TEXT NOT NULL,
    "tipo" "TipoContato",
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Contato_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Paciente" (
    "id" SERIAL NOT NULL,
    "nome" TEXT NOT NULL,
    "cpf" TEXT,
    "numeroCarteirinha" TEXT,
    "endereco" TEXT,
    "dataNascimento" TIMESTAMP(3),

    CONSTRAINT "Paciente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vinculo" (
    "contatoId" INTEGER NOT NULL,
    "pacienteId" INTEGER NOT NULL,
    "parentesco" TEXT,
    "principal" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Vinculo_pkey" PRIMARY KEY ("contatoId","pacienteId")
);

-- CreateTable
CREATE TABLE "Atendimento" (
    "id" SERIAL NOT NULL,
    "status" "StatusAtendimento" NOT NULL DEFAULT 'IA_ATENDENDO',
    "setorId" INTEGER NOT NULL,
    "atendenteId" INTEGER,
    "contatoId" INTEGER NOT NULL,
    "pacienteId" INTEGER,
    "urgente" BOOLEAN NOT NULL DEFAULT false,
    "resumoIA" TEXT,
    "dadosColetados" JSONB,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aguardandoDesde" TIMESTAMP(3),
    "fechadoEm" TIMESTAMP(3),

    CONSTRAINT "Atendimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Mensagem" (
    "id" SERIAL NOT NULL,
    "atendimentoId" INTEGER NOT NULL,
    "remetente" "Remetente" NOT NULL,
    "atendenteId" INTEGER,
    "texto" TEXT NOT NULL,
    "enviadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idExterno" TEXT,

    CONSTRAINT "Mensagem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Setor_telefoneWhatsapp_key" ON "Setor"("telefoneWhatsapp");

-- CreateIndex
CREATE UNIQUE INDEX "Setor_whatsappPhoneNumberId_key" ON "Setor"("whatsappPhoneNumberId");

-- CreateIndex
CREATE UNIQUE INDEX "Atendente_usuario_key" ON "Atendente"("usuario");

-- CreateIndex
CREATE UNIQUE INDEX "Contato_telefone_key" ON "Contato"("telefone");

-- CreateIndex
CREATE UNIQUE INDEX "Paciente_cpf_key" ON "Paciente"("cpf");

-- CreateIndex
CREATE INDEX "Atendimento_setorId_status_idx" ON "Atendimento"("setorId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Mensagem_idExterno_key" ON "Mensagem"("idExterno");

-- CreateIndex
CREATE INDEX "Mensagem_atendimentoId_enviadaEm_idx" ON "Mensagem"("atendimentoId", "enviadaEm");

-- AddForeignKey
ALTER TABLE "Atendente" ADD CONSTRAINT "Atendente_setorId_fkey" FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vinculo" ADD CONSTRAINT "Vinculo_contatoId_fkey" FOREIGN KEY ("contatoId") REFERENCES "Contato"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vinculo" ADD CONSTRAINT "Vinculo_pacienteId_fkey" FOREIGN KEY ("pacienteId") REFERENCES "Paciente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_setorId_fkey" FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_atendenteId_fkey" FOREIGN KEY ("atendenteId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_contatoId_fkey" FOREIGN KEY ("contatoId") REFERENCES "Contato"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Atendimento" ADD CONSTRAINT "Atendimento_pacienteId_fkey" FOREIGN KEY ("pacienteId") REFERENCES "Paciente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mensagem" ADD CONSTRAINT "Mensagem_atendimentoId_fkey" FOREIGN KEY ("atendimentoId") REFERENCES "Atendimento"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mensagem" ADD CONSTRAINT "Mensagem_atendenteId_fkey" FOREIGN KEY ("atendenteId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
