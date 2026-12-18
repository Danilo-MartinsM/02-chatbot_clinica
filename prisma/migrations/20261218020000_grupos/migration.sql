-- Aba Grupos (18/12): grupos do WhatsApp e suas mensagens, separados das conversas (a IA não usa).
-- CreateTable
CREATE TABLE "Grupo" (
    "id" SERIAL NOT NULL,
    "setorId" INTEGER NOT NULL,
    "jid" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "participantes" INTEGER NOT NULL DEFAULT 0,
    "ultimaMensagemEm" TIMESTAMP(3),
    "naoLidas" INTEGER NOT NULL DEFAULT 0,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Grupo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MensagemGrupo" (
    "id" SERIAL NOT NULL,
    "grupoId" INTEGER NOT NULL,
    "idExterno" TEXT,
    "autorNome" TEXT,
    "autorTelefone" TEXT,
    "daClinica" BOOLEAN NOT NULL DEFAULT false,
    "atendenteId" INTEGER,
    "texto" TEXT NOT NULL,
    "tipo" "TipoMensagem" NOT NULL DEFAULT 'TEXTO',
    "anexoArquivo" TEXT,
    "anexoMime" TEXT,
    "anexoNome" TEXT,
    "anexoTamanho" INTEGER,
    "statusEntrega" "StatusEntrega",
    "erroEntrega" TEXT,
    "enviadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MensagemGrupo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Grupo_setorId_jid_key" ON "Grupo"("setorId", "jid");

-- CreateIndex
CREATE INDEX "MensagemGrupo_grupoId_enviadaEm_idx" ON "MensagemGrupo"("grupoId", "enviadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "MensagemGrupo_grupoId_idExterno_key" ON "MensagemGrupo"("grupoId", "idExterno");

-- AddForeignKey
ALTER TABLE "Grupo" ADD CONSTRAINT "Grupo_setorId_fkey" FOREIGN KEY ("setorId") REFERENCES "Setor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MensagemGrupo" ADD CONSTRAINT "MensagemGrupo_grupoId_fkey" FOREIGN KEY ("grupoId") REFERENCES "Grupo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MensagemGrupo" ADD CONSTRAINT "MensagemGrupo_atendenteId_fkey" FOREIGN KEY ("atendenteId") REFERENCES "Atendente"("id") ON DELETE SET NULL ON UPDATE CASCADE;

