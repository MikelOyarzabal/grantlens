# Build context: the repo root (docker-compose.yml), so the image can include the web client.
# Files sent to the build: gateway/Dockerfile.dockerignore.

# ---------- Stage 1: build the SPA (client/) ----------
FROM node:24-alpine AS client
WORKDIR /client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
# tsc (type check) + vite build -> /client/dist
RUN npm run build

# ---------- Stage 2: the gateway, serving the API and the built SPA ----------
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --omit=dev
COPY gateway/src ./src
COPY --from=client /client/dist ./public
ENV CLIENT_DIR=/app/public
USER node
EXPOSE 8080
CMD ["node", "src/index.js"]
