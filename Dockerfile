# FINORA: interfaz + API en un solo servicio. Los datos viven en /data (disco persistente).
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run build
ENV NODE_ENV=production PORT=8787 FINORA_DB=/data/finora.db
RUN mkdir -p /data
EXPOSE 8787
CMD ["npm", "start"]
