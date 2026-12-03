# Gothic Print Worlds — Vite UI + ZenKit converter (single container, Synology-friendly)
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public ./public
COPY src ./src

RUN npm run build

# Debian trixie (GCC 14 libstdc++) provides GLIBCXX_3.4.32+ required by
# zenkit's prebuilt linux-x64.so. Bookworm's libstdc++ tops out earlier and
# crashes the converter on Synology / older Docker hosts that do not inject
# a newer host libstdc++ into the container.
FROM python:3.12-slim-trixie AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx wget libstdc++6 ca-certificates binutils \
  && LIBSTDCPP="$(ls /lib/x86_64-linux-gnu/libstdc++.so.6 /usr/lib/x86_64-linux-gnu/libstdc++.so.6 2>/dev/null | head -1)" \
  && test -n "$LIBSTDCPP" \
  && strings "$LIBSTDCPP" | grep -q 'GLIBCXX_3.4.32' \
  && echo "OK: $LIBSTDCPP provides GLIBCXX_3.4.32" \
  && apt-get purge -y binutils \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/converter
COPY converter/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
  && python -c "import zenkit; print('OK: zenkit native .so loaded')"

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
