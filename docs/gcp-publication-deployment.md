# GCP Publication & Digital Signage Deployment Guide

This guide covers provisioning and deploying the **TM Spotlight Studio** publishing backend (`services/publish-api`) and Google Cloud Storage (GCS) publication store alongside the existing static frontend on Google Cloud Run (`https://teamturnersolutions.com/`).

---

## 1. Architecture Summary

```text
  [ TM Spotlight Studio UI ]                 [ Skykit Signage Web Views ]
  https://teamturnersolutions.com            https://teamturnersolutions.com/546
               │                             https://teamturnersolutions.com/582
               │ Publish Slides              https://teamturnersolutions.com/820
               │ (Bearer Passcode)                          │
               ▼                                            │ Direct HTTPS GET + ETag
  ┌─────────────────────────────┐                           │ (Zero Cloud Run compute)
  │ Cloud Run: tm-publish-api   │                           ▼
  │ min-instances = 0           │ ── Writes ──▶ ┌───────────────────────────────┐
  │ max-instances = 2           │   (ifGenMatch)│ GCS Bucket (Public Read only  │
  │ Secret: PUBLISHER_PASSCODE  │               │ on active.json, manifest.json │
  └─────────────────────────────┘               │ & slides/*.png; _meta private)│
                                                └───────────────────────────────┘
```

- **Frontend Container (`tm-recognition-studio`):** Hardened unprivileged Nginx container serving the Studio SPA and `/546`, `/582`, `/820` signage routes (`min-instances = 0`).
- **Publishing API Container (`tm-publish-api`):** Hardened Node 22 Alpine container (`services/publish-api/Dockerfile`) invoked only when an authorized coordinator publishes slides or opens the Publications status check (`min-instances = 0`).
- **GCS Publication Bucket:** Stores immutable slide PNGs, manifests, and per-DC `active.json` pointers.

---

## 2. Project & API Setup

Use a dedicated GCP project (or your existing TM Spotlight project) and enable only required APIs:

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="us-east1"
export BUCKET_NAME="tm-spotlight-publications-prod"

gcloud config set project "$PROJECT_ID"

gcloud services enable \
  run.googleapis.com \
  storage.googleapis.com \
  secretmanager.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  billingbudgets.googleapis.com
```

---

## 3. Google Cloud Storage Bucket Configuration

### 3.1 Create Bucket with Uniform Bucket-Level Access

```bash
gcloud storage buckets create "gs://${BUCKET_NAME}" \
  --location="${REGION}" \
  --uniform-bucket-level-access
```

### 3.2 Configure Narrow Public-Read IAM (Get-Only, No Bucket Listing)

Create a minimal custom role granting **only** `storage.objects.get` (no bucket listing `storage.objects.list`, no mutations) and bind `allUsers` on the bucket:

```bash
gcloud iam roles create tmSignagePublicObjectReader \
  --project="${PROJECT_ID}" \
  --title="TM Signage Public Object Reader" \
  --description="Read individual published signage objects without bucket listing" \
  --permissions="storage.objects.get" \
  --stage=GA

gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="allUsers" \
  --role="projects/${PROJECT_ID}/roles/tmSignagePublicObjectReader"
```

> **Note:** GCP IAM disallows CEL conditions on `allUsers` bindings (`PublicResourceAllowConditionCheck`). By granting strictly `storage.objects.get` without `storage.objects.list`, `GET /dc-546/active.json` and `GET /dc-546/publications/pub-0001/...` succeed anonymously by exact path while `GET /` (bucket enumeration) returns `403 Forbidden`, and internal `_meta/` objects never store secrets or credentials.

### 3.3 Configure Bucket CORS

Allow browser clients on `https://teamturnersolutions.com` (and local dev if testing against a staging bucket) to read objects and inspect `ETag` headers:

Create `gcs-cors.json`:

```json
[
  {
    "origin": ["https://teamturnersolutions.com"],
    "method": ["GET", "HEAD", "OPTIONS"],
    "responseHeader": ["Content-Type", "Cache-Control", "ETag", "If-None-Match"],
    "maxAgeSeconds": 3600
  }
]
```

