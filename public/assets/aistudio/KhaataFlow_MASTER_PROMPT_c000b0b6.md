# MASTER PROMPT: Build KhaataFlow from scratch (paste this whole file into Antigravity)

You are a senior full-stack and AI engineer with an agentic IDE at your disposal. Build the **complete KhaataFlow application** described below, in an empty workspace, and verify it by actually running it. Work in phases, keep a task list, run tests after every phase, and report honestly what you ran and what you could not run.

---

## 0. Context

**KhaataFlow** is a voice-driven agentic ledger and delivery workflow for Indian wholesale distributors. Delivery agents and warehouse supervisors speak **noisy Hinglish** (Hindi and English mixed, Roman script) into a phone or tablet in a warehouse, vehicle or market. A **Google ADK** agent on **Gemini Live** turns that speech into validated delivery records, GST-correct invoices, partial-damage credit notes and a per-retailer ledger (the *khaata*). Hackathon: **Build with Google Gemini** (prototype stage, Google Cloud credits available).

The jury's feedback, which this build must visibly answer:

> "Solid wholesale delivery and GST-ledger concept, though the pitch is brief and lacks architectural detail. Flesh out the concrete ADK/cloud stack, show how local trade units and partial-damage disputes are validated in code, and test noisy warehouse Hinglish speech."

So the three proof points are: **(A) a concrete ADK and Google Cloud stack, (B) trade units and partial-damage disputes validated in deterministic code, (C) a measured test of noisy Hinglish speech.**

## 1. Non-negotiable principles

1. **The LLM never does arithmetic, GST, credit checks or unit conversion.** It hears Hinglish, passes **raw spoken phrases** to tools, and reads each tool's `speak` string back **verbatim**. All rules live in deterministic Python.
2. **Two-step writes:** every ledger change is `propose → spoken read-back → explicit user confirm → policy check → commit`. Nothing is written before confirm.
3. **The agent has no approval power.** Supervisor approval is an authenticated HTTP action, never an agent tool.
4. **Append-only ledger, integer paise.** No floats for money anywhere (use `Decimal` or integer paise). Undo is a compensating entry, never a delete.
5. **Safety over convenience for noisy input:** the parser may correct noisy tokens, but every correction raises a **flag** that forces a stronger spoken confirmation. Anything ambiguous returns a Hinglish clarifying question. A noisy transcript must never silently change a quantity.
6. **Honesty:** seed prices, pack sizes and GST rates are **demo data** and must be labelled so in code, UI and docs. Never claim a result that was not measured. UPI is a deep link only, not a gateway integration.
7. The existing test expectations in section 12 are the acceptance bar. Never delete or loosen a test to make it pass.

## 2. Tech stack (use exactly this unless a version issue forces a change; record the change)

- **Python 3.11+**, `google-adk` (latest), `google-genai`, FastAPI, Uvicorn, pydantic v2, pytest, SQLAlchemy 2 + Alembic.
- **Model:** Gemini Live via ADK bidi streaming. Default env `KHAATAFLOW_MODEL=gemini-3.8-live`. Verify the current Live model ID for the backend in use (AI Studio key vs Vertex AI) against the official docs before hard-coding. The older Vertex ID is `gemini-live-2.5-flash-native-audio`. Never hard-code the ID; read it from env.
- **Auth backends:** `GOOGLE_API_KEY` (AI Studio) **or** `GOOGLE_GENAI_USE_VERTEXAI=TRUE` with `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`.
- **Frontend:** a single-page PWA in vanilla JS or a light framework (your choice, justify it), served by FastAPI. Browser `AudioWorklet` for mic capture.
- **Cloud:** Cloud Run, Cloud SQL for PostgreSQL, Secret Manager, Cloud Storage (damage photos), Firebase Auth or Identity-Aware Proxy, Cloud Logging and Cloud Trace (OpenTelemetry), Artifact Registry, Cloud Build or GitHub Actions. Terraform for infra.
- **Local dev:** SQLite behind the same repository interface so everything runs with no cloud account.

## 3. Repository layout

