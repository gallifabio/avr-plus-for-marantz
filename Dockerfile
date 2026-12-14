# ---- Build the Angular app ----
FROM --platform=$BUILDPLATFORM node:26-alpine AS web
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
ARG APP_VERSION=0.0.0-docker
RUN npx ng build --define "APP_VERSION='${APP_VERSION}'"

# ---- Install server production dependencies ----
FROM --platform=$BUILDPLATFORM node:26-alpine AS server-deps
WORKDIR /srv
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- Runtime ----
FROM node:26-alpine
ENV NODE_ENV=production PORT=3000 PUBLIC_DIR=/srv/public
WORKDIR /srv
COPY --from=server-deps /srv/node_modules ./node_modules
COPY server/package.json ./
COPY server/src ./src
COPY --from=web /src/app/dist/avr-plus/browser ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "src/index.js"]
