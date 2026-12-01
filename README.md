# max_with_a_camera — Editorial Portfolio & Client Photo Delivery Platform

A modern, editorial-grade photography portfolio and two-stage client photo delivery application engineered to run **100% on Cloudflare's free tier** (**Cloudflare Pages**, **Pages Functions**, **D1 SQLite**, and **R2 Object Storage**) with zero recurring server costs and no custom domain required (`*.pages.dev`).

---

## Architecture Highlights

- **Public Editorial Portfolio (`/`) & Active Galleries (`/galleries`)**: Curated showcase of Max's selected photography manageable from `/admin`, paired with an entry portal for active client shoots and direct private gallery codes.
- **Stage 1 — Proofing & Selection (`/g/:slug`)**: Watermarked WebP previews (`max-width: 1600px`, 82% quality), optional client access PIN, 4 configurable Hero layouts (Single Full-Bleed, Editorial Split, Triptych Feature, Quad Mosaic), per-photo 4-button action bar (Like, Dislike, Comment, Proof Download), named commenting persisted in `localStorage`, and a full-screen lightbox with a frosted-glass floating action box.
- **Stage 2 — Clean Final Delivery (`/deliver/:deliveryToken`)**: Private token-gated gallery serving unwatermarked full-resolution originals via short-lived presigned R2 URLs, individual full-res downloads, and in-browser ZIP bundling (`JSZip` + `file-saver`) with live progress tracking.
- **Admin Studio Dashboard (`/admin`)**: Password-authenticated (`ADMIN_PASSWORD` + HTTP-only HMAC-SHA256 JWT cookie), browser-side HTML5 `<canvas>` watermarking with selectable presets (**Lower-Third Editorial Signature**, Centered Wordmark, Diagonal Pattern), bulk drag-and-drop uploading, drag-and-drop reordering, 10 GB R2 storage meter, Adobe Lightroom-formatted **Copy Liked Filenames**, clean delivery link generator/revoker, and **Export Standalone Site** static archive download.
- **Dual-Theme System**: Warm Alabaster editorial default (`Cormorant Garamond` + `Manrope`) with instant **Dark Studio Mode** toggle persisted in `localStorage`.

---

## Step-by-Step Free Deployment on Cloudflare Pages

No custom domain or paid Cloudflare plan is required. Everything below runs on Cloudflare's free tier (10 GB R2 storage, 5 GB D1 database, unlimited Pages bandwidth).

### 1. Create a Free Cloudflare Account & Install Wrangler

1. Sign up for a free account at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Install dependencies and authenticate the Wrangler CLI:

```bash
npm install
npx wrangler login
```

### 2. Create Your Cloudflare D1 Database & Run `schema.sql`

```bash
npx wrangler d1 create max-with-a-camera-db
```

Copy the `database_id` printed by Wrangler into `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "max-with-a-camera-db"
database_id = "PASTE_YOUR_DATABASE_ID_HERE"
```

Apply the SQLite migration to your remote D1 database:

```bash
npx wrangler d1 execute max-with-a-camera-db --remote --file=./schema.sql
```

### 3. Create Your Cloudflare R2 Bucket & Configure CORS

```bash
npx wrangler r2 bucket create max-with-a-camera-media
```

#### Enable Public Preview Access (Optional — Recommended for Fast CDN Previews)
In the Cloudflare Dashboard:
1. Open **R2 Object Storage → `max-with-a-camera-media` → Settings**.
2. Enable **Public Development URL** (`https://pub-xxxxxxxx.r2.dev`) or connect a custom subdomain.
   - Only `previews/*` and `portfolio/*` URLs are ever exposed to clients.
   - Clean `originals/*` files use randomized photo IDs and are served exclusively via short-lived presigned S3 URLs when validated against an active `deliveryToken`. *(If you leave `R2_PUBLIC_URL` blank, the Pages Function automatically proxies `previews/*` and `portfolio/*` while blocking `originals/*` completely.)*

#### Add R2 CORS Policy (Required for Direct Browser Uploads & ZIP Downloads)
In **R2 → `max-with-a-camera-media` → Settings → CORS Policy**, add:

```json
[
  {
    "AllowedOrigins": [
      "https://*.pages.dev",
      "http://localhost:3000",
      "http://localhost:8788"
    ],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 3600
  }
]
```

#### Create R2 S3 API Credentials (for Presigned URLs)
1. Go to **R2 Object Storage → Manage R2 API Tokens → Create API Token**.
2. Choose **Object Read & Write** scoped specifically to the `max-with-a-camera-media` bucket.
3. Save your **Access Key ID**, **Secret Access Key**, and **Account ID** (found in the Cloudflare Dashboard URL or R2 Overview sidebar).

### 4. Build & Deploy to Cloudflare Pages (`*.pages.dev`)

Build the frontend bundle:

```bash
npm run build
```

Deploy directly with Wrangler (creates your free `https://max-with-a-camera.pages.dev` project):

```bash
npx wrangler pages deploy dist --project-name=max-with-a-camera
```

### 5. Bind D1, R2, and Production Secrets in Cloudflare Pages

In the Cloudflare Dashboard, open **Workers & Pages → `max-with-a-camera` → Settings**:

1. **Bindings**:
   - Add **D1 database binding**: Variable name `DB` → `max-with-a-camera-db`.
   - Add **R2 bucket binding**: Variable name `MEDIA_BUCKET` → `max-with-a-camera-media`.
2. **Variables and Secrets** (add as **Encrypted Secrets**):
   - `ADMIN_PASSWORD` — Your strong studio password for `/admin`.
   - `JWT_SECRET` — A 64-character random hex string (`openssl rand -hex 32`).
   - `R2_ACCOUNT_ID` — Your Cloudflare Account ID.
   - `R2_BUCKET_NAME` — `max-with-a-camera-media`.
   - `R2_PUBLIC_URL` — *(Optional)* Your `https://pub-xxxx.r2.dev` URL, or leave blank to serve previews through `/api/media/*`.
   - `R2_ACCESS_KEY_ID` — From Step 3.
   - `R2_SECRET_ACCESS_KEY` — From Step 3.
3. Trigger a fresh deployment (`npx wrangler pages deploy dist --project-name=max-with-a-camera`) so the new bindings and secrets take effect.

---

## Local Development

- **Instant Local Preview (Express + SQLite + Sample Gallery)**:
  ```bash
  npm run dev
  ```
  Opens on `http://localhost:3000` with a pre-seeded portfolio and sample client proofing gallery (`/g/villa-dusk-editorial`). Visit `/admin` to claim your local admin password or configure `ADMIN_PASSWORD` in `.env`.

- **Local Cloudflare Wrangler Simulation**:
  Copy `.dev.vars.example` to `.dev.vars`, run the local D1 schema migration, and start Pages Dev:
  ```bash
  cp .dev.vars.example .dev.vars
  npx wrangler d1 execute max-with-a-camera-db --local --file=./schema.sql
  npm run build
  npx wrangler pages dev dist
  ```
