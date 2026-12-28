# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Prospective photography clients & visitors (Primary — Main Site):** People evaluating Maxim's photography across automotive, events, portraits, and travel who want to view real work and submit shoot inquiries via `/bookings`.
- **Delivered shoot clients & event guests (Primary — Main Site):** Clients reviewing watermarked proofs, leaving likes/comments, and downloading full-resolution unwatermarked finals via `/galleries`, `/g/:slug`, `/deliver/:deliveryToken`, and shared event pages (`/share/:token`).
- **Photographer / Studio operator (Internal):** Maxim managing NAS imports, galleries, client delivery tokens, Lightroom liked-filename exports, and NAS/Termux telemetry via `/admin`.
- **Friends & personal collaborators (Secondary — Planned Personal Subdomain):** Friends and Maxim himself using personal creative web tools (currently Slide Studio at `/studio`, planned to live on a separate personal subdomain).

## Product Purpose

- Showcase real photography (automotive, events, portraits, travel) under `max_with_a_camera` to build credibility and book paid commercial and private shoots directly via `/bookings`.
- Deliver fast, zero-subscription two-stage client photo proofing (watermarked previews + likes/comments) and private full-resolution unwatermarked downloads backed by Maxim's self-hosted Buffalo NAS.
- Keep client-facing photography work distinct from personal creative tools by planning a two-subdomain split: the main site for Portfolio & Client work, and a separate personal subdomain for friends featuring Slide Studio and future fun web apps.

## Positioning

An editorial-grade photography portfolio paired with a self-hosted, zero-cloud-storage-fee client proofing and full-resolution delivery platform (Cloudflare Workers/D1 + Buffalo NAS gateway via Termux)—delivering a dedicated gallery experience while keeping original files on owned hardware instead of paid gallery SaaS.

## Operating Context

- **Planned Two-Subdomain Split (currently co-hosted in one repository):**
  - **Main site (`maxwithacamera.date`):** Portfolio (`/`), Client Galleries (`/galleries`), Proofing (`/g/:slug`), Final Delivery (`/deliver/:deliveryToken`), Shared Events (`/share/:token`), Bookings (`/bookings`), and Admin (`/admin`).
  - **Personal / friends subdomain (planned; exact hostname undecided):** Will host Slide Studio (currently `/studio`) and future personal/fun web apps shared with friends.
- **Infrastructure & Workflows:**
  - Production runs on Cloudflare Workers (`max-with-a-camera`) + Cloudflare D1 (`max-with-a-camera-db`), proxying originals and serving previews from the Buffalo NAS Gateway (`https://nas.maxwithacamera.date`, project `photo-delivery`) bridged through Termux + `cloudflared`.
  - Local development runs Express + `better-sqlite3` (`npm run dev` on `http://localhost:3000`) with automatic `./data/media` fallback when `NAS_API_KEY` is unset.
  - Booking inquiry emails send via optional Resend integration (`BOOKING_NOTIFY_EMAIL`).
  - Photographer workflow integrates with Adobe Lightroom via one-click Copy Liked Filenames in `/admin`.
  - Slide Studio supports two operating modes: **Personal** (default; SCRL-inspired & Minecraft HUD creative frames, layers, simplified UI) and **Professional** (IDE study Instagram carousels with gradients and slide numbers/arrows).

## Capabilities and Constraints

- **Confirmed Capabilities:**
  - Public editorial portfolio with NAS sync, category filtering, and full-screen lightbox (`/`).
  - Two-stage client workflow: Stage 1 watermarked proofing with optional PIN, Like/Dislike/Comment/Proof Download (`/g/:slug`), and Stage 2 token-gated full-resolution unwatermarked delivery proxied server-side so `NAS_API_KEY` never reaches the browser (`/deliver/:deliveryToken`).
  - Public shared event gallery & guest upload supporting JPG, PNG, WebP, GIF, HEIC, MP4, MOV, and WebM (`/share/:token`).
  - Booking inquiry form with shoot-type selection, honeypot spam protection, and email alerts (`/bookings`).
  - Authenticated studio admin (`/admin`) with HMAC-SHA256 JWT cookie auth, browser-side watermarking, sequential chunked NAS uploads, NAS/Termux telemetry, and standalone site export.
  - Standalone Slide Studio (`/studio`) with Personal/Professional mode toggle, client-side HEIC/HEIF decoding, drag/resize/3D-perspective layers, Instagram feed/story preview, and PNG/JPG/ZIP export.
- **Technical & Operating Constraints:**
  - Must preserve the zero-cost Cloudflare Workers/D1 + self-hosted Buffalo NAS (Termux) architecture (no paid cloud object storage / R2).
  - Must preserve offline resilience (branded offline banner with retry when the NAS gateway returns `502`/`503` or fails health checks).
  - Must preserve Slide Studio's Personal vs. Professional mode split.
- **Explicitly Undecided Facts:**
  - Exact subdomain hostname and deployment/routing split for the personal apps subdomain (currently `/studio`).
  - Published pricing packages or shoot rates (not established).
  - Client testimonials or case-study quotes (none collected yet).

## Brand Commitments

- **Brand Name & Handle:** `max_with_a_camera` (`@max_with_a_camera` on Instagram).
- **Authenticity Rule:** Use only real NAS-hosted photography and real product capabilities; never invent pricing, testimonials, client logos, or fabricated shoot/client statistics.

## Evidence on Hand

- **Real Photography:** Hosted under `portfolio/` and client folders on the self-hosted Buffalo NAS (`nas.maxwithacamera.date`), synced via `/admin`.
- **Bundled Local/Fallback Assets:** `public/assets/aistudio/` and `src/assets/images/` (used for local preview/seeding when `NAS_API_KEY` is blank).
- **Confirmed Shoot Categories (`src/pages/BookingsPage.tsx`):** Portrait, Automotive, Event, Editorial, Travel, Commercial, Other.
- **Absences (Do Not Fabricate):** No verified client testimonials, no published pricing/packages, no third-party press mentions, and no verified client/shoot count metrics.

## Product Principles

1. **Let the real photographs carry credibility:** Keep the main portfolio and client galleries focused on authentic work without invented social proof or sales filler.
2. **Zero-subscription ownership first:** Design workflows around the Cloudflare free tier + self-hosted Buffalo NAS, degrading gracefully whenever home hardware is temporarily offline.
3. **Separate client credibility from personal playground:** Keep the main site focused on portfolio, bookings, and client delivery while isolating friend-facing creative apps onto their own personal subdomain.
4. **Fast, friction-free delivery end to end:** Minimize steps for clients proofing and downloading photos and for Maxim moving selections into Lightroom or building Instagram carousels.

## Accessibility & Inclusion

- Clean desktop and mobile usability with readable contrast across both light and dark themes.
- No formal WCAG or regulatory compliance standard established.
