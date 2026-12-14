// Execute com o teste parado. Arquiva (não apaga) os logins salvos do WhatsApp de teste:
// um por setor ("setor-N", na pasta .whatsapp-sessoes).
// No dia a dia não precisa: use Conectar/Desconectar no painel (Configurações > WhatsApp).
import { readdir, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const raiz = new URL("../.whatsapp-sessoes/", import.meta.url);
let pastas = [];
try {
  pastas = (await readdir(raiz, { withFileTypes: true }))
    .filter((p) => p.isDirectory() && /^setor-\d+$/.test(p.name))
    .map((p) => p.name);
} catch (erro) {
  if (erro.code !== "ENOENT") throw erro;
}
if (!pastas.length) console.log("Não há login salvo. Execute npm run dev:whatsapp-web e conecte pelo painel.");
for (const nome of pastas) {
  try {
    await rename(new URL(`${nome}/`, raiz), new URL(`${nome}-backup-${Date.now()}/`, raiz));
    console.log(`Login ${nome} arquivado.`);
  } catch (erro) {
    console.error(`Não foi possível arquivar ${fileURLToPath(new URL(nome, raiz))}. Pare o teste com Ctrl+C e tente novamente. Código: ${erro.code}`);
    process.exitCode = 1;
  }
}
if (pastas.length && !process.exitCode) console.log("Execute npm run dev:whatsapp-web e conecte os números pelo painel (Configurações > WhatsApp).");