```
khaataflow/
  khaataflow/            # python package
    catalog.py  lexicon.py  parser.py  resolve.py  gst.py  damage.py
    store.py  service.py  tools.py  agent.py  server.py  auth.py  config.py
    static/              # console (index.html, app.js, audio-worklet.js, styles.css, manifest.json, sw.js)
  tests/                 # unit, corpus, simulator, workflow, adk-wiring, server tests
    data/noisy_hinglish.json
  evaluation/            # text noise simulator, audio mixer, audio eval runner, utterances, report
  deploy/                # Dockerfile, cloudbuild.yaml, terraform/, scripts
  docs/                  # ARCHITECTURE.md, VALIDATION.md, NOISY_SPEECH_TESTING.md, DEMO_SCRIPT.md
  README.md  pyproject.toml  .env.example
```

## 4. Domain data (seed, DEMO values, label them as such)

Home GST state code `"27"`. Each SKU: id, name, aliases, HSN, GST rate %, base unit (smallest sellable, never fractional), taxable price per base unit, **pack table** (canonical trade unit to base units), default unit, `typical_max` (in default units; above it, force a digit read-back).

| sku_id | name | aliases | rate | base | price | units → base | default | typical_max |
|---|---|---|---|---|---|---|---|---|
| PARLEG | Parle-G Gluco 56g | parle, parleg, parle-g, glucose | 18% | packet | 4.24 | packet 1, dozen 12, carton 144 | carton | 40 |
| MAGGI | Maggi Masala 70g | maggi, magi, maggie, noodles | 12% | packet | 12.50 | packet 1, dozen 12, carton 96 | carton | 30 |
| OIL1L | Fortune Sunflower Oil 1L pouch | fortune, tel, oil, sunflower, refined | 5% | pouch | 128.00 | pouch 1, dozen 12, carton 12 | carton | 40 |
| OIL15T | Fortune Sunflower Oil 15L tin | tin tel, tin oil, dabba tel, tel, oil, fortune, sunflower | 5% | tin | 1890.00 | tin 1 | tin | 15 |
| ATTA10 | Aashirvaad Atta 10kg | atta, aata, aashirvaad, flour | 0% | bag | 385.00 | bag 1 | bag | 60 |
| SALT1 | Tata Salt 1kg | salt, namak, tata namak | 0% | packet | 26.00 | packet 1, carton 25, bori 25 | carton | 40 |
| SUGAR | Sugar loose | sugar, chini, cheeni, shakkar | 5% | kg | 43.00 | kg 1, bori 50, quintal 100 | bori | 40 |

Note the deliberate overlap: `tel` and `oil` match **both** OIL1L and OIL15T, so a bare "tel" must trigger a spoken question ("1L pouch ya 15L tin?").

**Retailers** (id, name, aliases, state, credit limit, opening balance): R001 Sharma General Store (sharma, sharma ji, sharma store) state 27, limit 50,000, opening 38,000; R002 Gupta Kirana (gupta, gupta ji) 27, 20,000, opening 5,000; R003 Raj Traders (raj, raj traders) state **24** (inter-state, so IGST), 100,000, opening 0; R004 Verma Super Mart (verma, verma ji) 27, 30,000, opening 29,000.

## 5. Hinglish parsing (`lexicon.py`, `parser.py`, `resolve.py`): the core of proof point B and C

### 5.1 Lexicon
- **Number words 0–100** in Roman Hindi with common spelling variants (ek/aik, do/dho, teen, char/chaar, paanch/panch/paach, chhe/che/chheh, saat/sat, aath/aat, nau/nao, das/dus, gyarah, barah, terah, chaudah, pandrah, solah, satrah, atharah, unnis, bees/bis, ikkis … untis, tees, 31–99 full table, chalis, pachas/pachaas, saath/sath, sattar, assi, nabbe), plus English code-switching (one…twenty, thirty…ninety). Multipliers: `sau` 100, `hazaar` 1000, `hundred`, `thousand`.
- **Fractions:** `aadha/aadhi/half` ½; `dedh` 1½; `dhai/adhai` 2½. **Modifiers** applied to the next number: `sawa` +¼, `saade` +½, `paune` −¼ (alone: sawa = 1¼, paune = ¾, saade alone is an error asking for the full number). Use `fractions.Fraction`.
- **Trade units → canonical candidates (preference order, resolved per SKU):** peti/petti/carton/ctn/case → carton; dozen/darjan → dozen; bori/bora/katta/sack → (bori, bag); bag → (bag, bori); tin → tin; dabba → (tin, carton); kg/kilo → kg; quintal/qtl → quintal; packet/pkt/pack → (packet, pouch); pouch → (pouch, packet); piece/pcs/nag → the SKU's base unit (not valid when base is kg).
- **Fillers** to ignore (bhaiya, sir, ji, haan, umm, uh, toh, wo, ka, ke, ki, ko, se, mein, hai, hua, gaye, kar, likh, de, chahiye, …). **Correction markers:** nahi, nahin, matlab, sorry, ruko, wait, actually, galat, oops. **Connectors:** aur, and, plus. **Percent:** percent, %, pratishat.
- **Damage words → kind:** toot/phoot/crushed → BROKEN; phat/phate/phata → TORN; leak/bheeg/geela/pichak → LEAK; expired → EXPIRED; kharab/damage/waste/dent/kam → OTHER.
- **Devanagari:** a small map for common numbers, units and item names (दो→do, पेटी→peti, बोरी→bori, चीनी→chini, मैगी→maggi, …) and Devanagari digits. Also instruct the agent to transcribe in Roman script.

