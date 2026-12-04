// Importado PRIMEIRO por testes que precisam do provedor "web" (que permite editar e apagar).
// Precisa ser um arquivo separado porque os "import" rodam antes do resto do arquivo de teste:
// assim a variável já está trocada quando o envio.js lê qual provedor está ligado.
// (Cada arquivo de teste roda num processo próprio, então isto não afeta os outros.)
// As conversas dos testes são do SIMULADOR: nada tenta falar com um WhatsApp de verdade.
process.env.WHATSAPP_PROVEDOR = "web";
