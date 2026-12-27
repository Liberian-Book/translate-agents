# Master Workflow v2.1: Quy trình Dịch sách OpenStax Tự động (Zero-HITL)

> **Phiên bản:** `2.1.0` (Nâng cấp toàn diện từ quy trình cũ 7 bước Giai đoạn 1 dựa trên dữ liệu phân tích 26 cuốn sách đã biên tập, 96.508+ dòng lỗi biên tập viên và 44 log sửa lỗi agent).
> **Nguyên tắc vận hành:** **Tự động hóa 100% (Zero Human-in-the-Loop)** — không yêu cầu người dùng hay biên tập viên can thiệp giữa chừng. Toàn bộ các điểm duyệt thủ công cũ được thay bằng **Kho Chân lý theo 6 Lĩnh vực (`standards/`)**, **Phân tầng Model AI (`Maker ≠ Checker`)**, và **Hệ thống Audit 6 Tầng trên dữ liệu live (`pipeline-v2/audit_book_v2.js`)**.
>
> **Agent Skill tương ứng (tự động kích hoạt khi mở repo):** [SKILL.md](../.agents/skills/openstax-translate-v2/SKILL.md)

---

## Tổng quan Kiến trúc 8 Bước Khép Kín

```mermaid
flowchart TD
    B0["Bước 0: Tự nạp Domain Truth Pack<br/>(init_book_v2.js -> book-style-sheet.json)"] --> B1["Bước 1: Cào từ 1 Link OpenStax, Làm sạch & Pre-flight<br/>(scrape_openstax_v2.js -> 01-raw / 02-clean / 04-prep)"]
    B1 --> B2["Bước 2: Chuẩn hóa Thuật ngữ 3 Tầng Tự động<br/>(glossary_v2.js: Hệ thống + Kho Lĩnh vực + Delta AI)"]
    B2 --> B3["Bước 3: Khóa Cấu trúc 3 Vùng (ToC) & Dry-run Tự kiểm"]
    B3 --> B4["Bước 4: Dịch Văn bản (api_translate_v2.js)<br/>+ Pass MathML & Chỉ số (localize_mathml_v2.js)"]
    B3 --> B5["Bước 5: Dịch Ảnh 13 Tiêu chí (image_pipeline_v2.js)<br/>(Inventory 100% + Seamless SVG + Vision Critic Auto-Retry)"]
    B4 --> B6["Bước 6: Build BỘT Clean JSON vào ../web-site/<br/>(pipeline-v2/build_bot_v2.js)"]
    B5 --> B6
    B6 --> B7["Bước 7: HỆ THỐNG AUDIT 6 TẦNG (Zero-Leak Hard Gate)<br/>(audit_book_v2.js + Independent LLM Semantic Critic)"]
    B7 -- "Còn lỗi (>0)" --> FIX["Vá Phẫu Thuật Tự động (KHÔNG replaceAll mù)"]
    FIX --> B7
    B7 -- "PASS 6/6 Tầng" --> B8["Bước 8: Push Liberian-Book/web-site & Deploy Pages<br/>+ Tự làm giàu Kho Lĩnh vực"]
```

---

## Chi tiết Từng Bước

### Bước 0: Tự động Sinh Hồ sơ Quy chuẩn Sách (`pipeline-v2/init_book_v2.js`)
- Đầu vào duy nhất: URL OpenStax, `slug`, `titleEn`, `titleVi`, và danh sách `fieldSlugs` thuộc **6 lĩnh vực chuẩn OpenStax** (`kinh-doanh`, `khoa-hoc-tu-nhien`, `khoa-hoc-xa-hoi`, `toan-hoc`, `khoa-hoc-may-tinh`, `nhan-van`).
- Tự động chuẩn hóa tên sách theo file `01` (Sentence case, viết hoa chữ đầu cụm tên ngành sau *Nhập môn* / *Nguyên lý*, định dạng `(Ấn bản N)` và `(Tập N)`).
- Nạp cứng toàn bộ quy chuẩn từ `standards/global-style-rules.json`:
  - Tiền tệ: **`số + USD`** (cấm `$` ở vế VI; chỉ giữ *"đô la"* khi gọi tên đồng tiền chung).
  - Số & đơn vị: thập phân `,`, hàng nghìn `.`, tọa độ thập phân `;`, `%` viết liền, đơn vị cách số 1 khoảng trắng, tên đơn vị viết thường theo NĐ 86/2012/NĐ-CP, giữ số hệ đo Anh.
  - Ngôn ngữ: **Cấm gạch ngang dài (`—`)**, chính tả `i/y` theo QĐ 1989/QĐ-BGDĐT, quy tắc `Mỹ` vs `Hoa Kỳ`, thế kỷ La Mã (`thế kỷ XVIII`), Vùng Cấm Dịch (tên công ty, `References`/`Endnotes`, code/Excel/R/Python, URL, danh pháp Latin).