### 5.2 Algorithm (implement exactly; each rule exists because a test failed without it)
1. **Tokenize:** lowercase, Devanagari digits → ASCII, `%` → "percent", split `10pcs` → `10 pcs`, split on whitespace and punctuation.
2. **Classify** each token: exact match → NUM / MULT / MOD / UNIT / PCT / CONN / MARK / DMG / FILL; else **fuzzy match** (difflib ratio ≥ 0.8, token length ≥ 4) against number/unit/damage vocab **only if** it is closer to that vocab than to any SKU-alias token. A fuzzy hit sets flag `FUZZY_NUM` or `FUZZY_WORD`. If the top two fuzzy candidates have different meanings within 0.05, raise **Clarify** `AMBIGUOUS_WORD`. Otherwise the token is `OTHER` (an SKU word).
3. **Context-dependent tokens:** `tin` is a UNIT after a number ("do tin"); the number 3 if followed by a unit ("tin peti" = 3 peti); alone at the start it is "one tin" with flags `AMBIGUOUS_TIN` + `ASSUMED_COUNT_1`. `saath/sath` is 60 only when followed by a unit, else a filler ("with"). `do` right after a verb filler (kar, likh, de, …) is an imperative, not 2. A *trailing* `do` after a complete quantity is dropped with flag `TRAILING_DO_DROPPED`. A trailing number without a unit after a complete quantity is Clarify `AMBIGUOUS_TRAILING_NUMBER`.
4. **Stutter dedupe:** consecutive repeated NUM/MULT tokens **by value** (not spelling: "char chaar", "teen teen", "sau sau") count once, **even across fillers** ("paanch umm paanch"); repeated UNIT tokens count once ("peti peti", "tin tin"). Set flag `STUTTER`. A number in a "tin tin" stutter must not turn into a count.
5. **Homophone risk:** the token `ten` is valid (10) but ASR often hears Hindi "teen" (3): keep 10, set `HOMOPHONE_RISK`.
6. **Number evaluation:** additive with multipliers (`ek sau bees` = 120, `do sau` = 200, `dedh sau` = 150, `sawa sau` = 125, `saade teen` = 3.5, `paune do` = 1.75).
7. **Self-correction:** split the utterance at correction markers into segments; **later segments override matching slots** of earlier ones (number run, unit, SKU words). A number-only correction inherits the earlier unit; a unit-only correction inherits the earlier number. Consecutive markers ("nahi nahi") count as one. Set `SELF_CORRECTED`. Examples: "teen peti maggi nahi char" → 4 peti maggi; "do peti nahi nahi teen peti parle" → 3 peti parle.
8. **Slots:** build `parts = [(number tokens, unit)]` plus `sku_tokens`. A unit with no number = 1 with flag `ASSUMED_COUNT_1`. A number with no unit uses the SKU default unit with flag `ASSUMED_UNIT`.
9. **SKU resolution:** score aliases (exact contiguous token match = 1.0 + 0.01 × alias length, so "tin tel" beats "tel"; fuzzy single-token ≥ 0.8 sets `FUZZY_SKU`). **Filter candidates to SKUs that support the spoken units** ("do tin tel" → the 15L tin SKU). If still tied within 0.03 → Clarify `AMBIGUOUS_SKU` listing the options. No match → `UNKNOWN_SKU`. **Any SKU-position word that is not part of the matched SKU's known words or a close fuzzy match gets flag `UNMATCHED_WORD`. Never ignore an unknown word silently.** Multiple different SKUs in one phrase → `AMBIGUOUS_SKU`.
10. **Unit validation per SKU:** map each unit through the candidate list to a canonical unit the SKU supports; else Clarify `UNIT_NOT_VALID_FOR_SKU` with a spoken list of valid units ("Maggi ke liye 'bori' valid nahi hai. peti, dozen, packet mein bolo.").
11. **Base quantity:** sum value × pack size using `Fraction`. If the result is not an integer → Clarify `FRACTIONAL_BASE_UNIT` ("aadhi packet" is rejected). Zero or negative → `NON_POSITIVE`. If `qty / pack(default_unit) > typical_max` → flag `LARGE_QTY`.
12. **Partitive damage phrases** ("ek peti mein se paanch packet phate", markers mein se / me se / out of): split into container and claim sides. The claim is the right side; the left gives `container_base`. Flag `PARTITIVE`. Also parse `NN percent` as value-damage pct and a damage kind.
13. **Retailer lookup:** fuzzy match by alias/name (ignore fillers); ambiguity → Clarify; unknown → Clarify.

