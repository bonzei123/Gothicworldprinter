#!/bin/sh
set -eu

# Persistent project cache (compose volume → /data)
DATA_DIR="${GPW_DATA_DIR:-/data}"
mkdir -p "${DATA_DIR}/projects"

# Converter API on loopback; nginx fronts UI + /api on :80
python3 -m uvicorn app:app --app-dir /opt/converter --host 127.0.0.1 --port 8080 &
UVICORN_PID=$!

nginx -g 'daemon off;' &
NGINX_PID=$!

term() {
  kill -TERM "$UVICORN_PID" "$NGINX_PID" 2>/dev/null || true
  wait "$UVICORN_PID" "$NGINX_PID" 2>/dev/null || true
}
trap term INT TERM

# Prefer nginx health; if either dies, exit
while kill -0 "$UVICORN_PID" 2>/dev/null && kill -0 "$NGINX_PID" 2>/dev/null; do
  sleep 2
done

echo "A service exited — shutting down." >&2
term
exit 1
