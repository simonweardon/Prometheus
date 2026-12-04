#!/bin/sh
# Starts the Node portal on loopback and nginx on $PORT. nginx serves the
# marketing site and proxies /admin, /portal, and /webhooks to Node.
set -e

: "${PORT:=8080}"
: "${BACKEND_PORT:=3001}"
: "${BACKEND_ORIGIN:=http://127.0.0.1:3001}"
: "${NGINX_RESOLVER:=127.0.0.11}"
: "${DATA_DIR:=/data}"
: "${DB_PATH:=/data/portal.db}"
export PORT BACKEND_ORIGIN NGINX_RESOLVER DATA_DIR DB_PATH

# A previously baked-in JWT default must not become the session secret.
if [ -z "$SESSION_SECRET" ] && [ -n "$JWT_SECRET" ] && [ "$JWT_SECRET" != "please-change-this-in-production" ]; then
  export SESSION_SECRET="$JWT_SECRET"
fi

mkdir -p /etc/nginx/conf.d
envsubst '${PORT} ${BACKEND_ORIGIN} ${NGINX_RESOLVER}' \
  < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf
rm -f /etc/nginx/sites-enabled/default

mkdir -p "$DATA_DIR" "$(dirname "$DB_PATH")"
cd /usr/src/app/backend
PORT="$BACKEND_PORT" node db/migrate.js
PORT="$BACKEND_PORT" node server.js &
backend_pid=$!

trap 'kill "$backend_pid" 2>/dev/null' TERM INT

echo "Waiting for backend on :${BACKEND_PORT}..."
i=0
while [ "$i" -lt 30 ]; do
  if node -e "require('http').get(process.argv[1],r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" "http://127.0.0.1:${BACKEND_PORT}/health" 2>/dev/null; then
    echo "Backend is up."
    break
  fi
  i=$((i + 1))
  sleep 1
done

exec nginx -g 'daemon off;'
