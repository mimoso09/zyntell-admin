#!/bin/sh
# Si arranca como root (volúmenes nuevos de EasyPanel son de root), deja la
# carpeta de datos al usuario "node" y continúa sin privilegios.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/app/data}"
  chown -R node:node "${DATA_DIR:-/app/data}"
  exec setpriv --reuid=node --regid=node --init-groups "$0" "$@"
fi
exec "$@"
