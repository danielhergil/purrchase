# Self-host image. TLS belongs in a reverse proxy (Caddy, nginx, Traefik) in front of this.

# 1. Panel (static files). Only dist reaches the final image.
FROM node:22.16-alpine AS panel
WORKDIR /panel
COPY dashboard/package.json dashboard/package-lock.json ./
RUN npm ci
COPY dashboard ./
RUN npm run build

# 2. Server.
FROM node:22.16-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY migrations ./migrations
COPY certs ./certs
COPY --from=panel /panel/dist ./dashboard/dist
ENV HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/data/subs.db NODE_ENV=production
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "--experimental-strip-types", "--no-warnings", "src/node.ts"]
