# Image Localization Standard (v2.1 — 13 Criteria & Autonomous Visual QA)

Derived from `Tiêu chí hình dịch đạt chuẩn` and 1,600+ figure errors remediated across Phase 1 books (Biology 2e, Chemistry 2e, Physics 1, Calculus 1, World History 1 & 2, Macroeconomics 3e, Managerial Accounting, CS, Data Science).

---

## 1. The 13 Non-Negotiable Quality Criteria

1. **Correct Triage:** Translate ONLY figures whose text is needed to understand content (diagrams, charts, graphs, image-tables, labeled maps, flowcharts, timelines). **NEVER translate** photographs of people/scenery/objects/micrographs, real software screenshots (Excel, RStudio, Python, IDE, web apps), posters, or street signs where text is a visual artifact — translate their captions only (and summarize poster text in the caption if helpful).
2. **Completeness:** Every meaningful label (title, axis names, legend, tick labels, cell text, callout tags) is translated — zero leftover English words/fragments (`on`, `is undefined`, `1 Liter`, `Figure 6.6`, `Table 11.26`).
3. **Preserve Non-Translatables:** Proper names, formulas, SI/chemical symbols, code snippets, and URLs remain intact.
4. **Contextual Accuracy:** Matches the meaning in the figure and the surrounding prose referencing the figure.
5. **Absolute Terminology & Subscript Consistency:** 100% locked to `glossary-v2.json` AND `formula_subscripts.json` (`F_tổng`, `KT`, `Số lượng` vs `Lượng`, `m_thợ săn`...).
6. **Natural Concise Vietnamese:** Crisp labels that fit naturally; never awkward word-for-word phrasing.
7. **Vietnamese Number, Currency & Casing Conventions:** Decimal comma **`,`** (including all 84+ atomic weights on Periodic Tables!), thousands period **`.`**, **`USD`** (never `$`), lowercase unit names with space (`1 m`, `1 lít`, never `ML` for `mL`), Sentence case (only capitalize first letter of label and proper nouns).
8. **Design Fidelity:** Identical layout, color palette, gridlines, curves, arrows, vectors, and element positions as the OpenStax original.
9. **Zero Overlap / Overflow:** No text spilling outside boxes, colliding with curves/axes/arrows/other labels, or obscuring graphic details.
10. **Readability & Uniform Font Sizing:** Font size ≥ original, full Vietnamese diacritics (`Helvetica Neue`, `Arial`, `Times New Roman`), uniform font sizes across X-axis, Y-axis, and peer nodes.
11. **Sharpness:** Exact original pixel dimensions (`W × H`), zero blur/pixelation, exported as high-quality `.vi.webp` (`quality >= 90`).
12. **Seamless Integration:** Looks natively designed in Vietnamese — **zero opaque white-box patches**, **zero peeking English ink**, **zero mismatched background rectangles** (e.g., dark text on dark decision-tree buttons).
13. **Attribution Preserved:** Author credits and license notes preserved intact.

---

## 2. 5-Stage Autonomous Image Pipeline (`pipeline-v2/image_pipeline_v2.js`)

### Stage 5.1 — 100% Asset Inventory
Run `node translate-agents/pipeline-v2/image_pipeline_v2.js --inventory --book <slug>`.
- Must capture **ALL** images: numbered `<figure>`, unnumbered figures, **inline formula/table images** (e.g. 545 inline images in Managerial Accounting), images inside Callouts, Tables, Example Solutions, Exercises, Answer Keys, and Appendices.
- Verify `externalCdnUrls === 0` and `relativeBrokenPaths === 0`.

### Stage 5.2 — 3-Track Vision Triage
Classify every unique image into exactly one track:
- **Track A (`pass_through`):** Keep original `.jpg`/`.png` untouched (photos, micrographs, real software/code/Excel screenshots, pure-symbol math plots with no EN words and no EN decimal dots/`$`).
- **Track B (`hybrid_svg`):** Reconstruct from clean EN original using **Multi-Mode Seamless Inpainting** + **Vector SVG overlay**.
- **Track C (`full_vector_rebuild`):** Rebuild completely in HTML/SVG via Headless Chrome (image-based tables, Periodic Table of Elements, accounting T-accounts/journals, pure block diagrams).

### Stage 5.3 — Locked Label Manifest (`image_labels_manifest.json`)
Extract all original strings/numbers per Track B/C image and translate them against:
1. `<book>/glossary-v2.json`
2. `<book>/formula_subscripts.json`
3. Surrounding section caption/prose
4. Vietnamese formatting rules (`,`, `.`, `USD`, unit spacing, Sentence case).

### Stage 5.4 — Seamless Rendering Rules (Mandatory Technical Guards)
- **ALWAYS source from `<book>/assets/<stem>.jpg` (raw EN original)** — never edit on top of a previous `.vi.webp`.
- **ALWAYS set `sharp.cache(false)`** to prevent stale-buffer artifacts across retries.
- **Inpainting mode selection (`inpaintBoxes` in `image_pipeline_v2.js`):**
  - `horizontal`: vertical gradients or horizontal bands with top/bottom borders.
  - `vertical`: horizontal gradients or rows with left/right borders.
  - `bilinear`: smooth 2D shaded/organic backgrounds.
  - `median`: solid colored boxes (auto-samples exact border RGB).
  - `harmonic` (with optional `inkThreshold`): geographic/historical maps, curves, grids, coastlines, and arrows.
- **BANNED Techniques:**
  - **NEVER** paste opaque `#ffffff` rectangles over colored backgrounds, gridlines, axes, curves, or maps.
  - **NEVER** use OCR-fallback auto-stamping.
  - **NEVER** place vertical year labels colliding with negative time-series curves (reposition years horizontally at bottom axis).
- **Typography:** Preserve italic math variables (`x`, `f`, `g`), superscripts/subscripts (`10ⁿ`, `F⃗`), and use transparent RGBA or subtle soft halos (`paint-order: stroke`) on map terrain.
- **Dimension lock:** Assert `outMeta.format === 'webp' && outMeta.width === enMeta.width && outMeta.height === enMeta.height && bytes >= 1000`.

### Stage 5.5 — Autonomous Visual QA Loop (Replaces Manual 5-Sample Gate)
1. Run `node translate-agents/pipeline-v2/image_pipeline_v2.js --contact-sheets --book <slug>` to generate high-resolution side-by-side **`EN GỐC | VI MỚI`** pair sheets (6 pairs per sheet) for **100% of `.vi.webp` images**.
2. Pass every Contact Sheet to the **Vision Critic AI** (`vision_triage_and_qa` tier, prompt in [prompts-kit.md](./prompts-kit.md)) evaluating all 13 criteria.
3. For every image scored `FAIL`, log exact defect coordinates/issues (e.g., `"tràn khung ô Bước 7"`, `"còn dấu chấm 0.45"`, `"lệch cỡ chữ trục tung"`, `"chữ đè đường cong"`) → regenerate ONLY failed images with adjusted SVG box/font/inpaint specs → re-run Contact Sheet & Vision Critic (up to **2 auto-retry rounds**) until **100% PASS**.
4. Run `node translate-agents/pipeline-v2/image_pipeline_v2.js --verify --book <slug>` and ensure exit code `0`.

