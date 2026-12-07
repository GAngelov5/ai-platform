#!/bin/sh
# Entry point of the API image on Render (render.yaml). Runs as root only long enough to hand the
# persistent disk's recordings folder to the node user, then runs the command as node.
set -eu

if [ -n "${MEETING_RECORDINGS_DIR:-}" ]; then
  mkdir -p "$MEETING_RECORDINGS_DIR"
  chown node:node "$MEETING_RECORDINGS_DIR"
fi

# Render gives a private service's address as host:port; the API wants a URL.
if [ -z "${TRANSCRIBER_API_URL:-}" ] && [ -n "${TRANSCRIBER_HOSTPORT:-}" ]; then
  export TRANSCRIBER_API_URL="http://$TRANSCRIBER_HOSTPORT"
fi

exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all "$@"
