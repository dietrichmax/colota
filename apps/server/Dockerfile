FROM node:26-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS builder
WORKDIR /app
COPY package*.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build

FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
LABEL org.opencontainers.image.source="https://github.com/dietrichmax/colota"
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist/server.cjs /app/dist/admin.cjs ./
COPY --from=builder /app/dist/web ./web
EXPOSE 3000
CMD ["server.cjs"]
