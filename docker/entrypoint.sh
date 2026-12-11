#!/bin/sh
# A bind-mounted folder (./data on the host) is usually created by root.
# Fix its ownership once, then run the app as the unprivileged "node" user.
set -e
DATA="${DATA_DIR:-/app/data}"
mkdir -p "$DATA/uploads"
if [ "$(id -u)" = "0" ]; then
  if [ "$(stat -c %u "$DATA")" != "$(id -u node)" ] || [ "$(stat -c %u "$DATA/uploads")" != "$(id -u node)" ]; then
    chown -R node:node "$DATA"
  fi
  exec su-exec node "$@"
fi
exec "$@"
