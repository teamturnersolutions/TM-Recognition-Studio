# Stage 1: Deterministic frontend build (pinned Node Alpine version)
FROM node:22.14.0-alpine3.21 AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts ./
COPY public ./public
COPY scripts ./scripts
COPY src ./src

# Non-secret public runtime endpoints (production defaults; overrideable via --build-arg)
ARG VITE_APP_ENV="production"
ARG VITE_PUBLICATION_API_URL="https://tm-publish-api-111995386218.us-east1.run.app"
ARG VITE_PUBLICATION_STORAGE_BASE_URL="https://storage.googleapis.com/tm-spotlight-publications-111995386218"
ARG VITE_PUBLICATION_BUCKET="tm-spotlight-publications-111995386218"
ARG VITE_ALLOWED_DCS="546,582,820"
ARG VITE_SIGNAGE_REFRESH_HOURS="6"
ARG VITE_SIGNAGE_SLIDE_DURATION_SECONDS="15"
ARG VITE_PUBLIC_APP_ORIGIN="https://teamturnersolutions.com"

ENV VITE_APP_ENV=${VITE_APP_ENV} \
    VITE_PUBLICATION_API_URL=${VITE_PUBLICATION_API_URL} \
    VITE_PUBLICATION_STORAGE_BASE_URL=${VITE_PUBLICATION_STORAGE_BASE_URL} \
    VITE_PUBLICATION_BUCKET=${VITE_PUBLICATION_BUCKET} \
    VITE_ALLOWED_DCS=${VITE_ALLOWED_DCS} \
    VITE_SIGNAGE_REFRESH_HOURS=${VITE_SIGNAGE_REFRESH_HOURS} \
    VITE_SIGNAGE_SLIDE_DURATION_SECONDS=${VITE_SIGNAGE_SLIDE_DURATION_SECONDS} \
    VITE_PUBLIC_APP_ORIGIN=${VITE_PUBLIC_APP_ORIGIN}

RUN npm run build

# Stage 2: Hardened non-root Nginx Alpine runtime (pinned version)
FROM nginxinc/nginx-unprivileged:1.27.4-alpine3.21 AS runtime

COPY --chown=101:101 nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=101:101 /app/dist /usr/share/nginx/html

USER 101:101
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
