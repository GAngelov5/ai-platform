#!/bin/sh
# Signs the Google Meet notetaker in to its Google account, once.
#
# Opens a browser you reach at http://localhost:6080/vnc.html (this Mac only). Sign in to
# the notetaker's own Google account there. When Google shows you as signed in, Vexa saves
# the session to its storage and every Meet bot joins as that account. Run it again if
# meetings start failing with "signed out" (Google ends sessions that sit unused).
#
# Needs: the Meet install's settings in ~/work/vexa/.env.meet (see infra/vexa-meet/README.md).
# The upload uses the bot's own storage key (BOT_S3_*: this is what Vexa v0.12's sign-in tool
# reads), which may write only the bot's own folder, never the storage's root key.
set -eu
ENV_FILE="${VEXA_MEET_ENV:-$HOME/work/vexa/.env.meet}"
IMAGE="${VEXA_MEET_IMAGE:-vexa-meet-lite:v012}"
NETWORK="${VEXA_NETWORK:-vexa-lite-net}"
envv() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2-; }

docker rm -f vexa-meet-signin >/dev/null 2>&1 || true
echo "Open http://localhost:6080/vnc.html?autoconnect=1&resize=scale in your browser and sign in."
echo "Waiting up to 20 minutes..."
exec docker run --rm --name vexa-meet-signin --network "$NETWORK" --shm-size=1g \
  -p 127.0.0.1:6080:6080 \
  -e AUTH_PLATFORM=google \
  -e LOGIN_TIMEOUT_MS=1200000 \
  -e BOT_USERDATA_S3_PATH="$(envv BOT_USERDATA_S3_PATH)" \
  -e BOT_S3_ENDPOINT="$(envv BOT_S3_ENDPOINT)" \
  -e BOT_S3_BUCKET="$(envv BOT_S3_BUCKET)" \
  -e BOT_S3_ACCESS_KEY="$(envv BOT_S3_ACCESS_KEY)" \
  -e BOT_S3_SECRET_KEY="$(envv BOT_S3_SECRET_KEY)" \
  -e AWS_DEFAULT_REGION=us-east-1 \
  --entrypoint /bin/sh "$IMAGE" -c '
    Xvfb :99 -screen 0 1280x900x24 >/dev/null 2>&1 &
    export DISPLAY=:99
    sleep 1
    x11vnc -display :99 -forever -shared -nopw -localhost -rfbport 5900 -quiet >/dev/null 2>&1 &
    websockify --web /usr/share/novnc 6080 localhost:5900 >/dev/null 2>&1 &
    cd /app/core/meetings/modules/remote-browser && exec node dist/provision-cli.js'
