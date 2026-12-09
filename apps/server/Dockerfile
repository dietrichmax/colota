# Built from the repository root (`docker build -f apps/server/Dockerfile .`), so the web UI can import packages/shared.
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS builder
WORKDIR /app/apps/server
COPY apps/server/package*.json apps/server/.npmrc ./
RUN npm ci
COPY packages/shared/src /app/packages/shared/src
COPY apps/server ./
RUN npm run build

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9
LABEL org.opencontainers.image.source="https://github.com/dietrichmax/colota"
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/apps/server/dist/server.cjs /app/apps/server/dist/admin.cjs ./
COPY --from=builder /app/apps/server/dist/web ./web
EXPOSE 3000
CMD ["server.cjs"]