### Bước 1: Thu thập từ 1 Link OpenStax, Làm sạch DOM/MathML & Pre-flight (`pipeline-v2/scrape_openstax_v2.js`)
- Chỉ cần truyền `--url https://openstax.org/books/<slug>/pages/preface` (hoặc `/details/books/<slug>`): tự tải cây `__PRELOADED_STATE__`, sinh `scrape-plan.json`, cào 100% trang (`01-raw/`).
- Tải 100% ảnh cục bộ (kể cả ảnh nội tuyến trong Callout, Bảng, Lời giải Ví dụ, Bài tập, Đáp án, Phụ lục — `0` link CDN ngoài).
- Gỡ bỏ `<mjx-container>` về `<math>` thuần và strip `<annotation-xml>` gây nhân đôi phương trình ngay từ `02-clean/`.
- Nhân đôi song ngữ `.eng.hidden` / `.vn.visible` vào `04-prep/` bằng bảng nhãn hệ thống động từ `standards/system-terms.json` cho 100% khối (bao gồm EOC, `div[data-type="equation"]`, `.os-solution-container`, bảng bài tập, đề bài & phương án trắc nghiệm).
- Tự chạy Pre-flight Parity Audit (`01-raw` ↔ `02-clean` ↔ `04-prep`) và xuất `preflight_audit_v2.json` (`0` thiếu khối/phương trình/bài tập, `0` CDN ngoài).

### Bước 2: Chuẩn hóa Thuật ngữ 3 Tầng Tự động (`pipeline-v2/glossary_v2.js`)
- **Tầng 1 — Hệ thống cứng:** Kế thừa `standards/system-terms.json` (174 nhãn global + 6 lĩnh vực) + tự quét mọi nhãn hộp `.os-title-label` mới trong `02-clean/` và khóa dịch 100%.
- **Tầng 2 — Kế thừa cứng Kho Lĩnh vực:** Tự động kế thừa **100%** thuật ngữ đã có trong `standards/domain-glossaries/<fieldSlug>.json` (biên dịch từ 26 cuốn đã biên tập ở Giai đoạn 1).
- **Tầng 3 — Thẩm định Delta (AI Maker → AI Critic):** Chỉ gọi AI suy luận cao (`glossary_maker` → `glossary_critic` trong `standards/model-routing.json`) cho phần thuật ngữ mới phát sinh (đủ 7 cột, có cờ `polysemy` và `notes` chống rò rỉ đa nghĩa).
- Chạy `glossary_v2.js --merge` (bắt buộc `0` lỗi: viết thường chữ đầu, không trùng dòng, không dấu `/`, không phiên âm cũ bị cấm, không 2 khái niệm trùng nghĩa VI) → xuất đồng bộ `glossary.csv`, `glossary-v2.json` và tệp tải `v4.xlsx/.csv`.

### Bước 3: Khóa Cấu trúc 3 Vùng (ToC) & Dry-run Tự kiểm
- Áp chuẩn file `03`: Đầu sách (*Lời nói đầu*, câu chào ghép tên chuẩn, đoạn *Về OpenStax* đóng băng), Chương (*Giới thiệu*, *Đề cương chương*, câu dẫn *Đến cuối phần này, bạn sẽ có thể:*, tiêu đề Sentence Case), Cuối sách (*Phụ lục X: Tên*, *Đáp án → Chương N*, *Tài liệu tham khảo*).
- Chạy thử trọn vòng (Bước 4A → 4B → 6 → 7 Tầng 1–4) trên `preface.html` + 1 mục phức tạp nhất, tự kiểm về `0` lỗi trước khi mở dịch song song toàn cuốn.

### Bước 4: Dịch Văn bản Song ngữ & Pass Chuyên biệt MathML
- **4A (`pipeline-v2/api_translate_v2.js`):** Không còn prompt hardcoded cũ; nạp động `book-style-sheet.json` + **100% thuật ngữ khớp trong chunk (bỏ trần 35 từ)** kèm `descVi` + `notes` đa nghĩa; chạy `reasoning_effort: low` (`medium` cho Nhân văn/KHXH); hậu kiểm ngay từng chunk (`0` mất `___MATH_PLACEHOLDER___`, `0` mất thẻ/ID, `0` gạch ngang dài, `0` `U+FFFD`/CJK/Cyrillic).
- **4B (`pipeline-v2/localize_mathml_v2.js`):** Lập bảng `formula_subscripts.json` (AI suy luận `high`, dùng chung cho Bước 5), chạy chuẩn hóa deterministic **chỉ trên vế VI** (`0` byte chạm cột EN): đổi số thập phân (gồm số tách nút `<mn>46</mn><mo>.</mo><mn>75</mn>`), hàng nghìn `.`, tọa độ `;`, `$` → `USD`, dịch `<mtext>`/`<mi>`, xóa dấu câu lặp sau `</math>`.