Apply CORS configuration:

```bash
gcloud storage buckets update "gs://${BUCKET_NAME}" --cors-file=gcs-cors.json
```

---

## 4. Least-Privilege Service Account & Secret Manager

### 4.1 Create Dedicated Service Account for `tm-publish-api`

```bash
export API_SA_NAME="tm-publish-api-sa"
export API_SA_EMAIL="${API_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud iam service-accounts create "${API_SA_NAME}" \
  --display-name="TM Spotlight Publish API Service Account"

# Grant object read/write strictly on the publication bucket
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="serviceAccount:${API_SA_EMAIL}" \
  --role="roles/storage.objectAdmin"
```

### 4.2 Store Publisher Passcode in Secret Manager

Never commit the passcode to Git, Dockerfiles, or `VITE_*` variables. Store it in Secret Manager and grant read access strictly to `tm-publish-api-sa`:

```bash
printf '%s' '<YOUR_PUBLISHER_PASSCODE>' | gcloud secrets create tm-publisher-passcode \
  --replication-policy="automatic" \
  --data-file=-

gcloud secrets add-iam-policy-binding tm-publisher-passcode \
  --member="serviceAccount:${API_SA_EMAIL}" \
  --role="roles/secretmanager.secretAccessor"
```

---

## 5. Deploy `tm-publish-api` to Cloud Run (Scale-to-Zero)

Build and deploy `services/publish-api`:

```bash
gcloud run deploy tm-publish-api \
  --source=./services/publish-api \
  --region="${REGION}" \
  --service-account="${API_SA_EMAIL}" \
  --allow-unauthenticated \
  --port=8081 \
  --cpu=1 \
  --memory=256Mi \
  --min-instances=0 \
  --max-instances=2 \
  --concurrency=20 \
  --timeout=60 \
  --set-env-vars="STORAGE_BACKEND=gcs,GCS_BUCKET_NAME=${BUCKET_NAME},ALLOWED_DCS=546;582;820,CORS_ALLOWED_ORIGINS=https://teamturnersolutions.com" \
  --set-secrets="PUBLISHER_PASSCODE=tm-publisher-passcode:latest"
```

*(Note: When passing comma-separated env values via `gcloud --set-env-vars`, either use `^:^` custom delimiters, e.g. `--set-env-vars="^:^STORAGE_BACKEND=gcs:GCS_BUCKET_NAME=${BUCKET_NAME}:ALLOWED_DCS=546,582,820:CORS_ALLOWED_ORIGINS=https://teamturnersolutions.com"`, or configure them in Cloud Run YAML/Console.)*

Verify health probe:

```bash
PUBLISH_API_URL="$(gcloud run services describe tm-publish-api --region="${REGION}" --format='value(status.url)')"
curl -fsS "${PUBLISH_API_URL}/healthz"
```

---

## 6. Build & Deploy Frontend Container (`tm-recognition-studio`)

Pass the non-secret API and public GCS URLs as Docker build arguments when building the frontend image:

- `VITE_PUBLICATION_API_URL`: `${PUBLISH_API_URL}` (e.g., `https://tm-publish-api-<hash>.us-east1.run.app`)
- `VITE_PUBLICATION_STORAGE_BASE_URL`: `https://storage.googleapis.com/${BUCKET_NAME}`
- `VITE_SIGNAGE_REFRESH_HOURS`: `6` (default; accepts `1`, `6`, `12`, or `24`)

Example Cloud Build / Docker build command:

```bash
docker build \
  --build-arg VITE_PUBLICATION_API_URL="${PUBLISH_API_URL}" \
  --build-arg VITE_PUBLICATION_STORAGE_BASE_URL="https://storage.googleapis.com/${BUCKET_NAME}" \
  --build-arg VITE_SIGNAGE_REFRESH_HOURS="6" \
  -t "${REGION}-docker.pkg.dev/${PROJECT_ID}/tm-spotlight/tm-recognition-studio:latest" \
  .
```

Deploy to Cloud Run with `--min-instances=0`:

