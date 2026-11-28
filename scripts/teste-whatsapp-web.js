// Carrega as configurações existentes sem editar o .env da Meta.
import { loadEnvFile } from "node:process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
loadEnvFile(".env");
try { Object.assign(process.env, parseEnv(readFileSync(".env.whatsapp-web.local", "utf8"))); } catch (erro) { if (erro.code !== "ENOENT") throw erro; }
process.env.NODE_ENV = "development";
process.env.WHATSAPP_PROVEDOR = "web";
process.env.PORT = process.env.WHATSAPP_TESTE_PORT || "3001";
process.env.SIMULADOR = "0";
process.env.DIAS_GUARDA = ""; // Não executar limpeza do banco durante o teste.
await import("../src/server.js");
