# --- build stage ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- runtime stage ---
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
# migrate/seed run the COMPILED js (dist/db/*.js), so no ts-node in the image.
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
EXPOSE 3000 4000
# Default for single-service hosts (Render etc.): migrate, seed, then start the
# API — with EMBED_WORKER=true the worker runs in this process too. docker-compose
# overrides this command per service.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/db/seed.js && node dist/main.js"]
