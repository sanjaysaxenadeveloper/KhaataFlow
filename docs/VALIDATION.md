# Deterministic Validation Rules (Trade Units, GST, and Partial-Damage Disputes)

**Honesty Notice:** All seed SKU prices, pack sizes, HSN codes, and GST rates in `src/core/catalog.ts` are **DEMO DATA**. In production, tax rates must be loaded from an official HSN-keyed notification table.

## 1. Exact Trade-Unit Arithmetic (`src/core/parser.ts`, `src/core/resolve.ts`)

All quantities are calculated with exact `BigInt` rational `Fraction` arithmetic — floating-point drift is impossible:

- `dedh peti maggi` = `3/2 × 96` = `144 packet`
- `sawa peti maggi` = `5/4 × 96` = `120 packet`
- `paune do peti maggi` = `7/4 × 96` = `168 packet`
- `saade teen peti maggi` = `7/2 × 96` = `336 packet`
- `aadhi packet maggi` = `1/2 × 1` = non-integer -> **rejected with `FRACTIONAL_BASE_UNIT`**
- `sawa bori chini` = `5/4 × 50` = `62.5 kg` -> **rejected with `FRACTIONAL_BASE_UNIT`** (loose goods are integer base units in this prototype)
- `do bori maggi` -> **rejected with `UNIT_NOT_VALID_FOR_SKU`** (*"Maggi Masala 70g ke liye 'bori' valid nahi hai. packet, dozen, peti mein bolo."*)
- `do tin tel` -> `tin` filters overlapping `tel` SKUs (`OIL1L` vs `OIL15T`) cleanly to `OIL15T`, whereas bare `tel` or `teen dabba tel` raises **`AMBIGUOUS_SKU`**.

## 2. Parser Confirmation Flags (Never Silently Drop Noise)

Every flag in `CONFIRM_FLAGS` forces an explicit stronger spoken Hinglish verification read-back:

| Flag | Trigger | Spoken Effect |
|---|---|---|
| `FUZZY_NUM` | Fuzzy match (`≥ 0.8`, len `≥ 4`) on number/multiplier/modifier (e.g. `paanc`) | Doubt warning + full number read-back |
| `FUZZY_WORD` | Fuzzy match on trade unit, damage term, or retailer alias | Doubt warning |
| `FUZZY_SKU` | Fuzzy match on SKU alias (e.g. `maagi` -> `MAGGI`) | Doubt warning |
| `STUTTER` | Repeated number/unit by value, including spelling variants (`char chaar`) and across fillers (`paanch umm paanch`, `tin tin`) | Doubt warning |
| `SELF_CORRECTED` | Correction marker (`nahi`, `matlab`, `sorry`, `ruko`, etc.) overrides prior slot | Doubt warning |
| `HOMOPHONE_RISK` | Acoustic near-homophones (`ten` vs `teen`; `saat`/`aath` vs `saath`) | Doubt warning |
| `TRAILING_DO_DROPPED` | Imperative trailing `do` after a complete quantity (`teen peti maggi do`) | Doubt warning |
| `AMBIGUOUS_TIN` | Bare `tin` at start without count (`tin tel` -> 1 tin) | Doubt warning |
| `ASSUMED_COUNT_1` | Unit spoken without a number | Doubt warning |
| `ASSUMED_UNIT` | Number spoken without a unit (defaults to SKU default unit) | Doubt warning |
| `PARTITIVE` | Partitive damage phrase (`mein se`, `me se`, `out of`) | Doubt warning |
| `LARGE_QTY` | Resolved quantity exceeds SKU `typicalMax` (e.g. `50 peti maggi` > `30`) | *"Quantity bahut zyada hai, number dhyan se check karo."* |
| `UNMATCHED_WORD` | Any unknown SKU-position token not matched to winning SKU (e.g. `ek sau bes packet parle`) | Doubt warning — never silently ignored |

## 3. Partial-Damage Hard Rejections (`REJECTED_BY_POLICY`)

| Code | Condition |
|---|---|
| `SKU_NOT_ON_INVOICE` | Claimed SKU was not billed on the target delivery invoice |
| `OVER_CLAIM` | `priorClaimedQty (committed + pending) + newClaimQty > deliveredQty`; message states delivered, prior, and remaining units |
| `PARTITIVE_EXCEEDS_PACK` | Claimed units exceed the stated container pack (e.g., 100 packets from a 96-packet peti) |
| `CONTAINER_EXCEEDS_DELIVERY` | Stated container exceeds total delivered quantity on the invoice |
| `BAD_DAMAGE_PCT` | Damage percentage outside integer `1..100` |
| `NOTHING_CLAIMABLE` | Empty claim or zero credit value |

## 4. Partial-Damage & Credit Soft Escalations (`PENDING_SUPERVISOR`)

| Code | Policy Threshold | Behavior |
|---|---|---|
| `VALUE_ABOVE_AUTO_LIMIT` | Credit note total `> ₹1,000.00` | Escalates to Supervisor; nothing written to ledger |
| `RATIO_ABOVE_AUTO_LIMIT` | Credit taxable / invoice taxable `> 5%` | Escalates to Supervisor |
| `WINDOW_EXPIRED` | Delivery older than `72 hours` | Escalates to Supervisor (not rejected) |
| `FREQUENT_CLAIMANT` | `≥ 3` claims by same retailer in last 7 days | Escalates to Supervisor |
| `PHOTO_REQUIRED` | Credit note total `> ₹1,000.00` without photo evidence | Escalates to Supervisor (cleared when photo attached) |
| `CREDIT_LIMIT_EXCEEDED` | `currentBalance + invoiceTotal > creditLimit` (re-checked at **commit time**) | Escalates delivery to Supervisor; nothing written to ledger |

## 5. GST Rounding & Tax Clamping (`src/core/gst.ts`)

- All amounts are integer paise (`₹1 = 100 paise`) rounded with `ROUND_HALF_UP` (`0.125 -> 0.13`, `0.135 -> 0.14`).
- Intra-state (`stateCode === "27"`): `CGST = SGST = q2(taxable × rate / 200)` (always symmetric).
- Inter-state (`stateCode !== "27"`): `IGST = q2(taxable × rate / 100)`.
- Credit notes reuse the **original invoice line's unit price and GST rate**, and clamp reversed tax per SKU so cumulative credit-note tax across any sequence of partial claims **never exceeds the tax originally charged** (verified across 300 randomized multi-step claim sequences in `tests/gst.test.ts`).