### Bước 5: Quy trình Dịch Hình ảnh 13 Tiêu chí (`pipeline-v2/image_pipeline_v2.js`)
1. **Kiểm kê 100% ảnh (`--inventory`)**: cả ảnh đánh số, ảnh không đánh số, ảnh công thức/bảng nội tuyến, ảnh Callout/Lời giải/Phụ lục.
2. **Phân loại 3 Đường (Triage):** Track A (giữ gốc ảnh chụp/màn hình phần mềm/code/đồ thị thuần ký hiệu), Track B (Hybrid Seamless Inpaint + Vector SVG), Track C (Full Vector SVG/HTML Rebuild).
3. **Khóa Nhãn Hình:** Đồng bộ 1–1 với `glossary-v2.json` + `formula_subscripts.json` + quy ước số/USD/đơn vị/Sentence Case.
4. **Kết xuất Không Vết Vá:** Dựng từ ảnh gốc EN (`sharp.cache(false)`), khóa đúng `W×H`, dùng **Multi-mode Seamless Inpainting** (`horizontal`/`vertical`/`bilinear`/`median`/`harmonic`) + Puppeteer Vector SVG (**cấm hộp trắng `#ffffff`**, **cấm OCR fallback**).
5. **Vision Critic Auto-Retry:** Xuất Contact Sheets cặp `EN | VI` 100% (`--contact-sheets`) → Vision Critic chấm 13 tiêu chí → tự sửa & render lại các hình `FAIL` (tối đa 2 vòng) → `--verify` đạt `0` lỗi.

### Bước 6: Đóng gói BỘT Clean JSON & Chuẩn hóa 100% Liên kết (`pipeline-v2/build_bot_v2.js`)
- Chạy `node pipeline-v2/build_bot_v2.js --book <slug>`: biên dịch trực tiếp từ `books/<slug>/chapter-*/05-translated/*.html` (hoặc `.html/` cũ) sang repo website đi kèm `../web-site/` (`Liberian-Book/web-site`).
- Tự đọc `book-style-sheet.json` để chèn/cập nhật thẻ sách vào `../web-site/data/books/books.json` (bảo toàn 100% các sách hiện có), không xuất `comments.json`.
- Tự động unwrap `<mjx-container>`, strip `<annotation-xml>`, viết lại 100% đường dẫn ảnh nội tuyến trong bảng/callout/danh sách (bảo toàn ảnh EN trong vế `.eng` ở chế độ Song ngữ) **trước khi** dọn ảnh thừa.

### Bước 7: Hệ thống Audit 6 Tầng Toàn diện (`pipeline-v2/audit_book_v2.js`)
Chạy trực tiếp trên dữ liệu BỘT JSON + kho ảnh live + Chrome thật (`--chrome --strict`), quét **100% trường hiển thị** (gồm cả `callout`, `list`, `table.headers`, `aria-label`/`alt` và vế VI trong `*Bilingual`):
- **Tầng 1:** Toàn vẹn cấu trúc vs `01-raw`, `0` tiếng Việt lọt cột EN, `0` dính liền EN+VI.
- **Tầng 2:** Chuẩn file `01`/`03`, `0` phiên âm cũ bị cấm, `0` nhãn hệ thống chưa dịch, tuân thủ Glossary & chống rò rỉ đa nghĩa.
- **Tầng 3:** `0` lỗi số thập phân/hàng nghìn/USD/đơn vị/thế kỷ, `0` `<mjx-container>`/`<annotation-xml>`/placeholder/`<mfrac>` vỡ/EN trong `<math>`, `0` `U+FFFD`/CJK/lặp từ.
- **Tầng 4:** `0` gạch ngang dài `—`, `0` Title Case, **không giới hạn 15 ký tự** (`0` nhãn ngắn EN sót), `0` dịch nhầm tên công ty & References + **Pass Phản biện Ngữ nghĩa LLM Độc lập (`semantic_critic`, Maker ≠ Checker)**.
- **Tầng 5:** `0` ảnh thiếu/vỡ/CDN/`../assets`/lệch `W×H`, `0` liên kết hỏng.
- **Tầng 6:** Headless Chrome E2E (`0` JS error, `0` 404, `0` ảnh vỡ, `0` lỗi DOM) + Live SHA-256.

### Bước 8: Deploy Live, Cập nhật Kho Tri thức & Giao thức Vá 4 Đợt
- Chạy thử cục bộ (`npm run dev:bot`), push `../web-site/` lên `Liberian-Book/web-site` và/hoặc deploy lên Cloudflare Pages (`npm run deploy:bot`) → xác minh HTTP 200 & Chrome trực tiếp trên production.
- Chạy lại `npm run truth-packs` sau khi hoàn tất sách mới để cập nhật tri thức vào 6 Kho Lĩnh vực.
- Nếu biên tập viên có phản hồi hậu kiểm sau xuất bản: áp dụng **Giao thức Vá Phẫu Thuật 4 Đợt** (Snapshot bất biến → Dry-run khớp duy nhất 1 lần → Đợt 1 Câu chữ → Đợt 2 Hiển thị/Link/MathML/Số → Đợt 3 Dịch bổ sung chèn từ cuối lên đầu → Đợt 4 Ảnh → Kiểm toán `0` câu thay lan, `0` byte lệch EN). Chi tiết tại [audit-6-layers.md](../.agents/skills/openstax-translate-v2/references/audit-6-layers.md).
