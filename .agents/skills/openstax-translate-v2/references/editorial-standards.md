# Editorial & Linguistic Standards (v2.1 — Hard-Locked)

This manual codifies the non-negotiable standards synthesized from 26 edited OpenStax books, editorial files `01`, `02`, `03`, `Quy tắc xuất glossary`, and `Các thuật ngữ hệ thống.csv`. The authoritative machine-readable copy lives at `standards/global-style-rules.json` and `standards/system-terms.json`.

---

## 1. Book Naming (`01`) & 6 OpenStax Domains (`02`)

### 1.1 Book Title Rules
- **Default casing:** Sentence case — capitalize only the first word and proper nouns (*Đạo đức kinh doanh*, *Hóa học đại cương*, *Lịch sử thế giới*, *Kinh tế học vi mô*).
- **"Nhập môn" / "Nguyên lý" prefix rule:** Capitalize the first letter of the subject noun phrase immediately following `Nhập môn` or `Nguyên lý` (*Nhập môn Khoa học máy tính*, *Nhập môn Thống kê*, *Nguyên lý Kế toán tài chính*, *Nguyên lý Marketing*, *Nguyên lý Quản trị*, *Nguyên lý Tài chính*, *Nguyên lý Khoa học dữ liệu*).
- **Edition:** Always `(Ấn bản N)` — NEVER `(2e)`, `(3e)`, or `(Tái bản lần thứ 2)`.
- **Volume:** Always `(Tập N)` inside parentheses with capitalized `Tập`.

### 1.2 6 Canonical OpenStax Domains (Multi-category Supported)
| Field (`field`) | Slug (`fieldSlug`) | OpenStax Category | Domain Glossary File |
| :--- | :--- | :--- | :--- |
| Kinh doanh | `kinh-doanh` | Business | `standards/domain-glossaries/kinh-doanh.json` |
| Khoa học xã hội | `khoa-hoc-xa-hoi` | Social Sciences | `standards/domain-glossaries/khoa-hoc-xa-hoi.json` |
| Toán học | `toan-hoc` | Math | `standards/domain-glossaries/toan-hoc.json` |
| Khoa học máy tính | `khoa-hoc-may-tinh` | Computer Science | `standards/domain-glossaries/khoa-hoc-may-tinh.json` |
| Khoa học tự nhiên | `khoa-hoc-tu-nhien` | Science | `standards/domain-glossaries/khoa-hoc-tu-nhien.json` |
| Nhân văn | `nhan-van` | Humanities | `standards/domain-glossaries/nhan-van.json` |

---

## 2. Three-Region Book Structure (`03`)

1. **Front Matter (Đầu sách):**
   - First ToC item is always **`Lời nói đầu`**.
   - Welcome sentence follows the frozen pattern in `standards/global-style-rules.json` inserting exact homepage `titleVi`.
   - *"About OpenStax"* paragraph uses the exact frozen Vietnamese translation (short vs long 25/30 books variant; never mistranslate `"corporation"` as `"công ty"`).
   - Preface subheadings use unified system translations without repeating the book title (e.g., `Về OpenStax`, `Về các tài nguyên của OpenStax`, `Tùy chỉnh`, `Ghi công hình ảnh`).
2. **Chapters (Chương):**
   - Opening page (`Introduction`) → **`Giới thiệu`**; `Chapter Outline` box → **`Đề cương chương`**; `Unit Introduction` → **`Giới thiệu phần`** (drop leading number).
   - Learning objectives lead-in is always **`Đến cuối phần này, bạn sẽ có thể:`** (even if EN writes `students` or `do the following:`).
   - Chapter titles: Sentence case, no leading `"Chương N:"`, no `"&"`. Must match 100% across `toc.json`, page header, Chapter Outline, Chapter Summary, and in-text cross-references.
3. **Back Matter (Cuối sách):**
   - Appendix group: **`Phụ lục`**; each appendix page: **`Phụ lục X: Tên`** (no parenthetical English).
   - Answer Key group: **`Đáp án`**; children: **`Chương N`** (no redundant `"Đáp án câu hỏi ôn tập (Chương N)"`).
   - References: **`Tài liệu tham khảo`** (never expose technical labels like `other` or `appendix.`).
   - **Index (Chỉ mục):** Do NOT translate per project policy.
   - Preserve exact OpenStax EOC page order (e.g., `Key Terms` before `Summary` if OpenStax has it that way).

---

## 3. Numbers, Units, Currency & Dates (All Surfaces: Prose, Tables, MathML, Figures)

