# Deploying to Render

[`render.yaml`](../../render.yaml) at the repository root is a Render Blueprint for a hosted demo.
Everything runs in Frankfurt.

| Resource | What it is |
|---|---|
| `platform-web` (web service) | The only public URL: the Next.js app (`infra/docker/Dockerfile`, image `web`). It forwards `/api` to the API over the private network ([`apps/web/app/api/[...path]/route.ts`](../../apps/web/app/api/%5B...path%5D/route.ts)), so the browser sees one site and sign-in cookies stay first-party. |
| `platform-api` (private service) | The API. It runs migrations before each deploy. A 1 GB disk at `/data` holds the protocol logo. |
| `platform-db` | PostgreSQL 17 with pgvector, reachable on the private network only. |

**Meetings run from transcripts people add.** People paste a transcript or choose a Teams, Zoom or Meet file (.txt, .vtt or .srt) on the Meetings page. Gemini then writes the protocol. The transcriber, which turns recordings into transcripts, isn't deployed: it needs 8 GB of memory (see "Adding the transcriber" below).

Render can't choose a stage of a multi-stage Dockerfile, but it passes each service's environment variables as build args. So `PLATFORM_IMAGE` picks the image, and Compose builds are unchanged.

Render mounts disks owned by root. The `api-render` image therefore starts as root, hands its folders on the disk to the `node` user, and drops to that user (`infra/docker/render-start.sh`).

## Set up

1. **Push this repository to GitHub.**
2. **Create the Blueprint.** In the Render dashboard choose **New → Blueprint**, pick the repository, and fill in the values it asks for:
   - `PUBLIC_ORIGIN`: the web app's URL, normally `https://platform-web.onrender.com`. If Render gives the service another address, correct this afterwards under the API's Environment.
   - `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`: a Google OAuth client ([docs/SIGN-IN.md](../../docs/SIGN-IN.md)).
   - `OIDC_ALLOWED_EMAILS`: who may sign in, comma-separated.
   - `MODEL_API_KEY`: the Gemini key.
3. **Add the redirect URI in Google Cloud.** Under the OAuth client's **Authorized redirect URIs**, add `<PUBLIC_ORIGIN>/api/auth/oidc/callback`. While the OAuth consent screen is in testing mode, add each person who signs in as a test user too.
4. **Optional: add the protocol logo.** Open the Shell of `platform-api` in the dashboard and run:

   ```sh
   mkdir -p /data/branding && echo '<base64 of the PNG>' | base64 -d > /data/branding/protocol-logo.png && chown -R node:node /data/branding
   ```

   Get the base64 on your machine with `base64 -i protocol-logo.png | pbcopy`. Protocols pick the logo up without a restart.
5. **Optional: load the synthetic Atlas documents for chat.** Run this in the same Shell:

   ```sh
   /usr/local/bin/render-start node /repo/apps/worker/dist/main.js seed
   ```

## Coming from the earlier Blueprint

The first version of `render.yaml` had a Caddy service, `platform-proxy`, in front, and `platform-web` was a private service. Render can't turn a private service into a web service. If you created that Blueprint, delete `platform-proxy` and `platform-web` in the dashboard, then **Sync** the Blueprint: it creates the new public `platform-web`. Then set the API's `PUBLIC_ORIGIN` to the new URL and update the Google redirect URI to match.

## Good to know

- **Settings are synthetic-demo settings.** `APP_ENV` is `development` because production needs a signed licence and a real knowledge source. Sign-in is Google only, since the synthetic identities would be open to anyone with the URL.
- **Data leaves the platform.** Transcripts and protocols stay on Render. Protocol writing sends the transcript to Gemini.
- **Plans are the smallest paid ones.** That's 0.5 CPU and 512 MB for each of the two services, and 256 MB for the database. If the API runs out of memory, raise `platform-api` to `1c-2g`.
- **Brief downtime on deploys.** The API has a disk, so Render stops the old instance before starting the new one.
- **What's left out:**
  - The transcriber.
  - The background worker and Valkey (scheduled knowledge ingest and workflows).
  - Google Calendar, Notion and Airtable connections: add their `*_CLIENT_ID` and `*_CLIENT_SECRET` and a `CONNECTION_ENCRYPTION_KEY`, as in `.env.example`.
  - The synthetic tracker MCP server.

## Adding the transcriber

The transcriber does Bulgarian speech recognition for uploaded and browser-made recordings. Its image already has a Render variant (`services/transcriber/Dockerfile`, build arg `TRANSCRIBER_IMAGE=render`). That variant keeps the 4.6 GB model on a disk at `/data`.

To add it to `render.yaml`:

1. **Add a private service** `platform-transcriber`:
   - `dockerfilePath: ./services/transcriber/Dockerfile` and `dockerContext: ./services/transcriber`
   - plan `4c-8g`, with a 20 GB disk at `/data`
   - env `TRANSCRIBER_IMAGE=render` and `PORT=8090`
2. **Share a key between the two services.** Add an env group with `TRANSCRIBER_API_KEY` (`generateValue: true`) to both the transcriber and the API.
3. **Point the API at the transcriber.** On the API, add `TRANSCRIBER_HOSTPORT` from the transcriber's `hostport`; `render-start` turns it into `TRANSCRIBER_API_URL`. Also add `MEETING_RECORDINGS_DIR=/data/meeting-recordings` and enlarge the API's disk.

Suspend the transcriber between demos: Render bills it while it runs.
