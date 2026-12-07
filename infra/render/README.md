# Deploying to Render

[`render.yaml`](../../render.yaml) at the repository root is a Render Blueprint for a hosted demo.
Everything runs in Frankfurt.

| Resource | What it is |
|---|---|
| `platform-proxy` (web service) | The only public URL. Caddy ([Caddyfile](Caddyfile)) sends `/api` to the API and everything else to the web app. |
| `platform-web` (private service) | The Next.js app (`infra/docker/Dockerfile`, image `web`). |
| `platform-api` (private service) | The API. It runs migrations before each deploy. A 10 GB disk at `/data` keeps meeting recordings and the protocol logo. |
| `platform-transcriber` (private service) | Bulgarian speech recognition. It needs 8 GB of RAM. A 20 GB disk at `/data` holds the model. |
| `platform-db` | PostgreSQL 17 with pgvector, reachable on the private network only. |

Render can't choose a stage of a multi-stage Dockerfile, but it passes each service's environment variables as build args. So `PLATFORM_IMAGE` and `TRANSCRIBER_IMAGE` pick the image, and Compose builds are unchanged.

Render mounts disks owned by root. The `api-render` and transcriber `render` images therefore start as root, hand the folders on the disk to the app user, and drop to that user (`infra/docker/render-start.sh`).

## Set up

1. **Push this repository to GitHub.**
2. **Create the Blueprint.** In the Render dashboard choose **New → Blueprint**, pick the repository, and fill in the values it asks for:
   - `PUBLIC_ORIGIN`: the proxy's URL, normally `https://platform-proxy.onrender.com`. If Render gives the service another address, correct this afterwards under the API's Environment.
   - `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`: a Google OAuth client ([docs/SIGN-IN.md](../../docs/SIGN-IN.md)).
   - `OIDC_ALLOWED_EMAILS`: who may sign in, comma-separated.
   - `MODEL_API_KEY`: the Gemini key.
3. **Add the redirect URI in Google Cloud.** Under the OAuth client's **Authorized redirect URIs**, add `<PUBLIC_ORIGIN>/api/auth/oidc/callback`.
4. **Wait for the transcriber's first start.** It downloads the model (about 4.6 GB) to its disk, which takes a few minutes. Transcription works once that is done.
5. **Optional: add the protocol logo.** Open the Shell of `platform-api` in the dashboard and run:

   ```sh
   mkdir -p /data/branding && echo '<base64 of the PNG>' | base64 -d > /data/branding/protocol-logo.png && chown -R node:node /data/branding
   ```

   Get the base64 on your machine with `base64 -i protocol-logo.png | pbcopy`. Protocols pick the logo up without a restart.
6. **Optional: load the synthetic Atlas documents for chat.** Run this in the same Shell:

   ```sh
   /usr/local/bin/render-start node /repo/apps/worker/dist/main.js seed
   ```

## Good to know

- **Settings are synthetic-demo settings.** `APP_ENV` is `development` because production needs a signed licence and a real knowledge source. Sign-in is Google only, since the synthetic identities would be open to anyone with the URL.
- **Data leaves the platform.** Recordings and transcripts stay on Render. Protocol writing sends the transcript to Gemini.
- **Brief downtime on deploys.** Services with a disk stop the old instance before starting the new one.
- **What's left out:**
  - The background worker and Valkey (scheduled knowledge ingest and workflows).
  - Google Calendar, Notion and Airtable connections: add their `*_CLIENT_ID` and `*_CLIENT_SECRET` and a `CONNECTION_ENCRYPTION_KEY`, as in `.env.example`.
  - The synthetic tracker MCP server.
- **The transcriber is the expensive part (4 CPUs, 8 GB).** Suspend it in the dashboard between demos. Nothing can be transcribed while it is suspended.