```bash
gcloud run deploy tm-recognition-studio \
  --image="${REGION}-docker.pkg.dev/${PROJECT_ID}/tm-spotlight/tm-recognition-studio:latest" \
  --region="${REGION}" \
  --allow-unauthenticated \
  --port=8080 \
  --cpu=1 \
  --memory=256Mi \
  --min-instances=0 \
  --max-instances=3
```

### Cloudflare / Custom Domain Routing (`teamturnersolutions.com`)

Nginx (`nginx/default.conf`) uses `try_files $uri $uri/ /index.html;`, so direct requests to:

- `https://teamturnersolutions.com/` (Studio)
- `https://teamturnersolutions.com/546` (DC 546 Skykit Signage)
- `https://teamturnersolutions.com/582` (DC 582 Skykit Signage)
- `https://teamturnersolutions.com/820` (DC 820 Skykit Signage)

all resolve cleanly with HTTP `200`. If Cloudflare caching rules are active on `teamturnersolutions.com`, keep standard caching for `/assets/*` (hashed Vite bundles) and ensure HTML navigation routes (`/`, `/546`, `/582`, `/820`) respect origin `Cache-Control: no-cache` so app updates roll out cleanly.

---

## 7. Skykit Digital Signage Configuration

In **Skykit Beam / Control**, create three Web View content items:

| Distribution Center | Skykit Web View URL | Viewport |
|---|---|---|
| **DC 546** | `https://teamturnersolutions.com/546` | `1920 × 1080` (16:9 Landscape) |
| **DC 582** | `https://teamturnersolutions.com/582` | `1920 × 1080` (16:9 Landscape) |
| **DC 820** | `https://teamturnersolutions.com/820` | `1920 × 1080` (16:9 Landscape) |

Optional per-screen query override: append `?refreshHours=1` (or `6`, `12`, `24`) to adjust a display's periodic check cadence without rebuilding. Values below `1` hour are clamped to the hard 1-hour floor.

---

## 8. Local Development & Emulation

You can run the entire publishing and signage stack locally without GCP credentials:

1. Copy `.env.example` to `.env.local` (gitignored) and set `PUBLISHER_PASSCODE=<your-local-passcode>`.
2. Start the local Publishing API & GCS storage emulator on port `8081`:
   ```bash
   npm run dev:api
   ```
3. In a second terminal, start Vite on port `5173`:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:5173` to build and publish slides to DC 546/582/820, and open `http://localhost:5173/546` to preview the live fullscreen signage player.

---

## 9. Cost Profile & \$5/Month Budget Alert

### Expected Monthly Cost Breakdown (3 DCs, Scale-to-Zero)

| Resource | Usage Estimate | Expected Cost |
|---|---|---|
| **Cloud Run (`tm-publish-api`)** | `min-instances=0`; ~10–50 publish invocations/month (< 50 vCPU-sec) | **\$0.00** (within free tier) |
| **Cloud Run (`tm-recognition-studio`)** | `min-instances=0`; static SPA loads cached by SW/browser | **\$0.00** (within free tier) |
| **Cloud Storage (`Standard`)** | ~50 historical publications × ~3 MB = ~150 MB (`< 0.2 GB`) | **< \$0.01 / month** |
| **GCS Class B Reads (`active.json`)** | 3 screens × 4 checks/day (`6h` default) × 30 days = ~360 GETs/mo (`304` ETag) | **\$0.00** (free tier includes 50,000 Class B ops/mo) |
| **Secret Manager** | 1 active secret version (`tm-publisher-passcode`) | **\$0.00 – \$0.06 / month** |
| **Total Estimated Monthly Cost** | | **< \$0.10 / month** |

### Create a \$5.00 Monthly Budget Alert

1. In **Google Cloud Console → Billing → Budgets & alerts**, click **Create Budget**.
2. Name: `TM Spotlight Monthly Safety Cap`, Target: project `${PROJECT_ID}`.
3. Amount: **Specified amount → \$5.00 / month**.
4. Threshold rules: Alert at **50% (\$2.50)**, **90% (\$4.50)**, and **100% (\$5.00)** (actual and forecasted) via email notification to project billing admins.
