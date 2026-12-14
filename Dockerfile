# Convene: one container that serves the web app, the API and real-time signaling.
# Build:  docker build -t convene .
# Run:    docker run -p 4000:4000 -v convene-data:/data convene

# 1) Build the web app
FROM node:22-slim AS client
WORKDIR /app/client
COPY client/package*.json ./
COPY client/scripts ./scripts
RUN npm ci
COPY client/ ./
RUN npm run build

# 2) Runtime: Node server + built client
FROM node:22-slim
ENV NODE_ENV=production \
    PORT=4000 \
    DATA_DIR=/data
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=client /app/client/dist /app/client/dist
# SQLite database and the JWT secret live here: mount a persistent volume on it.
VOLUME /data
EXPOSE 4000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
