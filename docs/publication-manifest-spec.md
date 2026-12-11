# Publication Manifest & Storage Layout Specification (v1.0)

This specification defines the Google Cloud Storage (GCS) object hierarchy, JSON schemas, HTTP caching rules, and atomic concurrency guarantees powering **TM Spotlight Studio** publishing and **Skykit Digital Signage** playback (`/546`, `/582`, `/820`).

---

## 1. Design Principles

1. **Zero Idle Compute for Signage Playback:** Digital signage players read static objects (`active.json`, `manifest.json`, and `slides/slide-XX.png`) directly from public-read GCS URLs (or the local `/storage/` emulator in development). No Cloud Run instance wakes during normal 24/7 signage playback.
2. **Immutable Versioned Publications:** Once finalized, every publication package under `dc-<dcId>/publications/<publicationId>/` is immutable and cached for up to 1 year (`immutable`). Historical publications are retained for auditability and future rollback.
3. **Atomic Cutover:** Signage screens discover new decks solely through `dc-<dcId>/active.json`. The Publishing API updates `active.json` last using GCS `ifGenerationMatch` optimistic concurrency preconditions, preventing partial or torn reads.
4. **Private Operational Metadata:** Internal sequencing and staging objects under `dc-<dcId>/_meta/` are never publicly readable.

---

## 2. Storage Object Hierarchy

Within the dedicated GCS bucket (e.g., `gs://tm-spotlight-publications-prod`), objects are partitioned by canonical Distribution Center ID (`546`, `582`, `820`):

```text
dc-546/
  active.json                                       # Mutable pointer to current live publication
  publications/
    pub-0001/
      manifest.json                                 # Immutable publication manifest (schemaVersion "1.0")
      slides/
        slide-01.png                                # Immutable 1920x1080 pre-rendered PNG
        slide-02.png
        ...
    pub-0002/
      manifest.json
      slides/
        slide-01.png
        ...
  _meta/                                            # PRIVATE (blocked from public IAM & local /storage/ route)
    sequence.json                                   # Monotonic pub-NNNN counter protected by ifGenerationMatch
    idempotency/
      <sha256-key>.json                             # Idempotency-Key deduplication record
    pending/
      pub-0002.json                                 # Stateless upload session state prior to finalization
dc-582/
  ...
dc-820/
  ...
```

---

## 3. `active.json` Schema (`ActivePublicationPointer` v1.0)

Path: `dc-<dcId>/active.json`

`active.json` is a lightweight pointer (`< 1 KB`) polled by signage displays on startup and on conservative UTC intervals (`1h`, `6h` default, `12h`, or `24h`) using `If-None-Match` conditional HTTP requests.

```json
{
  "schemaVersion": "1.0",
  "dcId": "546",
  "publicationId": "pub-0004",
  "publishedAt": "2026-12-10T22:15:30.120Z",
  "recognitionPeriod": "December 2026",
  "templateId": "bjs-spotlight-cards",
  "templateName": "BJ's Spotlight Card View",
  "templateVersion": "1.0.0",
  "slideCount": 5,
  "manifestPath": "dc-546/publications/pub-0004/manifest.json"
}
```

### Field Reference

