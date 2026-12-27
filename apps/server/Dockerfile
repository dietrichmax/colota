# Built from the repository root (`docker build -f apps/server/Dockerfile .`), so the server and the web UI can import packages/shared.
# The bundles are plain JavaScript, so both platforms share one build without emulation.
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app/apps/server
COPY apps/server/package*.json apps/server/.npmrc ./
RUN npm ci
COPY packages/shared/src /app/packages/shared/src
COPY apps/server ./
RUN npm run build

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
LABEL org.opencontainers.image.title="Colota Server" \
      org.opencontainers.image.description="Self-hosted, end-to-end encrypted location history for the Colota app" \
      org.opencontainers.image.url="https://colota.app" \
      org.opencontainers.image.documentation="https://colota.app/docs/integrations/colota-server/" \
      org.opencontainers.image.source="https://github.com/dietrichmax/colota" \
      org.opencontainers.image.vendor="Max Dietrich" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
WORKDIR /app
ENV NODE_ENV=production
COPY LICENSE ./
COPY --from=builder /app/apps/server/dist/server.cjs /app/apps/server/dist/admin.cjs ./
COPY --from=builder /app/apps/server/dist/web ./web
EXPOSE 3000
CMD ["server.cjs"]
