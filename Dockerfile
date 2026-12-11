# syntax=docker/dockerfile:1
# ---- deps: install production packages only (no native modules needed: SQLite is built into Node)
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ---- runtime
FROM node:24-alpine
LABEL org.opencontainers.image.title="NoteNexus" \
      org.opencontainers.image.description="College notes, blogs, news and chat (PWA)" \
      org.opencontainers.image.source="https://github.com/hitmancoder6961234-coder/Chat_Hub"
# tini = proper signal handling; su-exec = drop from root to the node user after fixing folder ownership
RUN apk add --no-cache tini su-exec
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 755 /usr/local/bin/entrypoint.sh && mkdir -p /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/me" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "server/server.js"]