**Flags that force a stronger read-back** (`CONFIRM_FLAGS`): FUZZY_NUM, FUZZY_WORD, FUZZY_SKU, ASSUMED_UNIT, ASSUMED_COUNT_1, SELF_CORRECTED, AMBIGUOUS_TIN, TRAILING_DO_DROPPED, LARGE_QTY, PARTITIVE, STUTTER, HOMOPHONE_RISK, UNMATCHED_WORD. For `LARGE_QTY`, say "quantity bahut zyada hai, number dhyan se check karo"; for the others, say "mujhe thoda shak hai ki maine sahi suna".

## 6. GST (`gst.py`)
`Decimal` only, `ROUND_HALF_UP` to 0.01. Intra-state: `half = q2(taxable × rate / 200)`, CGST = SGST = half (symmetric). Inter-state: IGST = `q2(taxable × rate / 100)`. A credit note reuses the **original invoice line's rate**, and per SKU the reversed tax is **clamped** so cumulative credit-note tax never exceeds the tax originally charged.

## 7. Partial-damage dispute validation (`damage.py`): pure functions, no I/O
Input: the delivery (with invoice lines), a list of claims `(sku_id, qty_base, pct 1..100, kind, container_base?)`, prior claimed qty and tax per SKU, recent-claim count, `now`, a policy, `photo_attached`.

**Hard failures → REJECT** (spoken reason in Hinglish, no proposal created): `SKU_NOT_ON_INVOICE`; `OVER_CLAIM` (claimed + prior > delivered; the message states delivered, prior and remaining); `PARTITIVE_EXCEEDS_PACK` ("5 packet from 1 peti" is fine, "100 from a peti of 96" is not); `CONTAINER_EXCEEDS_DELIVERY`; `BAD_DAMAGE_PCT`; `NOTHING_CLAIMABLE`.

**Valuation:** `taxable = q2(qty × invoice price × pct / 100)`; tax at the invoice line's rate and place of supply, clamped as in section 6. Invoice price, never today's price.

**Soft failures → NEEDS_SUPERVISOR** (default policy, configurable): credit-note total > ₹1,000 (`VALUE_ABOVE_AUTO_LIMIT`); credit taxable / invoice taxable > 5% (`RATIO_ABOVE_AUTO_LIMIT`); delivery older than 72 h (`WINDOW_EXPIRED`); ≥ 3 claims by this retailer in 7 days (`FREQUENT_CLAIMANT`); total > ₹1,000 with no photo (`PHOTO_REQUIRED`). Otherwise **AUTO_APPROVE**.

Pending claims count as prior claims, so a retailer cannot double-submit while a claim awaits approval.

## 8. Workflow service (`service.py`) and ledger (`store.py`)

**Tables:** `deliveries`, `ledger` (append-only; `entry_id`, retailer, kind in OPENING/INVOICE/CREDIT_NOTE/PAYMENT/REVERSAL, `amount_paise`, ref, `reverses` with a **unique partial index** so an entry can be reversed once), `claims` (status PENDING/COMMITTED/REJECTED/REVERSED), `proposals`, `approvals`, `events` (full tool audit trail). Balance = `SUM(amount_paise)`.

