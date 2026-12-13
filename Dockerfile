# ============================================================
# Dockerfile — a "receita" para montar a imagem do servidor.
# Imagem = um pacote com o Node, as dependências e o nosso código,
# que roda igual em qualquer máquina com Docker.
#
# Usado pelo docker-compose.producao.yml (veja o GUIA.md, seção 6).
# ============================================================

# Node 24 em Debian "slim" (o Prisma precisa do OpenSSL, que instalamos abaixo)
FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

# 1º só os arquivos de dependências: assim o Docker reaproveita esta etapa
# enquanto o package.json não mudar (montagens bem mais rápidas)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# 2º o resto do código e o "cliente" do Prisma gerado a partir do schema
COPY prisma ./prisma
RUN npx prisma generate
COPY src ./src
COPY public ./public
# Informações fixas da clínica para a IA (config/informacoes-clinica.txt, fora do git: copie para o servidor)
COPY config ./config
COPY scripts ./scripts

# Pasta dos anexos (fotos, áudios, documentos). Fica num "volume" (veja o
# docker-compose.producao.yml) para não sumir quando a imagem for refeita.
# chown: o usuário "node" precisa poder escrever nela.
RUN mkdir -p /app/uploads && chown node:node /app/uploads

# Não roda como administrador do container (mais seguro): usa o usuário "node"
USER node

EXPOSE 3000
# Ao ligar: aplica as migrações pendentes no banco e liga o servidor
CMD ["npm", "run", "start:producao"]
