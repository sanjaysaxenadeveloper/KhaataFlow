# KhaataFlow

Voice-driven Hinglish wholesale delivery ledger, GST invoicing engine, and partial-damage dispute console powered by **Gemini Live (`gemini-4-live`)** and deterministic integer-paise business rules.

> **DEMO DATA Notice:** All seed SKU prices, pack tables, HSN codes, GST rates, retailer balances, and UPI deep links are demonstration values. In production, GST rates must be loaded from an official HSN-keyed notification table.

## Core Principles

1. **Zero LLM arithmetic:** Gemini hears noisy Hinglish, passes raw spoken phrases to tools, and reads each tool's `speak` string verbatim. All unit conversion (`BigInt` `Fraction`), GST (`ROUND_HALF_UP` integer paise), credit checks, and damage policies run in deterministic code (`src/core/`).
2. **Two-step ledger writes:** Every delivery or damage claim follows `propose -> spoken Hinglish read-back -> explicit user confirm -> policy check -> commit`.
3. **No agent approval power:** Supervisor approvals are authenticated HTTP endpoints (`POST /api/approvals/:id/{approve|reject}`) — no approve/override tool is registered on the agent.
4. **Append-only ledger:** Undo appends a compensating `REVERSAL` row within a 10-minute window (enforcing a unique reversal invariant) and never deletes history.
5. **Safety over convenience on noisy speech:** Any fuzzy match, stutter, self-correction, homophone risk, or unmatched token raises a confirmation flag or returns a Hinglish clarifying question (`0` silent errors across 25,000 transcript perturbations).

## Quick Start

```bash
npm install
npm test        # Runs all 84 unit, corpus, GST property, workflow, server, and 25k noise tests
npm run dev     # Starts Express + Gemini Live WebSocket + Vite PWA on http://localhost:3000
npm run build   # Production build
npm run lint    # TypeScript type-check
```

## Environment Variables (`.env.example`)

- `GEMINI_API_KEY` — Required server-side for Gemini Live (`gemini-4-live`) and typed fallback (`gemini-4-hydrogen`).
- `KHAATAFLOW_LIVE_MODEL` — Optional override (default `gemini-4-live`).
- `KHAATAFLOW_TEXT_MODEL` — Optional override (default `gemini-4-hydrogen`).
- `SUPERVISOR_TOKEN` — Server-side supervisor passcode. If unset in preview/dev, the Approvals tab renders a one-time first-run passcode setup form hashed with `scrypt`.
- `UPI_WEBHOOK_SECRET` — Optional HMAC-SHA256 secret for `/api/upi/webhook`.
- `DATABASE_URL` / `GCS_BUCKET` — Used for Cloud Run + Cloud SQL PostgreSQL + Cloud Storage deployment (`deploy/terraform/main.tf`).

## Known Limitations (Documented Honestly)

- **Loose goods:** Strictly integer base units (`sawa bori chini = 62.5 kg` is rejected with a spoken question).
- **GST rates:** Seeded demo values; production requires an official HSN-keyed rate table.
- **Photo evidence:** Stored as evidence for supervisor review; no automated computer-vision claim approval.
- **UPI:** Generates `upi://pay?...` deep links only (not a live payment gateway integration).
- **Devanagari:** Partial dictionary coverage for common numbers, units, and seed SKUs; agent is instructed to transcribe Roman Hinglish.
- **Acoustic vs. transcript robustness:** Verified `0` silent errors over 25,000 transcript-level perturbations and verified exact 20/10/5/0 dB SNR audio mixing math, but live human warehouse acoustic recordings have not yet been run through `evaluation/utterances.csv`.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Mermaid diagram, Cloud Run + Gemini Live stack, trust boundaries, and end-to-end flows.
- [`docs/VALIDATION.md`](docs/VALIDATION.md) — Trade-unit, GST, parser flag, and partial-damage policy tables.
- [`docs/NOISY_SPEECH_TESTING.md`](docs/NOISY_SPEECH_TESTING.md) — Measured test & simulator results and acoustic recording guide.
- [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — 90–120s demo shot list and slide-ready jury pitch update.