**Methods** (all return dicts with a Hinglish `speak` field; statuses: `NEEDS_CLARIFICATION`, `AWAITING_CONFIRMATION`, `COMMITTED`, `PENDING_SUPERVISOR`, `REJECTED_BY_POLICY`, `CANCELLED`, `UNDONE`, `ERROR`):
- `lookup_retailer` → outstanding, limit, available credit.
- `propose_delivery(retailer, items[])`: resolve retailer and items, merge duplicate SKUs, build the invoice (intra-state CGST+SGST, inter-state IGST), flag a credit-limit breach in advance, save a proposal, return the read-back: "*Sharma General Store* ko: 2 peti (192 packet) Maggi Masala 70g, … Taxable ₹X, CGST+SGST ₹Y, total ₹Z. [credit warning] Sab sahi hai? Haan ya nahi bolo." Amounts use Indian grouping (₹12,34,567.50).
- `propose_damage(retailer, damaged_items[], invoice_no?, photo_attached)`: use the latest active delivery unless an invoice is given; run the damage assessment; REJECT returns the spoken reason immediately; otherwise save a proposal and read back the credit note (taxable, GST, total) plus any supervisor reasons.
- `confirm_action(proposal_id)`: **idempotent** (a second confirm replays the first result); proposals expire after 15 minutes; **credit is re-checked at commit time** (two proposals that each fit the limit must not both commit; the second escalates). On a breach or a soft damage failure → create an approval, write **nothing** to the ledger, return `PENDING_SUPERVISOR`.
- `cancel_action`; `undo_last` (compensating REVERSAL entry within a 10-minute window; cannot undo a delivery that has a live claim; history preserved); `decide_approval` (supervisor only; approve commits with `override`, reject closes it; a decided approval cannot be flipped).
- `payment_link` → `upi://pay?pa=…&pn=…&am=…&cu=INR&tn=…` (URL-encoded, deep link only); `record_payment` (webhook, **idempotent on txn_ref**); `eod_digest`; `ledger_view`; `trace`.
- Inject the clock (`now`) for tests.

## 9. ADK agent and Gemini Live (`tools.py`, `agent.py`, `server.py`)

**Tools** (plain Python functions with docstrings; ADK builds the schema; take `tool_context: ToolContext` for the actor; avoid `None` defaults in schemas): `lookup_retailer(retailer_name)`, `record_delivery(retailer_name, items: list[str])`, `report_damage(retailer_name, damaged_items: list[str], invoice_no: str, photo_attached: bool)`, `confirm_pending_action(proposal_id)`, `cancel_pending_action(proposal_id)`, `undo_last_action()`, `send_payment_link(retailer_name, amount: float)` (0 = full dues), `end_of_day_summary()`. **There is no approve/override tool, and a test must assert it.**

**System instruction** (Roman-script Hinglish, short replies) must state: never calculate money, GST or conversions, always read `speak` word for word; pass phrases exactly as spoken; writing is two steps and `confirm_pending_action` is called only after a clear yes to that exact read-back; ask exactly the clarification question on `NEEDS_CLARIFICATION`; say plainly when a claim is rejected or pending a supervisor and never bypass it; if audio is unclear or cut off ask for a repeat and **never guess a number**; confirm large numbers digit by digit; "wapas / undo / galti ho gayi" → undo.

**Live `RunConfig`:** `StreamingMode.BIDI`, `response_modalities=["AUDIO"]`, input and output audio transcription on, `realtime_input_config` with `AutomaticActivityDetection(start_of_speech_sensitivity=START_SENSITIVITY_LOW, end_of_speech_sensitivity=END_SENSITIVITY_LOW, prefix_padding_ms=200, silence_duration_ms=900)` so forklift beeps do not barge in and people who pause mid-sentence are not cut off, plus session resumption and sliding-window context compression. Let the model auto-detect language to preserve code-switching. Check every config field against the installed ADK / google-genai versions, because names change.

**Server:** `GET /health`; `GET /` console; websocket `/ws/{user_id}/{session_id}` (upstream: binary PCM16 mono 16 kHz → `LiveRequestQueue.send_realtime`, text JSON → `send_content`; downstream: `runner.run_live` events as JSON); REST `/api/trace`, `/api/ledger/{retailer_id}`, `/api/eod`, `/api/approvals`, `POST /api/approvals/{id}/{approve|reject}` (supervisor-only), `POST /api/upi/webhook` (idempotent; verify a signature in prod), `POST /api/claims/{id}/photo` (upload to Cloud Storage, store the path). Use a durable ADK session service in production and an in-memory one in dev.

## 10. Web console (proof the system works; this is what the demo video shows)

