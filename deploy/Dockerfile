# Imagem do servidor do Papo (API + aplicativo web). Contexto de build: a raiz do projeto.
#   docker build -f deploy/Dockerfile -t papo:latest .
FROM node:24-slim AS deps
WORKDIR /app
COPY papo/package.json papo/package-lock.json ./
# Só dependências de produção (sem PGlite nem PostgreSQL embutido, que são de desenvolvimento).
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    DOWNLOADS_DIR=/downloads
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY papo/package.json ./
COPY papo/server ./server
COPY papo/public ./public
COPY papo/scripts ./scripts
RUN mkdir -p /data /downloads && chown -R node:node /data /downloads
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>r.json()).then(j=>process.exit(j.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
