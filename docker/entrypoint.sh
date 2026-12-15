#!/bin/sh
# Starts Photon in server mode under Electron with no display.
set -e
if [ -z "$LOCALCLAUDE_SECRET" ] && [ -z "$LOCALCLAUDE_SECRET_FILE" ]; then
  echo "Photon: set LOCALCLAUDE_SECRET (openssl rand -base64 32) in .env. It encrypts your data." >&2
  exit 1
fi

# Started as root (separate Linux users, see docs/self-hosting.md): set up photon-runas, the one
# program that may switch to a person's own Linux user, then run Photon itself unprivileged.
if [ "$(id -u)" = 0 ]; then
  RUN_UID=${LOCALCLAUDE_RUN_UID:-$(stat -c %u /data)}
  RUN_GID=${LOCALCLAUDE_RUN_GID:-$(stat -c %g /data)}
  if [ "$RUN_UID" = 0 ] || [ "$RUN_GID" = 0 ]; then
    echo "Photon: it won't run as root. Set LC_UID and LC_GID in .env to your user on this machine (id -u, id -g)." >&2
    exit 1
  fi
  if [ "$RUN_UID" -ge 50000 ] && [ "$RUN_UID" -le 59999 ]; then
    echo "Photon: uid $RUN_UID is in the range kept for people's own users (50000-59999)." >&2
    exit 1
  fi
  helper=/usr/local/lib/photon/photon-runas
  users=${LOCALCLAUDE_USERS_DIR:-${LOCALCLAUDE_WORKSPACE:-/workspace}/users}
  umask 022
  printf 'caller_uid=%s\ncaller_gid=%s\nuid_min=50000\nuid_max=59999\nusers_dir=%s\n' "$RUN_UID" "$RUN_GID" "$users" > /etc/photon-runas.conf
  chown root:root /etc/photon-runas.conf
  chmod 0644 /etc/photon-runas.conf
  chown root:"$RUN_GID" "$helper"
  chmod 4750 "$helper"
  for d in "$HOME" "$CLAUDE_CONFIG_DIR" "$users"; do
    if [ ! -d "$d" ]; then
      mkdir -p "$d"
      chown "$RUN_UID:$RUN_GID" "$d"
    fi
  done
  chmod 0751 "$users"
  exec setpriv --reuid "$RUN_UID" --regid "$RUN_GID" --clear-groups --inh-caps=-all \
    /usr/local/bin/localclaude-entrypoint "$@"
fi

mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR"
# --no-sandbox: Chromium's sandbox needs privileges a locked-down container doesn't give it;
# the container itself is the boundary here.
exec /app/node_modules/electron/dist/electron \
  --no-sandbox --ozone-platform=headless --disable-gpu --disable-dev-shm-usage \
  /app "$@"
