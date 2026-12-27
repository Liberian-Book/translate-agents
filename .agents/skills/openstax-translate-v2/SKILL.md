---
name: openstax-translate-v2
description: >-
  End-to-end Zero-HITL workflow for translating OpenStax university textbooks into
  academic Vietnamese (text, MathML formulas, diagrams/maps/tables, BỘT Clean JSON,
  and 6-Layer Zero-Leak Audit). Use this skill whenever starting a new OpenStax book
  translation, curating domain glossaries, localizing MathML or textbook figures,
  auditing a translated book, or applying surgical editorial fixes without regression.
---

# OpenStax Textbook Translation Skill (v2.1 — Zero-HITL Autonomous Pipeline)

This skill encodes the full production standard distilled from 26 translated OpenStax books (96,508+ editorial audit rows and 44 remediation logs) so any agent or contributor cloning `Liberian-Book/translate-agents` can translate new textbooks with consistent publication-grade quality **without human-in-the-loop intervention during translation**.

## Core Architecture (3 Pillars)

1. **Machine-Readable Domain Truth Packs** (`standards/`):
   - `standards/global-style-rules.json` — Locked rules from editorial standards `01` (naming), `02` (6 OpenStax domains), `03` (3-region book structure + frozen Preface templates), currency (`số + USD`), numbers/units, `i/y` (QĐ 1989), `Mỹ/Hoa Kỳ`, zero em-dash (`—`), and Do-Not-Translate zones.
   - `standards/system-terms.json` & `system-terms.csv` — 174 canonical OpenStax UI/box/EOC labels (global + per-domain).
   - `standards/domain-glossaries/<fieldSlug>.json` — 6 editor-vetted master domain glossaries (`kinh-doanh`, `khoa-hoc-tu-nhien`, `khoa-hoc-xa-hoi`, `toan-hoc`, `khoa-hoc-may-tinh`, `nhan-van`) compiled from 26 Phase 1 books (~18,500+ normalized terms with polysemy flags & disambiguation notes).
   - `standards/model-routing.json` — Tiered Model Routing (`Maker ≠ Checker`: high-reasoning / strong Vietnamese models for Glossary, Semantic Critic & Visual QA; `low`/`medium` reasoning for bulk translation — **never `reasoning_effort: "none"`**).
2. **Executable Standalone v2.1 Pipeline** (`pipeline-v2/`): Every stage from a single OpenStax URL to deployed BỘT Clean JSON is scripted, portable (auto-resolves sibling `../web-site` — from `Liberian-Book/web-site` — or `../bot-preview`, and `books/<slug>/`), and strictly separates EN source fields (`0` bytes modified) from VI fields.
3. **6-Layer Zero-Leak Audit Hard Gate**: Audits run directly on compiled BỘT JSON (`../web-site/data/books/<slug>/*.json`), live assets (`../web-site/assets/<slug>/`), and Headless Chrome across **100% of rendered fields** (including `callout`, `list`, `table.headers`, `aria-label`/`alt`, and VI branches of `*Bilingual`).

## Detailed Reference Manuals (Load On Demand)

- **Editorial, Naming, Number, Currency & Style Rules:** [references/editorial-standards.md](./references/editorial-standards.md)
- **Image Localization (13 Criteria, Seamless Inpainting + SVG & Vision QA):** [references/image-localization.md](./references/image-localization.md)
- **6-Layer Audit Specification & 4-Wave Surgical Edit Protocol:** [references/audit-6-layers.md](./references/audit-6-layers.md)
- **Reusable AI Prompt Templates (Maker / Critic / Vision QA):** [references/prompts-kit.md](./references/prompts-kit.md)

---

## 8-Step Autonomous Execution Runbook

### Step 0 — Initialize Book Style Sheet (`init_book_v2.js`)
Starting from an OpenStax book URL, auto-validate book title (file `01`), map to 6 OpenStax domains (file `02`), and bind the domain glossary + prohibited legacy terms + locked style rules into `books/<slug>/book-style-sheet.json`:
```bash
node pipeline-v2/init_book_v2.js \
  --url https://openstax.org/books/<book-slug>/pages/preface \
  --title-en "<OpenStax English Title>" \
  --title-vi "<Standard Vietnamese Title>" \
  --domains <fieldSlug1[,fieldSlug2]> \
  --description-vi "<Short Vietnamese summary>"
```

### Step 1 — Scrape from Single OpenStax URL, Clean DOM/MathML & Pre-flight (`scrape_openstax_v2.js`)
Run the generic URL-only scraper (automatically fetches `__PRELOADED_STATE__` tree, saves `scrape-plan.json`, downloads 100% pages into `01-raw/`, downloads 100% images locally into `assets/`, strips `<mjx-container>` & `<annotation-xml>` in `02-clean/`, wraps bilingual + EOC into `04-prep/` using dynamic labels from `standards/system-terms.json`, and runs built-in Pre-flight Parity Audit):
```bash
node pipeline-v2/scrape_openstax_v2.js \
  --url https://openstax.org/books/<book-slug>/pages/preface \
  --concurrency 12
```
Verify `preflight_audit_v2.json` reports `"passed": true` (`0` missing pages/equations/problems, `0` external CDN URLs, `0` `<mjx-container>` leaks).

### Step 2 — 3-Tier Automated Terminology Engine (`glossary_v2.js`)
1. Extract candidates, lock 100% of existing terms from `standards/domain-glossaries/<domain>.json`, and isolate ONLY brand-new delta terms + unknown box labels:
   ```bash
   node pipeline-v2/glossary_v2.js --extract --book <book-slug>
   ```
