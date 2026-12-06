# KhaataFlow Architecture

## Overview

KhaataFlow is a voice-driven wholesale delivery ledger, GST invoicing engine, and partial-damage dispute system designed for Indian distributors working in noisy warehouses and delivery vehicles.

The architecture directly answers three jury questions:
1. **Concrete Gemini Live & Google Cloud stack** (`gemini-4-live` bidirectional audio + Cloud Run with WebSocket session affinity + Cloud SQL PostgreSQL + Secret Manager + Cloud Storage).
2. **Deterministic validation in code** — zero LLM arithmetic, exact BigInt `Fraction` trade-unit conversions, integer-paise `ROUND_HALF_UP` GST math, and append-only ledger invariants.
3. **Measured noisy Hinglish robustness** — 52 corpus tests + 25,000-perturbation noise simulator achieving **0 silent errors**.

```mermaid
flowchart LR
  subgraph Client["Tablet / Phone PWA (Offline Shell)"]
    MIC["AudioWorklet 16kHz PCM16"]
    SPK["Web Audio 24kHz Gapless Player + Barge-in"]
    UI["Console: Voice · Trace · Approvals · Khaata · EOD"]
  end

  subgraph CloudRun["Cloud Run (min=1, timeout=3600s, session-affinity)"]
    WS["WebSocket /ws/live Bridge"]
    REST["Express REST API + Supervisor Auth"]
    AGENT["Gemini Live (gemini-4-live) & Tool Dispatcher"]
    CORE["Deterministic Engine: Parser · Resolver · GST · Damage · Service"]
  end

  subgraph GCP["Google Cloud Services"]
    SM["Secret Manager (GEMINI_API_KEY, SUPERVISOR_TOKEN)"]
    PG["Cloud SQL PostgreSQL (Append-only Ledger + Unique Reversal Index)"]
    GCS["Cloud Storage (Damage Evidence Photos)"]
    OBS["Cloud Logging & OpenTelemetry Tool Spans"]
  end

  MIC -->|PCM16 mono 16kHz| WS
  WS -->|24kHz PCM + transcripts + trace| SPK
  UI -->|HTTPS REST + Bearer Auth| REST
  WS <--> AGENT
  AGENT -->|Raw Hinglish phrases| CORE
  CORE -->|Exact speak read-back + flags| AGENT
  REST --> CORE
  CORE --> PG
  REST --> GCS
  CloudRun --> SM
  CloudRun --> OBS
```

## Trust Boundary: What the LLM May and May Not Do

| Capability | LLM (`gemini-4-live` / `gemini-4-hydrogen`) | Deterministic Server Code (`src/core/*`) |
|---|---|---|
| Hear noisy Hinglish & transcribe Roman script | **Allowed** | Receives raw spoken phrases |
| Compute prices, totals, GST, or credit headroom | **Strictly Forbidden** | **Sole authority** (integer paise, `ROUND_HALF_UP`) |
| Convert trade units (`peti`, `bori`, `katta`, `dedh`, `saade`) | **Strictly Forbidden** | **Sole authority** (`BigInt` `Fraction`) |
| Write to the ledger on first utterance | **Strictly Forbidden** | **Blocked** — two-step `propose -> confirm` only |
| Approve credit breaches or escalated damage claims | **No tool exists** (tested in CI) | Authenticated Supervisor HTTP endpoint only (`401` / `200` / `409`) |
| Delete or edit historical ledger rows | **Impossible** | Append-only ledger; undo appends a `REVERSAL` row |

## End-to-End Flow 1: Delivery Recording

1. Driver holds Push-to-Talk and speaks: *"Sharma ji ko teen peti maggi nahi char peti aur ek bori chini likh do."*
2. `AudioWorklet` captures 16 kHz PCM16 mono and streams over `/ws/live` to Gemini Live (`gemini-4-live`) configured with `START_SENSITIVITY_LOW`, `END_SENSITIVITY_LOW`, and `900ms` silence duration so forklift beeps do not barge in and mid-sentence pauses do not cut off the speaker.
3. Gemini calls `record_delivery(retailer_name="sharma ji", items=["teen peti maggi nahi char peti", "ek bori chini"])` — passing raw spoken phrases without converting numbers.
4. Deterministic parser splits on correction marker `nahi`, overrides quantity to `4 peti` (`384 packet`) with flag `SELF_CORRECTED`, resolves `1 bori chini = 50 kg`, computes intra-state `CGST + SGST` in integer paise, checks credit limit, saves a 15-minute proposal (`PROP-0001`), and writes **nothing** to the ledger.
5. Gemini reads the tool's `speak` string verbatim (including the strong verification warning because `SELF_CORRECTED` was raised).
6. Driver says *"Haan"*. Gemini calls `confirm_pending_action("PROP-0001")`. Service re-checks credit limit at commit time, issues `INV-00001`, and appends one `INVOICE` ledger row.

## End-to-End Flow 2: Partial-Damage Dispute

1. Driver speaks: *"Sharma ji ka ek peti mein se paanch packet phate hue maggi damage likh do."*
2. Gemini calls `report_damage(retailer_name="sharma ji", damaged_items=["ek peti mein se paanch packet phate hue maggi"], invoice_no="", photo_attached=false)`.
3. Parser splits on `mein se` -> `PARTITIVE`, container `96 packet`, claim `5 packet`, kind `TORN`.
4. `assessDamage` checks hard rules (`SKU_NOT_ON_INVOICE`, `PARTITIVE_EXCEEDS_PACK`, `CONTAINER_EXCEEDS_DELIVERY`, `OVER_CLAIM` including any pending claims), values the 5 packets at the **original invoice price** (`₹12.50 × 5 = ₹62.50`) and original GST rate (`12%` -> `CGST ₹3.75 + SGST ₹3.75`, clamped to remaining invoice tax), total `₹70.00`.
5. Soft checks pass (`₹70 ≤ ₹1,000`, ratio `≤ 5%`, age `≤ 72h`, recent claims `< 3`) -> `AUTO_APPROVE`. After spoken confirmation, `CN-00001` is appended as `-7000 paise`.
6. If any soft rule trips (e.g., 1 full peti on a 5-peti delivery -> `RATIO_ABOVE_AUTO_LIMIT`), confirmation creates a `PENDING` claim (blocking double-submission) and routes an approval to the authenticated Supervisor queue.

## Production Cost & Deployment Notes

- Cloud Run (`min_instances=1`, 1 vCPU, 512 MiB) + Cloud SQL (`db-f1-micro`) + Cloud Storage + Secret Manager fits comfortably inside hackathon Google Cloud credits (~$25–$40/month baseline for a single distributor prototype).
- See `deploy/terraform/main.tf` and `deploy/cloudbuild.yaml` for reproducible deployment.
- **Note on Vertex AI Agent Engine:** Hosting the tool loop directly on Cloud Run alongside the Express WebSocket bridge avoids an extra network hop for 16 kHz bidirectional audio and keeps database transactions local to the same Cloud SQL connector pool; Vertex AI Agent Engine is a clean optional upgrade if multi-agent orchestration across distributors is added later.
