# Hardened non-root Cloud Run Publishing API container (pinned Node 22 Alpine)
# Node 22.14 natively runs TypeScript with --experimental-strip-types and zero third-party runtime packages.
FROM node:22.14.0-alpine3.21

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src

USER node
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "--experimental-strip-types", "src/server.ts"]