| Field | Type | Required | Constraints |
|---|---|---|---|
| `schemaVersion` | `"1.0"` | Yes | Exact string `"1.0"`. |
| `dcId` | `string` | Yes | 3–4 digit canonical DC identifier (`"546"`, `"582"`, `"820"`). Must match requested DC route. |
| `publicationId` | `string` | Yes | Matches `^pub-\d{3,8}$` (e.g., `"pub-0004"`). |
| `publishedAt` | `string` | Yes | Valid ISO-8601 UTC timestamp assigned by server at finalization. |
| `recognitionPeriod` | `string` | No | Human-readable recognition period label (optional). |
| `templateId` | `string` | Yes | Non-empty template identifier. |
| `templateName` | `string` | Yes | Human-readable template display name. |
| `templateVersion` | `string` | Yes | Semantic version of the template used to render the slides. |
| `slideCount` | `number` | Yes | Integer `1..50`. |
| `manifestPath` | `string` | Yes | Safe relative bucket path under `dc-<dcId>/publications/<publicationId>/manifest.json` (no leading `/`, `..`, or `\`). |

---

## 4. `manifest.json` Schema (`PublicationManifest` v1.0)

Path: `dc-<dcId>/publications/<publicationId>/manifest.json`

```json
{
  "schemaVersion": "1.0",
  "publicationId": "pub-0004",
  "dcId": "546",
  "publishedAt": "2026-12-10T22:15:30.120Z",
  "recognitionPeriod": "December 2026",
  "template": {
    "id": "bjs-spotlight-cards",
    "name": "BJ's Spotlight Card View",
    "version": "1.0.0",
    "layoutMode": "card-deck",
    "canvas": {
      "width": 1920,
      "height": 1080
    }
  },
  "rotation": {
    "defaultSlideDurationMs": 15000
  },
  "slides": [
    {
      "index": 0,
      "id": "card-1",
      "kind": "nominee-card",
      "label": "Slide 1 — Neil Terhune",
      "assetPath": "dc-546/publications/pub-0004/slides/slide-01.png",
      "width": 1920,
      "height": 1080,
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "byteLength": 418920,
      "durationMs": 15000
    }
  ]
}
```

### Slide Validation & Integrity Rules

- `slides` must contain `1..50` entries ordered contiguously (`slide.index === arrayIndex`).
- Every `assetPath` must reside inside `dc-<dcId>/publications/<publicationId>/slides/` and pass path-traversal validation.
- The Publishing API inspects every uploaded PNG binary header (`89 50 4E 47 0D 0A 1A 0A` + `IHDR` chunk) to enforce exact `1920 × 1080` pixel dimensions, `<= 8 MB` payload size, and exact byte-for-byte SHA-256 digest match against the `init` declaration before `manifest.json` or `active.json` can be written.
- `durationMs` defaults to `15000` (`15s`) and must be `>= 1000`.

---

## 5. HTTP Caching & Conditional Polling Policy

| Object | `Cache-Control` Header | Client Behavior |
|---|---|---|
| `dc-<dcId>/active.json` | `public, max-age=60, must-revalidate` | Polled with `If-None-Match: <etag>`. Unchanged checks return `304 Not Modified` with zero body transfer. |
| `dc-<dcId>/publications/<pubId>/manifest.json` | `public, max-age=31536000, immutable` | Fetched only when `active.json` announces a new `publicationId`. |
| `dc-<dcId>/publications/<pubId>/slides/slide-XX.png` | `public, max-age=31536000, immutable` | Preloaded into versioned Cache Storage (`tm-signage-pub-<dcId>-<pubId>`) and decoded (`img.decode()`) off-screen before replacing the active deck at the next slide boundary. |

---

## 6. Concurrency, Idempotency, and Failure Recovery

1. **Monotonic Publication IDs:** `_meta/sequence.json` uses `ifGenerationMatch` CAS retries so concurrent publish sessions to the same DC receive strictly unique `pub-0001`, `pub-0002`, etc.
2. **Idempotency Keys:** `POST /v1/dcs/:dcId/publications/init` accepts an `Idempotency-Key` header. Retrying the same key returns the existing session descriptor (or already-published receipt) rather than allocating duplicate publication folders.
3. **Optimistic Concurrency on Cutover:** `init` captures the current `active.json` object generation (`"0"` if the DC has never been published). `POST .../finalize` passes `expectedActiveGeneration` to `putObject(..., { ifGenerationMatch })`. If another publisher updated that DC first, `finalize` aborts with `409 Conflict` while leaving the currently active deck intact.
4. **Interrupted Uploads:** Because `active.json` is written only after all slide PNGs and `manifest.json` succeed, an interrupted upload leaves `active.json` untouched and never exposes half-uploaded decks to signage displays.
5. **Corrupt Update Protection on Signage:** If `active.json`, `manifest.json`, or any slide PNG fails schema validation, HTTP download, or image decode on a signage display, the player aborts the staged update and keeps rotating the previously cached valid publication uninterrupted.