A tablet and phone first PWA, installable, offline shell. Large type, high contrast, usable in glare. Hindi/English label toggle. Design it deliberately, not as a generic template. Panels:
1. **Voice:** large push-to-talk plus a hands-free toggle; mic capture via `AudioWorklet` resampled to PCM16 mono 16 kHz; playback of model audio (PCM 24 kHz) with instant barge-in/interrupt; live input and output transcripts; a typed-text fallback; a clear connection and error state.
2. **Agent trace:** live list of tool calls and results with status, plus **flag chips** (FUZZY_NUM, LARGE_QTY, SELF_CORRECTED, STUTTER, …) and the exact `speak` text. This is the visible "validated in code" evidence.
3. **Approvals:** the supervisor queue with reasons, summary, photo thumbnail, approve and reject (requires a supervisor sign-in).
4. **Ledger:** retailer picker, balance, credit-limit bar, entries by kind, "send UPI link", undo history.
5. **End-of-day summary.**
Roles: `agent` sees voice and trace; `supervisor` also sees approvals. Show a persistent "DEMO DATA" badge.

## 11. Google Cloud deployment (`deploy/`)
Dockerfile (slim, non-root); Cloud Run with a **long request timeout, session affinity, min instances ≥ 1** for websockets; Cloud SQL Postgres via the Cloud SQL connector, with **Alembic migrations** and the same schema constraints (including the unique reversal index); Secret Manager for keys; a least-privilege service account (`aiplatform.user`, `cloudsql.client`, `secretmanager.secretAccessor`, storage object admin on one bucket); Firebase Auth or IAP for sign-in with `agent` and `supervisor` roles recorded in the audit trail; structured JSON logs; OpenTelemetry spans on every tool call; Terraform for all resources; a `deploy.sh` and CI that run tests then deploy. Document the optional ADK deployment to Vertex AI Agent Engine with trade-offs. Provide a cost note for the credits.

## 12. Tests and acceptance criteria (all must pass; these numbers were verified)

**GST:** 1000 @18% intra → CGST 90.00 + SGST 90.00; inter → IGST 180.00; 0% → 0; `q2(0.125)=0.13`, `q2(0.135)=0.14`.

**Invoice:** Sharma ← "do peti maggi", "ek bori chini": 192 packets × 12.50 = 2400 @12% = 2688.00; 50 kg × 43 = 2150 @5% = 2257.50; **total ₹4,945.50**; new balance 42,945.50. Read-back contains "192 packet". Nothing written before confirm. Raj Traders → IGST. Second confirm is an idempotent replay with one ledger row.

**Credit:** Gupta (limit 20,000, owes 5,000) ← "das peti tel" (120 pouches × 128 × 1.05 = ₹16,128) flags a breach; confirm → `PENDING_SUPERVISOR`, balance unchanged; supervisor approve → committed, balance 21,128.00; reject leaves the ledger untouched and cannot be flipped. Verma (₹1,000 headroom) with two "40 packet maggi" (₹560 each): the second **escalates at commit time**.

**Undo:** reversal entry (kinds OPENING, INVOICE, REVERSAL), expires after 10 minutes; proposals expire after 15.

**Damage** (Maggi, invoice price 12.50, 12%): 5 packets from a 96-pack peti, intra-state → taxable 62.50, tax 7.50, **total 70.00, AUTO_APPROVE**. 100 packets from a 96 peti → `PARTITIVE_EXCEEDS_PACK`. Container 288 on a delivery of 96 → `CONTAINER_EXCEEDS_DELIVERY`. SKU not on invoice → reject. 97 vs 96 delivered → `OVER_CLAIM`; with 70 already claimed, claiming 30 → `OVER_CLAIM` with remaining 26 in the message. 10 packets at 40% → taxable 50.00, CGST = SGST = 3.00. Inter-state → IGST 15.00 on 10 packets. pct 0/101/−5 → `BAD_DAMAGE_PCT`. 96 packets on a 2880 delivery → `VALUE_ABOVE_AUTO_LIMIT` + `PHOTO_REQUIRED` (photo clears only the latter). 5 of 20 packets → `RATIO_ABOVE_AUTO_LIMIT`. 100-hour-old delivery → `WINDOW_EXPIRED` (escalates, not rejects). 3 recent claims → `FREQUENT_CLAIMANT`. A pending claim blocks a second claim on the same units. **Property test:** 300 random valid claim sequences, intra and inter-state, rates 0/5/12/18: cumulative credit-note tax ≤ invoice tax.