2. Run **AI Maker → AI Critic** (using prompts in [references/prompts-kit.md](./references/prompts-kit.md) and `glossary_maker` / `glossary_critic` tiers in `standards/model-routing.json`) on `03-glossary-v2/delta_candidates.json` & `unknown_system_labels.json` → save `03-glossary-v2/delta_curated.json` and update `customBookSystemTerms` in `book-style-sheet.json`.
3. Merge, run automated glossary audit (`0` errors required), and export `glossary.csv`, `glossary-v2.json`, and BỘT `v4.xlsx/.csv`:
   ```bash
   node pipeline-v2/glossary_v2.js --merge --book <book-slug>
   ```

### Step 3 — Lock 3-Region ToC & Self-Checked Dry-Run
1. Lock all 3 regions per file `03` (frozen Preface welcome & *Về OpenStax*, chapter intro/outline/objectives lead-in, clean `Phụ lục` / `Đáp án` / `Tài liệu tham khảo`).
2. Dry-run Step 4A + Step 6 + Step 4B + Step 7 (Layers 1–4) on `preface.html` + 1 complex section (with tables, MathML, callouts, exercises). Fix any prompt/rule drift before bulk translation.

### Step 4 — Bilingual Text Translation & MathML Localization
- **4A — Text (`api_translate_v2.js`):** Injects **100% of matching glossary terms** (no 35-term cap) with `descVi` + polysemy `notes`, dynamic `book-style-sheet.json`, zero outdated hardcoded prompts, `reasoning_effort: low/medium`, and per-chunk integrity guards (supports `--file`, `--chapter <N>`, or `--all` with automatic resume):
  ```bash
  node pipeline-v2/api_translate_v2.js --book <book-slug> --all --concurrency 3
  ```
- **4B — MathML (`localize_mathml_v2.js`):** Generate `books/<book-slug>/formula_subscripts.json` (high-reasoning tier, synced 1-to-1 with Glossary & Step 5 figures), then deterministically localize all VI-side MathML on compiled BỘT JSON (numbers, split-node decimals, `;` coordinates, `$` → `USD`, `<mtext>`/`<mi>` subscripts, trailing punctuation, `0` bytes touched on EN):
  ```bash
  node pipeline-v2/localize_mathml_v2.js --book <book-slug> --apply
  ```

### Step 5 — Image Localization & Autonomous Vision QA (`image_pipeline_v2.js`)
Follow all 13 criteria in [references/image-localization.md](./references/image-localization.md):
1. Inventory **100% of images** (numbered + unnumbered + callout/table/solution/inline formula images):
   ```bash
   node pipeline-v2/image_pipeline_v2.js --inventory --book <book-slug>
   ```
2. Triage into **Track A** (pass-through photos/real UI/code/pure-symbol plots), **Track B** (Hybrid Seamless Inpaint + Vector SVG), **Track C** (Full Vector SVG/HTML Rebuild).
3. Build `image_labels_manifest.json` locked 1-to-1 to `glossary-v2.json` + `formula_subscripts.json` + Vietnamese numbers/USD/Sentence Case.
4. Render directly from original EN assets (`sharp.cache(false)`, exact `W×H`, **NEVER opaque `#ffffff` white-box pasting**, **NEVER OCR fallback**).
5. Generate **100% EN|VI Contact Sheets** and run Vision Critic Auto-Retry (max 2 rounds until 100% PASS):
   ```bash
   node pipeline-v2/image_pipeline_v2.js --contact-sheets --book <book-slug>
   node pipeline-v2/image_pipeline_v2.js --verify --book <book-slug>
   ```

### Step 6 — Compile BỘT Clean JSON & Normalize Links (`build_bot_v2.js`)
Compile directly from `books/<book-slug>/chapter-*/05-translated/*.html` (or legacy `.html/`) straight into the companion website repo `../web-site/` (`Liberian-Book/web-site`):
```bash
node pipeline-v2/build_bot_v2.js --book <book-slug>
```
- Automatically reads `book-style-sheet.json` to add/update the book card in `../web-site/data/books/books.json` while preserving all existing books.
- Unwraps `<mjx-container>`, strips `<annotation-xml>`, rewrites inline images inside `tableHtml*`, `bodyHtml*`, `listHtml*` (preserving EN images inside `.eng` in bilingual mode) BEFORE pruning unused assets, syncs `meta.json`/`toc.json`/`glossary.json`, and excludes review comments (`comments.json`).
- Re-run Step 4B (`localize_mathml_v2.js --book <book-slug> --apply`) right after Step 6 so compiled BỘT JSON MathML is 100% localized.

### Step 7 — 6-Layer Zero-Leak Audit Hard Gate (`audit_book_v2.js`)
Run the full 6-layer auditor directly on `../web-site/` JSON, assets, and Headless Chrome:
```bash
node pipeline-v2/audit_book_v2.js --book <book-slug> --chrome --strict
```
- Also run the **Independent LLM Semantic Critic** (`semantic_critic` tier in `model-routing.json`, Maker ≠ Checker) over chapter `(EN, VI)` pairs and `semantic_critic_queue.json`.
- **Hard Gate Rule:** Any defect in Layers 1–6 triggers targeted surgical fixes (**NEVER blind `replaceAll`**) and re-auditing until **0 systemic errors** remain.

### Step 8 — Deploy, Live Verification & Knowledge Feedback Loop
1. Preview locally (`npm run dev:bot`) or push `../web-site/` to `Liberian-Book/web-site` / deploy via Cloudflare Pages (`npm run deploy:bot`), then verify HTTP 200 + live Chrome rendering.
2. Refresh Domain Truth Packs after book completion (`npm run truth-packs`) so verified new terms flow into future books.
3. For any post-release editor spreadsheet, strictly execute the **4-Wave Surgical Edit Protocol** in [references/audit-6-layers.md](./references/audit-6-layers.md).

