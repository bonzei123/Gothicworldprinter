# Gothic Print Worlds — Vite UI + ZenKit converter (single container, Synology-friendly)
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public ./public
COPY src ./src

RUN npm run build

FROM python:3.12-slim-bookworm AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx wget libstdc++6 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/converter
COPY converter/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY converter/ ./
COPY scripts/start.sh /usr/local/bin/gpw-start.sh
RUN chmod +x /usr/local/bin/gpw-start.sh

COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
COPY --from=build /app/dist /usr/share/nginx/html
COPY fixtures /usr/share/nginx/html/fixtures

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["/usr/local/bin/gpw-start.sh"]
