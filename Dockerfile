# Marketing site (nginx) and the proposal portal (Node) in one image.
# Railway builds this Dockerfile because the repo has one. nginx listens on
# $PORT and proxies /admin, /portal, /webhooks, and /health to Node on loopback.
FROM node:20-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends nginx gettext-base \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app/backend
COPY backend/package*.json ./
RUN npm install --omit=dev
COPY backend/ ./

COPY First /usr/share/nginx/html/index.html
COPY nginx.conf /etc/nginx/templates/default.conf.template
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENV PORT=8080 \
    BACKEND_PORT=3001 \
    BACKEND_ORIGIN=http://127.0.0.1:3001 \
    NGINX_RESOLVER=127.0.0.11 \
    DATA_DIR=/data \
    DB_PATH=/data/portal.db \
    NODE_ENV=production

EXPOSE 8080
CMD ["docker-entrypoint.sh"]
