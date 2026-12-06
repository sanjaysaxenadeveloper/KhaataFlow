# KhaataFlow Demo Script (90–120 Seconds) & Jury Pitch Update

## Video Shot List (Target: 110 Seconds)

| Time | Screen / Panel | Spoken Hinglish Action | What the Jury Sees |
|---|---|---|---|
| **0:00–0:15** | Voice & Trace (Desktop split) | Hold Push-to-Talk: *"Sharma ji ko teen peti maggi nahi char peti aur ek bori chini likh do"* | Live input transcript + Agent Trace immediately shows `SELF_CORRECTED` flag chip, `384 packet` + `50 kg`, exact CGST+SGST, and *"Mujhe thoda shak hai..."* read-back. Nothing written to ledger yet. |
| **0:15–0:25** | Voice & Trace | Say: *"Haan, confirm kar do"* | `confirm_pending_action` commits `INV-00001`. Switch briefly to **Retailer Khaata** to show append-only row and updated Indian-grouped balance. |
| **0:25–0:45** | Voice & Trace | Say: *"Sharma ji ka ek peti mein se paanch packet phate hue maggi damage likh do"* -> confirm *"Haan"* | Trace shows `PARTITIVE` flag, `5 packet` at original invoice price `₹12.50` + `12% GST` = `₹70.00`, `AUTO_APPROVE`, `CN-00001` committed automatically. |
| **0:45–0:58** | Voice & Trace | Say: *"Sharma ji ka das peti maggi damage claim daal do"* | Deterministic engine immediately returns `REJECTED_BY_POLICY` (`OVER_CLAIM`) in spoken Hinglish stating delivered, prior, and remaining packets. No proposal created. |
| **0:58–1:22** | Voice -> Supervisor Approvals | Say: *"Gupta ji ko das peti tel bhej do"* -> *"Haan"*. Switch to **Approvals**, sign in as Supervisor, click **Approve & Commit**. | Commit-time credit check triggers `PENDING_SUPERVISOR` (`CREDIT_LIMIT_EXCEEDED`). Agent has zero override tool. Authenticated Supervisor approves -> ledger updates and decision locks (repeat returns 409). |
| **1:22–1:40** | Ledger & EOD / Noise Lab | Click **Undo Last** (or say *"wapas karo"*), open **EOD & Noise Lab**, click **Run Live Benchmark (5,000 runs)**. | Ledger shows `REVERSAL` row (history preserved). Live noise benchmark reports **`0 SILENT_ERROR`** with flagged/clarified examples. |
| **1:40–1:50** | EOD Summary | Show EOD totals + persistent **DEMO DATA** notice. | Honest prototype boundaries clearly stated. |

---

## Slide-Ready Pitch Update (Directly Answering Jury Feedback)

### 1. Concrete Gemini Live + Google Cloud Stack
- **Voice Agent:** `gemini-4-live` bidirectional audio over WebSocket (`16 kHz` PCM16 `AudioWorklet` capture, `24 kHz` gapless playback with instant barge-in, low VAD sensitivity & 900 ms silence padding for noisy warehouses).
- **Cloud Architecture:** Cloud Run (`min_instances=1`, `3600s` timeout, session affinity) + Cloud SQL PostgreSQL (append-only ledger with unique partial reversal index) + Secret Manager + Cloud Storage (damage photos) + least-privilege IAM SA in `deploy/terraform/main.tf`.
- **Hard Trust Boundary:** The LLM has **zero** math responsibility and **zero** approval/override tools.

### 2. Local Trade Units & Partial-Damage Disputes Validated in Deterministic Code
- Exact `BigInt` `Fraction` conversions for Indian wholesale units (`peti`, `bori`, `katta`, `dozen`, `quintal`, `dedh`, `sawa`, `paune`, `saade`) with per-SKU validation (`do bori maggi` rejected; `do tin tel` disambiguates 15L tin vs 1L pouch).
- Integer-paise `ROUND_HALF_UP` GST (`CGST+SGST` vs `IGST`) with credit-note tax clamping proven across **300 randomized multi-step claim sequences**.
- Pure-function dispute engine enforcing hard rejects (`OVER_CLAIM`, `PARTITIVE_EXCEEDS_PACK`, `CONTAINER_EXCEEDS_DELIVERY`, `SKU_NOT_ON_INVOICE`) and soft supervisor escalations (`> ₹1,000`, `> 5% ratio`, `> 72h`, `≥ 3 claims/7d`, `PHOTO_REQUIRED`).

### 3. Measured Noisy Hinglish Testing
- **52/52** hand-written noisy Hinglish corpus tests passing (including Devanagari, stutters, self-corrections, partitives, and ambiguities).
- **0 silent errors across 25,000 fresh-seed transcript perturbations** (caught and fixed a real `saath`/`saat`/`aath` Hindi homophone collision during testing).
- Acoustic SNR mixer (`20 / 10 / 5 / 0 dB`) unit-tested and ready for live human warehouse recordings (`evaluation/utterances.csv`).
