// Execute com o teste parado. Preserva a sessão anterior em vez de apagá-la.
import { rename, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const raiz = new URL("../.wwebjs_auth/", import.meta.url);
const origem = new URL("session-teste-clinica/", raiz);
try {
  await stat(origem);
  const destino = new URL(`session-teste-clinica-backup-${Date.now()}/`, raiz);
  await rename(origem, destino);
  console.log("Sessão local anterior arquivada. Execute npm run dev:whatsapp-web e escaneie o novo QR Code.");
} catch (erro) {
  if (erro.code === "ENOENT") {
    console.log("Não há sessão anterior. Execute npm run dev:whatsapp-web para conectar.");
  } else {
    console.error(`Não foi possível renovar a sessão em ${fileURLToPath(origem)}. Pare o teste com Ctrl+C e tente novamente. Código: ${erro.code}`);
    process.exitCode = 1;
  }
}
