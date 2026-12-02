# max_with_a_camera — Editorial Portfolio & Client Photo Delivery Platform

A modern, editorial-grade photography portfolio and two-stage client photo delivery application backed by **Cloudflare Workers / Pages**, **Cloudflare D1 SQLite** (metadata, likes, comments, delivery tokens, analytics), and a self-hosted **Buffalo NAS Gateway API** (`https://nas.maxwithacamera.date`) bridged via Termux for unlimited photo storage with zero cloud object storage fees.

---

## Architecture Highlights

- **Public Editorial Portfolio (`/`) & Active Galleries (`/galleries`)**: Curated showcase of Max's selected photography stored under `portfolio/` on the Buffalo NAS, manageable from `/admin` with one-click **Import from NAS** sync and bulk metadata tagging.
- **Stage 1 — Proofing & Selection (`/g/:slug`)**: Watermarked WebP previews (`max-width: 1600px`, 82% quality) served directly from `${NAS_GATEWAY_URL}/public/${NAS_PROJECT_NAME}/<slug>/previews/<filename>`, optional client access PIN, 4 configurable Hero layouts, per-photo 4-button action bar (Like, Dislike, Comment, Proof Download), named commenting persisted in `localStorage`, and a full-screen lightbox.
- **Stage 2 — Clean Final Delivery (`/deliver/:deliveryToken`)**: Private token-gated gallery streaming unwatermarked full-resolution originals from `${NAS_GATEWAY_URL}/api/download/<slug>/originals/<filename>` through the server-side proxy (`GET /api/deliver/:deliveryToken/photo/:photoId`), enforcing "Liked Photos Only" or "All Photos" scopes while keeping `NAS_API_KEY` strictly on the server.
- **Admin Studio Dashboard (`/admin`)**: Password-authenticated (`ADMIN_PASSWORD` + HTTP-only HMAC-SHA256 JWT cookie), browser-side HTML5 `<canvas>` watermarking, sequential 1-file-at-a-time NAS proxy uploading (`POST /api/upload`), safe chunked gallery deletion, live **Buffalo NAS & Termux Phone Telemetry** modal (latency chart, D1 storage breakdown, CPU/RAM/battery/thermal infographics), Adobe Lightroom **Copy Liked Filenames**, and **Export Standalone Site** archive download.
- **Offline Resilience**: If the Buffalo NAS gateway is unreachable (`502`/`503` or failed health probe), public portfolio, proofing, and delivery pages render a branded *"Gallery Temporarily Offline — Please Check Back Shortly"* banner with a Retry button instead of broken image icons.

---

## Cloudflare Deployment (D1 + Self-Hosted Buffalo NAS Gateway)

### 1. Apply the D1 Schema Migration

```bash
npm install
npx wrangler login
npx wrangler d1 execute max-with-a-camera-db --remote --file=./schema.sql
```

*(Note: `preview_bytes` and `original_bytes` columns are also added automatically on first request to existing D1 databases.)*

### 2. Configure Variables & Secrets in Cloudflare Dashboard

Open **Workers & Pages → `max-with-a-camera` → Settings**:

1. **Bindings**:
   - Keep **D1 database binding**: Variable name `DB` → `max-with-a-camera-db`.
   - Remove any legacy R2 bucket binding (`MEDIA_BUCKET`) and legacy `R2_*` variables.
2. **Variables and Secrets**:
   - **Plaintext Variables** (also defined in `wrangler.toml`):
     - `NAS_GATEWAY_URL` = `https://nas.maxwithacamera.date`
     - `NAS_PROJECT_NAME` = `photo-delivery`
   - **Encrypted Secrets**:
     - `NAS_API_KEY` = Your Buffalo NAS Gateway Bearer token
     - `ADMIN_PASSWORD` = Your studio password for `/admin`
     - `JWT_SECRET` = A 64-character random hex string (`openssl rand -hex 32`)
     - `RESEND_API_KEY` = *(Optional)* For booking inquiry email alerts

### 3. Build & Deploy

```bash
npm run build
npx wrangler deploy
```

---

## Local Development

- **Instant Local Preview (Express + SQLite)**:
  ```bash
  npm run dev
  ```
  Opens on `http://localhost:3000`. When `NAS_API_KEY` is set in `.env`, uploads and downloads route through your live Buffalo NAS Gateway; when `NAS_API_KEY` is left unset locally, media automatically falls back to `./data/media` on local disk.

- **Local Cloudflare Wrangler Simulation**:
  ```bash
  cp .dev.vars.example .dev.vars
  npx wrangler d1 execute max-with-a-camera-db --local --file=./schema.sql
  npm run build
  npx wrangler dev
  ```