**Workflow:** Sharma delivery "do peti maggi" then damage "ek peti mein se paanch packet phate hue maggi" → AUTO_APPROVE, ₹70.00, credit note CN-00001, balance = 38,000 + 2,688 − 70. "do bori maggi" → `UNIT_NOT_VALID_FOR_SKU` and the spoken reply mentions peti. "tel" → `AMBIGUOUS_SKU`. Delivery of 5 peti maggi then damage of 1 peti → NEEDS_SUPERVISOR (`RATIO_ABOVE_AUTO_LIMIT`), not written until approved, then balance falls by ₹1,344.00. Undo of a claim works, then the delivery can be undone. Payment link starts with `upi://pay?` and contains `am=1000.00`; webhook is idempotent on txn_ref.

**Parser corpus (hand-written JSON, expected `(sku, base qty, required flags)`):**
`teen peti maggi`→MAGGI 288 · `umm bhaiya teen peti maggi likh do`→288 · `teen peti maggi do`→288 [TRAILING_DO_DROPPED] · `teen teen peti maggi`→288 [STUTTER] · `teen peti peti maggi`→288 [STUTTER] · `teen peti maggi nahi char peti`→384 [SELF_CORRECTED] · `teen peti maggi nahi nahi char`→384 · `maggi teen peti matlab char peti`→384 · `do peti nahi nahi teen peti parle`→PARLEG 432 · `paanc peti maggi`→480 [FUZZY_NUM] · `panch peti maggi`→480 · `chaar peti maggi`→384 · `pachaas peti maggi`→4800 [LARGE_QTY] · `ek sau bees packet parle`→120 · `dedh peti maggi`→144 · `sawa peti maggi`→120 · `paune do peti maggi`→168 · `saade teen peti maggi`→336 · `aadhi peti maggi`→48 · `dhai peti parle`→360 · `do tin tel`→OIL15T 2 · `tin tel`→OIL15T 1 [AMBIGUOUS_TIN, ASSUMED_COUNT_1] · `tin peti maggi`→288 · `paanch katta atta`→ATTA10 5 · `ek bori chini`→SUGAR 50 · `dedh bori chini`→75 · `do quintal sugar`→200 · `five carton maggi`→480 · `do dozen parle`→24 · `10 peti maggi`→960 · `saath packet maggi`→60 · `दो पेटी मैगी`→192 · `तीन बोरी चीनी`→150 · `do peti maagi`→192 [FUZZY_SKU] · `maggi do peti aur paanch packet`→197 · `do peti aur paanch packet maggi`→197.
Clarify cases: `do bori maggi`→UNIT_NOT_VALID_FOR_SKU · `tel`→AMBIGUOUS_SKU · `teen dabba tel`→AMBIGUOUS_SKU · `do peti`→NO_SKU · `maggi`→NO_QTY · `paanch xyzzy`→UNKNOWN_SKU · `aadhi packet maggi`→FRACTIONAL_BASE_UNIT · `teen peti maggi char`→AMBIGUOUS_TRAILING_NUMBER · `maggi ke saath do peti parle`→AMBIGUOUS_SKU.
Damage phrases: `ek peti mein se paanch packet phate hue maggi`→qty 5, container 96, TORN, PARTITIVE · `aadhi peti maggi toot gayi`→48 BROKEN · `maggi 2 peti mein se 1 peti poori kharab`→96, container 192 · `do peti maggi leak`→192 LEAK · `teen packet maggi 40 percent kharab`→3, pct 40 · `paanch packet maggi phate nahi nahi chhe packet`→6 TORN, SELF_CORRECTED.

**Noise simulator (text level):** perturb clean phrases with dropped/duplicated/swapped letters, filler insertion, stutters, junk tokens, imperative tails ("likh do"), truncation. Classify each outcome as correct-clean, correct-flagged, clarify, wrong-but-flagged, or **SILENT_ERROR** (wrong and not flagged). **Acceptance: SILENT_ERROR = 0** over a fixed-seed run, and also over at least 25,000 fresh-seed perturbations. A first draft of this parser had 1.2% silent errors; the causes were the dropped unknown word ("ek sau *bes* packet" → 100), "char chaar" counted twice, "ten" for "teen", "tin tin", and repeats across fillers. Make sure all of these are fixed. Also assert that the read-back always states the resolved number and the base-unit count.

