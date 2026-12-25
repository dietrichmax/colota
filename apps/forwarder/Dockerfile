FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
RUN npm prune --omit=dev --ignore-scripts && find node_modules -type f -iname 'licen[cs]e*' | sort | xargs tail -n +1 > licenses.txt

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:1999add58ac3e8267655ac284abb7a518edd4bc39c2d41fa77beb50844421661
LABEL org.opencontainers.image.title="colota-forwarder" \
      org.opencontainers.image.description="Forwards location updates from Colota or OwnTracks to several backends at once" \
      org.opencontainers.image.url="https://colota.app" \
      org.opencontainers.image.documentation="https://colota.app/docs/integrations/forwarder/" \
      org.opencontainers.image.source="https://github.com/dietrichmax/colota" \
      org.opencontainers.image.vendor="Max Dietrich" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist /app/licenses.txt /app/LICENSE ./
EXPOSE 3000
CMD ["server.cjs"]
