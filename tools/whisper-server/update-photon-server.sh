#!/usr/bin/env bash
# Update a self-hosted Photon server to the latest version, then check that it can reach the
# Whisper server (tools/whisper-server). Run it in Photon's folder, the one with docker-compose.yml:
#
#   bash update-photon-server.sh [whisper-address]      (default http://192.168.0.33:8178)
#
# It changes nothing else: Photon's daily backups and your .env stay as they are.
set -euo pipefail
WHISPER="${1:-http://192.168.0.33:8178}"
WHISPER="${WHISPER%/}"
say() { printf '\033[36m==> %s\033[0m\n' "$*"; }

[ -f docker-compose.yml ] || { echo "Run this in Photon's folder (the one with docker-compose.yml)." >&2; exit 1; }
dc() { if docker compose version >/dev/null 2>&1; then docker compose "$@"; else sudo docker compose "$@"; fi; }

say "Now on Photon $(grep -m1 '"version"' package.json | tr -dc '0-9.')"
say 'Getting the latest code (git pull)'
git pull --ff-only
say "Building and restarting Photon $(grep -m1 '"version"' package.json | tr -dc '0-9.')"
dc up -d --build

say 'Waiting for Photon to start'
up=
for _ in $(seq 1 60); do
  if dc exec -T localclaude curl -fsS http://127.0.0.1:8080/healthz >/dev/null 2>&1; then up=1; break; fi
  sleep 3
done
[ "$up" = 1 ] || { dc logs --tail 40 localclaude; echo "Photon didn't come up. Its log is above." >&2; exit 1; }
say "Photon is running: $(dc exec -T localclaude node -p "require('/app/package.json').version")"

say "Checking that Photon reaches Whisper at $WHISPER (one second of silence)"
out=$(dc exec -T localclaude sh -c '
  python3 -c "import wave; w = wave.open(\"/tmp/photon-check.wav\", \"wb\"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(bytes(32000)); w.close()"
  curl -sS -m 60 -w "\nHTTP %{http_code} in %{time_total}s" -F file=@/tmp/photon-check.wav -F model=large-v3 -F response_format=json "$1/v1/audio/transcriptions"
  rm -f /tmp/photon-check.wav' sh "$WHISPER" 2>&1) || true
echo "$out"
if echo "$out" | grep -q 'HTTP 200'; then
  say 'Whisper answered. In Photon:'
  echo "   1. Admin → Features: turn on \"Voice typing with our own Whisper server\""
  echo "   2. Settings → General → Voice typing: Server address $WHISPER, then Check the server"
  echo "   3. Pick \"Whisper on our own server\" and talk"
else
  echo "Photon couldn't reach Whisper at $WHISPER. Is whisper-server running on that PC (start-whisper.cmd), and is that PC's network set to Private?" >&2
  exit 1
fi
