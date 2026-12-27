# 6-Layer Zero-Leak Audit & 4-Wave Surgical Edit Protocol (v2.1)

## Part A: The 6-Layer Zero-Leak Audit Hard Gate (`pipeline-v2/audit_book_v2.js`)

In Phase 1, auditing only `05-translated/*.html` with 4 coarse rules allowed 1,000–14,500+ defects per book to reach editors. In Phase 2, **NO book may be released** until all 6 Layers pass on the **actual compiled BỘT JSON (`bot-preview/data/books/<slug>/*.json`), live assets, and Headless Chrome**.

Run command:
```bash
node translate-agents/pipeline-v2/audit_book_v2.js --book <slug> --chrome --strict
```

### Coverage Matrix (100% of Rendered BỘT Fields)
Every text/MathML check scans ALL of these fields:
- Top-level: `vi`, `viHtml`, `captionVi`, `titleVi`, `subtitleVi`, `labelVi`, `bodyHtmlVi`, `listHtmlVi`, `tableHtmlVi`
- Nested arrays: `paragraphs[].vi`, `items[].vi`, `headers[].vi/viHtml`, `rows[][].vi/viHtml`, `terms[].termVi/defVi`
- Bilingual VI branches: `.vn`, `.sub-vi`, `.cell-vi`, `.th-vi`, `.col-vn` inside `bodyHtmlBilingual`, `listHtmlBilingual`, `tableHtmlBilingual`
- Metadata & Accessibility: `meta.json`, `toc.json`, `aria-label`, `alt`, `data-alt`

### Pass Criteria by Layer

| Layer | Mandatory Checks | Hard Gate Target |
| :--- | :--- | :--- |
| **Layer 1: Structure & EN Integrity** | `01-raw` ↔ BỘT JSON parity (pages, ToC order, `<math>`, `equation`, tables, figures, problems, example solutions, MC stems); `0` empty pages; **`0` Vietnamese diacritics leaked into any EN field** (including `.eng`/`.sub-en`/`.cell-en`/`.th-en`/`.col-en` in `*Bilingual`); `0` EN+VI glued strings (`"ImpressionsLượt hiển thị"`). | **0 errors** |
| **Layer 2: Terminology, System Terms & 5-Component Consistency** | File `01` title format (`(Ấn bản N)`, `(Tập N)`); File `03` 3-region ToC (`Lời nói đầu` first, no `appendix.`/`other`, no `(English)` brackets); `0` prohibited legacy domain transliterations (`obitan`, `axit`, `bazơ`, `enzim`, `hoocmôn`, `mômen`, `tiếp thị`, `hộp tính năng`...); `0` untranslated `Figure/Table/Exhibit/credit:/Attribution:`; glossary compliance & anti-polysemy-leak check against EN pairs. | **0 errors** |
| **Layer 3: Numbers, Currency (`USD`), MathML & Encoding** | `0` `<mjx-container>`, `0` `<annotation-xml>`, `0` `___MATH_PLACEHOLDER___`, `0` split-node `<mn>46</mn><mo>.</mo><mn>75</mn>`, `0` `<mn>` decimal dots, `0` broken `<mfrac>` / empty `<msub>`/`<msup>`, `0` doubled punctuation after `</math>`, **`0` untranslated EN words/subscripts in `<mtext>`/`<mi>`**; `0` prose EN decimal dots / thousands commas / `$` signs / `đô la` amounts (locked `USD`) / unit spacing (`50-kg`, `độ °C`, `ML`) / Arabic centuries (`thế kỷ 18`); `0` `U+FFFD`/CJK/Cyrillic/doubled words (`hoạt động hoạt động`). | **0 errors** |
| **Layer 4: Style, Capitalization, Proper Nouns, Short EN & LLM Semantic Critic** | `0` em-dashes (`—`) in prose; `0` Title Case headings/ToC/table headers; `0` bracketed `(English)` in headings; **NO 15-char blind spot** → `0` untranslated short cells (`No`, `Yes`, `True`, `False`, `Solution`, `1st`, `2nd`) & `0` English `aria-label`/`alt`; `0` mistranslated company names (`Công ty X Corporation`); `0` AI-ese clichés; **Independent LLM Semantic Critic pass** (`semantic_critic` tier, Maker ≠ Checker) on every chapter + `semantic_critic_queue.json` to fix meaning drift, dropped modality (`may/might/some`), polysemy leakage, and >60-word merged sentences. | **0 mechanical errors + 100% Semantic flags resolved** |
| **Layer 5: 100% Images & Links** | `0` missing images on disk, `0` external CDN URLs, `0` `../assets/...` broken relative paths, `100%` `.vi.webp` exact `W×H` match & Vision Critic Contact Sheet PASS; **`0` broken internal links** (cross-chapter, `#anchor`, Exercise ↔ Answer Key, Summary → Section, no `./chapter-N/`). | **0 errors** |
| **Layer 6: Headless Chrome E2E & Live SHA-256** | Render representative pages (Preface, chapters, Summary, Key Terms, Exercises, Answer Key) in **both VI & Bilingual modes** on real Headless Chrome: `0` JS errors, `0` HTTP 404s, `0` broken images (`naturalWidth === 0`), `0` DOM `<mjx-container>`/`<annotation-xml>`/`___MATH_PLACEHOLDER___`. Post-deploy: **100% SHA-256 match** on `bot-liberosis.pages.dev`. | **100% PASS** |