**ADK wiring test:** run the real ADK `Runner` with a scripted `BaseLlm` instead of Gemini and assert that the propose→confirm sequence mutates the ledger, that no confirm means no write, that a clarification returns as a tool result with no write, and that no tool named approve/override exists.
**Server tests:** supervisor endpoints return 401 without a token or with a wrong one, 200 once, 409 on a repeat; trace, eod and webhook idempotency work; the websocket route exists.

## 13. Noisy-speech evaluation harness (proof point C, acoustic layer)
- `evaluation/noise_mix.py`: mix a clean WAV with noise at **20, 10, 5 and 0 dB SNR** (unit-test the SNR math). Synthetic warehouse noises: engine hum, forklift beep bursts (about 2.4 kHz), clatter impulses, multi-speaker babble; plus a hook for real recorded noise files.
- `evaluation/utterances.csv`: ~40 scripted Hinglish utterances with ground truth (retailer, SKU, base quantity, expected flags or clarification), covering every corpus category above, plus a recording guide (device, distance, accents, speaking rate).
- `evaluation/run_audio_eval.py`: stream each (clip × SNR) into the ADK agent over Live with a fresh service per case, capture the tool calls, and score against ground truth: exact-match rate, clarification rate, wrong-but-flagged rate, **silent-error rate**, tool-call correctness, latency to first audio, per SNR. Emit `results.csv` and a Markdown report with a chart.
- **Never fabricate results.** If no real audio was recorded, the report must say so and show only the text-layer numbers. Label text-layer results as transcript-level, not acoustic robustness. If you can generate speech clips with a TTS API available to you, say clearly that they are synthetic.

## 14. Documentation deliverables (directly answer the jury)
- `docs/ARCHITECTURE.md`: a Mermaid diagram plus concrete detail of ADK agent and tools, Gemini Live, Cloud Run, Cloud SQL, Secret Manager, auth, Storage and observability, and the step-by-step data flow of **one delivery** and **one partial-damage dispute**. Include a trust-boundary section: what the LLM may and may not do.
- `docs/VALIDATION.md`: "How trade units and partial damage are validated in code", with real examples and a table of every reject, escalate and flag reason.
- `docs/NOISY_SPEECH_TESTING.md`: methodology, corpus, simulator, audio harness, **measured results** and limits.
- `docs/DEMO_SCRIPT.md`: a 90–120 second video script with a shot list: noisy-audio delivery with self-correction, a partial-damage claim approved, an over-claim rejected in spoken Hinglish, a big claim routed to a supervisor and approved in the console, the trace panel showing flags, undo, end-of-day summary.
- `README.md` (setup, env vars, run, test, deploy), `.env.example`, and a one-page **pitch update** (slide-ready text) summarising the stack, validation and noise results for the shortlisted-stage submission.

## 15. Known limitations to implement or document honestly
Loose goods are integer base units (sugar in whole kg; "sawa bori" = 62.5 kg is rejected with a spoken question); short-delivery disputes (retailer says fewer units arrived) should be implemented reusing the approval flow; GST rates must come from an HSN-keyed table loaded from official notifications, not the demo values; photo evidence is an upload, not image analysis; UPI is a deep link only; Devanagari support is partial; transcript-level robustness is not acoustic robustness.

## 16. Working method
1. Create a task list. Read the official ADK and Gemini Live docs for the **current** API names, model IDs and config fields before coding, and note any deviation from this spec.
2. Build in this order and **run tests at each step**: (1) catalog, lexicon, parser, resolver, GST, damage, with unit tests; (2) store and service with workflow tests; (3) noise simulator and the corpus, fix until silent errors are 0; (4) ADK tools and agent with the scripted-model test; (5) FastAPI server and REST tests; (6) the live Gemini path, **run for real** with audio and fix what breaks; (7) console, verified in a real browser with screenshots; (8) audio evaluation harness; (9) Postgres, auth, Terraform, Cloud Run deploy; (10) docs and demo script.
3. Do not skip verification. If something cannot be run (no key, no cloud project, no microphone), say exactly what was not run and why.
4. Finish with a summary: what works and was verified, what is unverified, measured noise results, deployed URL if any, and the top risks.

## Environment variables
`GOOGLE_API_KEY` or (`GOOGLE_GENAI_USE_VERTEXAI=TRUE`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`); `KHAATAFLOW_MODEL`; `DATABASE_URL`; `GCS_BUCKET`; `SUPERVISOR_TOKEN` (dev only); `FIREBASE_PROJECT_ID` or IAP audience (prod).
