# Google Meet notetaker (signed-in Vexa)

Google Meet turns away anonymous browser guests, so Meet gets its own Vexa Lite install
whose bots join **signed in to the notetaker's own Google account**. Teams and Zoom stay
on the main install (`VEXA_API_URL`, port 8056); the platform sends Meet links to this one
(`VEXA_MEET_API_URL`, port 8057).

Why a second install: Vexa's signed-in mode applies to every bot of an install, and one
signed-in account can be in one meeting at a time.

## Pieces

- `Dockerfile`: Vexa Lite v0.12 plus the AWS CLI, which signed-in bots use to restore and
  save the Google session. Build: `docker build -t vexa-meet-lite:v012 infra/vexa-meet`.
- `~/work/vexa/.env.meet` (outside the repo, secrets): the install's settings, including
  `BOT_AUTHENTICATED=true`, the session folder `BOT_USERDATA_S3_PATH=userdata/meet-notetaker-1`,
  and the bot's storage key `BOT_S3_*`. That key may read, write and delete only the session
  folder (a bucket policy on the shared `vexa-lite-storage`); it is not the storage's root key.
- `sign-in.sh`: signs the notetaker's Google account in, once.

## Start it

```bash
make -C ~/work/vexa/deploy/lite up ENV_FILE=$HOME/work/vexa/.env.meet IMAGE_NAME=vexa-meet-lite TAG=v012 \
  APP_CONTAINER=vexa-meet PG_CONTAINER=vexa-meet-postgres PG_VOLUME=vexa-meet-pgdata STATE_VOLUME=vexa-meet-state \
  HOST_GATEWAY_PORT=8057 HOST_TERMINAL_PORT=3002 HOST_AGENT_PORT=8101 \
  LOCAL_STT=1 WHISPER_MODEL=Systran/faster-whisper-small
```

It shares the main install's network, speech-to-text (`vexa-lite-whisper`) and storage, so
start the main install first.

## Sign the notetaker in (and again when Google signs it out)

1. Use a Google account made for the notetaker, never a personal one: the saved session gives
   full access to the account. Its name is what meeting participants see. Set its language to
   English (the bot reads Meet's screens in English).
2. Run `infra/vexa-meet/sign-in.sh`, open http://localhost:6080/vnc.html?autoconnect=1&resize=scale
   and sign in. It ends with `SUCCESS — 13 auth-essential items …`.

Each meeting the bot attends refreshes the saved session. A session left unused for weeks
may expire: a meeting then fails as signed out, and running `sign-in.sh` again fixes it.