| Item | Hard-Locked Standard |
| :--- | :--- |
| **Currency** | Always **`number + USD`** (`100 USD`, `27.000 USD`, `892,50 USD`). **Zero `$` signs** on the VI side. Keep *"đô la"* ONLY when referring to the currency itself (*"đô la Mỹ lên giá"*). |
| **Decimal separator** | Comma **`,`** (`0,79`, `6,371 × 10⁶`). |
| **Thousands separator** | Period **`.`** for quantities/currency of ≥ 4 digits (`2.500`, `10.000`, `1.392.000`), excluding years (`2026`), codes, and statute numbers. |
| **Decimal coordinates / lists** | Semicolon **`;`** when elements contain decimal commas: `(2,5; 3,7)`, `t = 0,0; 15,0; 30,0 s`. |
| **Percentages & Units** | Percent attached (`15%`). Space before unit (`50 kg`, `30,0 °C`, `1 m`, `1 lít` — NEVER `50-kg`, `độ °C`, `kgm`, or `ML` for `mL`). Lowercase Vietnamese unit names per Decree 86/2012/NĐ-CP (`kelvin`, `joule`, `pascal`, `newton`, `watt`, `hertz`, `dalton`). |
| **Imperial units** | Keep original numbers (so answer keys stay valid); translate unit names (`dặm`, `pound`, `gallon`, `dặm/giờ`; drop dot after `in`). |
| **Centuries / Dates / Eras** | Centuries in **Roman numerals** (`thế kỷ XVIII`, never `thế kỷ 18` or `thế kỷ thứ 18`). Dates: `dd/mm/yyyy`. Eras: `BCE → TCN`, `CE → CN`, `c./circa → k./khoảng`. |

---

## 4. Language, Orthography, Style & Capitalization

- **ZERO Em-dashes (`—`) in Vietnamese prose:** Replace with commas, colons, parentheses, or split into two crisp sentences.
- **Orthography `i/y` (QĐ 1989/QĐ-BGDĐT):** Consistently write **`i`** after initial consonants (`kì, kĩ, lí, mĩ, tỉ`: *chu kì, kì đầu, kĩ thuật, vật lí, sinh lí, tỉ lệ, ti thể, kí sinh, phân li, cách li*), except proper names (*Hoa Kỳ, Mỹ*). Never mix `i/y` in the same book.
- **`Hoa Kỳ` vs `Mỹ`:** Use **`Hoa Kỳ`** for government agencies, laws, constitution, institutions, national macroeconomic statistics, and *"Hợp chúng quốc Hoa Kỳ"*. Use **`Mỹ`** by default for people, companies, markets, culture, geography, and *"đô la Mỹ"*.
- **Pronouns:** Consistent `bạn` (`you`) / `chúng ta` (`we`); use `chúng tôi` when authors speak about themselves.
- **Anti-"AI-ese":** Never merge multiple English sentences into >55-word Vietnamese sentences; always preserve hedging/modality (`may`, `might`, `perhaps`, `potentially`, `some → một số`, never inflate to `nhiều`); ban inflated clichés (`bài toán`, `bệ phóng`, `lăng kính`, `tay chơi lớn`, `ngọn hải đăng`).
- **Capitalization:** Sentence case on all headings (`h1–h6`), ToC, table headers, captions, and figure labels (**zero Title Case**, **zero parenthetical `(English)`**). Lowercase all common nouns & technical terms mid-sentence (only capitalize proper nouns). Key Terms definitions: capitalize first letter, no trailing period.

---

## 5. Domain-Specific Hard Rules & Do-Not-Translate Zones

- **Science (`khoa-hoc-tu-nhien`):** Strictly follow **IUPAC (CT GDPT 2018)** (`orbital, enthalpy, entropy, acid, base, anode, cathode, gene, allele, enzyme, hormone, synapse, hydrogen, sodium, potassium, calcium...`; keep 10 traditional Vietnamese metal names where standard) and **NĐ 86/2012/NĐ-CP** (`moment, module, mode, tensor`). **NEVER use legacy transliterations** (`obitan, entanpi, axit, bazơ, photpholipit, enzim, hoocmôn, xináp, alen, cacbon, mômen, môđun`). Distinguish DNA *tái bản* vs chromosome *nhân đôi*.
- **Business/Econ (`kinh-doanh`):** Follow VAS / Circular 200 / IFRS. Lock `return = tỷ suất sinh lời` (`yield = lợi suất`), `ratio = hệ số`, `employer = người sử dụng lao động`, `state = bang`, keep `marketing`.
- **Humanities (`nhan-van`):** Use `Thời kỳ` (never `Thời đại`), `Kitô` (never `Cơ Đốc`), `đế quốc` (never `đế chế`), `Italy`/`Australia`, `Nghị viện` (`Parliament`) vs `Quốc hội` (`Congress`).
- **Do-Not-Translate (DNT) Zones:**
  1. Foreign company/business names (never prepend *"Công ty"* to `Rayco Corporation`).
  2. `References` & `Endnotes` (preserve original author, article, book, journal, and publisher names for scholarly lookup).
  3. Source code (`code`, `pre`), variable/function names, Excel functions/menus, R/Python/SQL commands.
  4. URLs (preserve exact casing and characters).
  5. Italic Latin binomial taxa (*Homo sapiens*, *Escherichia coli*...).
  6. International SI, mathematical, and chemical symbols (`sin`, `cos`, `lim`, `mol`, `pH`, `DNA`, `ATP`, `H₂O`...).