---

## Part B: 4-Wave Surgical Edit Protocol (Post-Release Editorial Feedback)

If human editors submit a review spreadsheet or approved BỘT D1 comments after release, **NEVER run blind keyword `replaceAll`** (which caused 332–352 regressions per book in Phase 1). Follow this exact 4-wave protocol:

1. **Immutable Snapshot First:** Backup live `bot_data/`, `bot_assets/`, and `books.json` into `<book>/backup_pre_editN_YYYYMMDD/`.
2. **Dry-Run Exact Locator Verification:**
   - Match every row strictly by `(Page, Block ID, exact unique match of "Câu đang dịch (VI)")`.
   - If a match occurs `0` or `>= 2` times (except explicitly documented duplicate table cells), DO NOT mutate — log to skip/review list.
3. **Execute 4 Waves Sequentially:**
   - **Wave 1 (Text Fixes):** Apply `Phát sinh do sửa lần trước` → `Lỗi dịch` / `Không dịch` → remaining rows, updating BOTH single-language VI fields AND VI branches of `*Bilingual`. Never mutate `Lỗi bản gốc` unless explicitly marked `Sửa`.
   - **Wave 2 (Display, Links, MathML & Numbers):** Fix book-specific display bugs, links, MathML, number formatting, and sync `glossary.json` + downloadable `v4.xlsx/.csv`. Separate shared reader code bugs (`bot-preview/index.html`) cleanly from book data.
   - **Wave 3 (Missing Content Backfill):** Extract exact EN source from `01-raw`, translate per locked Glossary/Style Sheet, and **insert blocks from bottom of page to top** after verifying the preceding EN anchor block matches.
   - **Wave 4 (Figures):** Reconstruct ONLY listed/defective figures from clean EN originals via `image_pipeline_v2.js` + verify 100% EN|VI Contact Sheets.
4. **Anti-Regression Final Audit:**
   - Assert **`0` sentences modified outside the edit list (0 thay lan)**.
   - Assert **`0` bytes changed across ALL EN fields** (outside explicit Wave 2/3 EN structural fixes).
   - Assert **`0` images modified or deleted outside the figure list**.
   - Re-run `audit_book_v2.js --book <slug> --chrome --strict`, deploy, verify Live SHA-256, and advance `status` (`raw_translated` → `in_review` → `ready`).

