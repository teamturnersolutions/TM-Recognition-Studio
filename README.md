# TM Spotlight Studio (v0.4.0)

A Progressive Web Application (PWA) for composing Team Member recognition slides (`1920 × 1080` 16:9), exporting deterministic PNG/PDF decks, and publishing live recognition rotations to **Skykit Digital Signage** displays across **DC 546**, **DC 582**, and **DC 820**.

---

## Core Capabilities

### 1. Recognition Studio (`/`)
- **Dual Template Support:**
  - **BJ's Spotlight Card View (`bjs-spotlight-cards`)** — Configurable `1–12` individual spotlight cards on `#B81822` crimson backdrop plus an optional celebratory **Monthly Winner** slide.
  - **BJ's Spotlight Classic Grid (`bjs-spotlight`)** — Fixed `3 × 2` 6-nominee grid plus a **Team Member of the Month** slide.
- **Zero Authoring Persistence:** All entered names, winner details, imported JSON data, and uploaded/URL photos live strictly in tab memory. Refreshing, closing the tab, or clicking **Reset / New Recognition** clears all authoring state and revokes temporary `ObjectURL`s.
- **Flexible Photo Input & JSON Import:** Upload local photos (`JPG`/`PNG`/`WebP`), load photos by URL with live form preview, or import a `.json` file to populate the builder form for review.
- **Deterministic Local Export:** Download individual `1920 × 1080` PNGs or a combined multi-page 16:9 PDF directly in the browser without any cloud dependency.
- **Publish Slides & Publication Manager (`3. Publications`):** Authorized coordinators can publish finalized slide packages to **DC 546**, **DC 582**, or **DC 820** with explicit overwrite confirmation, idempotent retries, atomic pointer updates, and a read-only operational dashboard displaying live DC publication metadata and signage URLs.

### 2. Standalone Digital Signage Player (`/546`, `/582`, `/820`)
- **Dedicated Fullscreen Routes:** `/546`, `/582`, and `/820` boot directly into a chrome-free `16:9` signage player tailored for unattended Skykit Web Views (zero menus, buttons, auth prompts, or Studio controls).
- **Continuous Rotation & Branded Waiting State:** Rotates slides continuously (`0 → N-1 → 0`, `15s` default duration) or renders a branded waiting screen if a DC has no active publication yet.
- **Conservative Scheduled Refresh:** Checks `dc-<dcId>/active.json` immediately on startup and on aligned UTC boundaries (`6h` default; configurable to `1h`, `6h`, `12h`, or `24h` with a hard `>= 1h` minimum floor) using `ETag` / `If-None-Match` conditional `304` checks.
- **Offline-Resilient & Atomic Swaps:** Preloads and decodes new publications into versioned Cache Storage (`tm-signage-pub-<dcId>-<pubId>`) in the background, swaps cleanly at the next slide boundary, and keeps playing cached slides uninterrupted through network or cloud outages.

### 3. Scale-to-Zero Publishing API (`services/publish-api`)
- Lightweight Node 22 Alpine HTTP service (`min-instances = 0`) that verifies the server-side `PUBLISHER_PASSCODE`, validates PNG dimensions (`1920 × 1080`) and SHA-256 digests, writes immutable packages to Google Cloud Storage, and atomically updates `dc-<dcId>/active.json` using `ifGenerationMatch` preconditions.
- Includes built-in local filesystem and in-memory storage adapters so full end-to-end publishing and signage playback run locally with zero cloud credentials.

---

## Documentation

- [Template Manifest Specification](docs/template-manifest-spec.md)
- [Publication Manifest & Storage Layout Specification](docs/publication-manifest-spec.md)
- [GCP Publication & Digital Signage Deployment Guide](docs/gcp-publication-deployment.md)

---

## Local Development

### Prerequisites
- Node.js 22+ (with `npm`)

### Commands

```bash
# Install exact pinned dependencies
npm ci

# Copy environment template for local publishing emulation (gitignored)
cp .env.example .env.local
# Edit .env.local and set PUBLISHER_PASSCODE=<your-local-passcode>

# Terminal 1: Start local Publishing API + GCS storage mirror (http://localhost:8787)
npm run dev:api

# Terminal 2: Start Vite dev server (http://localhost:5173)
npm run dev

# Run TypeScript strict type-checking
npm run typecheck

# Run full Vitest suite (Studio + Publishing API + Signage Player)
npm test

# Build production frontend bundle
npm run build
```

> **Windows PowerShell Note:** If local script execution policy blocks `npm.ps1`, invoke `npm.cmd` instead (e.g., `npm.cmd test`, `npm.cmd run build`).

Local routes during development:
- Studio UI: `http://localhost:5173/`
- DC 546 Signage Player: `http://localhost:5173/546`
- DC 582 Signage Player: `http://localhost:5173/582`
- DC 820 Signage Player: `http://localhost:5173/820`

---

## Docker Deployment (Hardened Containers)

Both `Dockerfile` (Studio + Signage Nginx container on port `8080`) and `services/publish-api/Dockerfile` (Node 22 Alpine API container on port `8081`) run as non-root users with read-only root filesystems, dropped Linux capabilities, `no-new-privileges`, and `/healthz` probes.

```bash
# Ensure PUBLISHER_PASSCODE is set in your shell or .env.local before launching compose
docker compose up -d --build
```

For full Google Cloud Run + Google Cloud Storage production deployment instructions, IAM policies, Secret Manager setup, and cost controls, see [docs/gcp-publication-deployment.md](docs/gcp-publication-deployment.md).
