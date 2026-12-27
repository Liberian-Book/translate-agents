# AGENTS.md — Dự án Dịch sách OpenStax BỘT (Workflow v2.1)

- Luôn gọi tôi là bro.

## Quy trình Chính thức (ĐỌC ĐẦU TIÊN)

Dự án đã nâng cấp lên **Workflow v2.1 — Tự động hóa 100% (Zero Human-in-the-Loop)**. Mọi AI agent (Antigravity, Codex, Claude Code, OpenCode, Cursor) khi dịch sách mới hoặc sửa lỗi **BẮT BUỘC** đọc và tuân thủ:

1. **Agent Skill chính thức:** [`.agents/skills/openstax-translate-v2/SKILL.md`](.agents/skills/openstax-translate-v2/SKILL.md)
   - Quy chuẩn biên tập cứng: [`.agents/skills/openstax-translate-v2/references/editorial-standards.md`](.agents/skills/openstax-translate-v2/references/editorial-standards.md)
   - Quy trình dịch ảnh 13 tiêu chí: [`.agents/skills/openstax-translate-v2/references/image-localization.md`](.agents/skills/openstax-translate-v2/references/image-localization.md)
   - Audit 6 Tầng & Vá Phẫu thuật 4 Đợt: [`.agents/skills/openstax-translate-v2/references/audit-6-layers.md`](.agents/skills/openstax-translate-v2/references/audit-6-layers.md)
   - Bộ Prompt chuẩn (Maker ≠ Checker): [`.agents/skills/openstax-translate-v2/references/prompts-kit.md`](.agents/skills/openstax-translate-v2/references/prompts-kit.md)
2. **Master Workflow v2.1:** [`workflow/master-workflow.md`](workflow/master-workflow.md)
3. **Kho Chân lý Máy đọc được (`standards/`):**
   - [`standards/global-style-rules.json`](standards/global-style-rules.json) — Quy chuẩn `01`/`02`/`03`, `số + USD`, số/đơn vị, `i/y` (QĐ 1989), `Mỹ/Hoa Kỳ`, cấm `—`, mẫu Lời nói đầu đóng băng, Vùng Cấm Dịch.
   - [`standards/system-terms.json`](standards/system-terms.json) & [`standards/system-terms.csv`](standards/system-terms.csv) — 174 thuật ngữ hệ thống OpenStax (global + 6 lĩnh vực).
   - [`standards/domain-glossaries/`](standards/domain-glossaries/) — 6 Kho Glossary chuẩn biên dịch từ 26 cuốn đã biên tập (`kinh-doanh`, `khoa-hoc-tu-nhien`, `khoa-hoc-xa-hoi`, `toan-hoc`, `khoa-hoc-may-tinh`, `nhan-van`).
   - [`standards/model-routing.json`](standards/model-routing.json) — Cấu hình phân tầng model & `reasoning_effort` (CẤM chạy `reasoning_effort: "none"`).

---

## Luật Cứng Không Được Vi Phạm

1. **Zero-HITL nhưng Zero-Shortcut:** Không dừng hỏi con người giữa chừng, nhưng **TUYỆT ĐỐI KHÔNG** bỏ qua bước Kế thừa Kho Lĩnh vực, Pass MathML, Vision Critic Contact Sheet 100%, hay bất kỳ tầng nào trong **Audit 6 Tầng**.
2. **Phân tầng Model (`Maker ≠ Checker`):** Bật `reasoning_effort: "high"` (hoặc model suy luận/ngôn ngữ mạnh hơn) cho Delta Glossary, Formula Subscripts, Vision Critic và Semantic Critic; bật tối thiểu `low`/`medium` cho dịch hàng loạt.
3. **Nạp 100% thuật ngữ khớp trong chunk:** Dùng `pipeline-v2/api_translate_v2.js` (đã gỡ bỏ prompt hardcoded cũ và trần 35 thuật ngữ/chunk của `api_translate.js` cũ).
4. **Cột tiếng Anh (`en`, `.eng.hidden`, nút EN trong `*Bilingual`) bất khả xâm phạm:** `0` byte thay đổi trên cột EN ở mọi bước dịch, chuẩn hóa MathML, hay sửa lỗi.
5. **Cấm `replaceAll` mù theo từ khóa:** Mọi lần vá lỗi phải định vị chính xác `(Trang, Mã khối, Câu khớp duy nhất 1 lần)` trên bản chụp snapshot bất biến.
6. **Cấm hộp trắng `#ffffff` & OCR fallback khi dịch ảnh:** Luôn dựng lại trực tiếp từ ảnh gốc EN bằng Seamless Inpainting + Vector SVG (`pipeline-v2/image_pipeline_v2.js`), khớp 100% `W×H` gốc.
7. **Single Source of Truth xuất bản (Kiến trúc 2 Repo):** Toàn bộ mã nguồn Web BỘT và dữ liệu 26 sách nằm tại repo đi kèm [`Liberian-Book/web-site`](https://github.com/Liberian-Book/web-site) (đặt cạnh `translate-agents/` tại `../web-site/`). Mọi script `pipeline-v2` tự nhận diện `../web-site/` (không xuất dữ liệu phản biện `comments.json`).

---

## Lệnh Chuẩn Pipeline v2.1 (Chạy từ thư mục `translate-agents/`)

```bash
# 0. Clone 2 repo đặt cạnh nhau & cài phụ thuộc (lần đầu)
git clone https://github.com/Liberian-Book/translate-agents.git
git clone https://github.com/Liberian-Book/web-site.git
cd translate-agents && npm install
cp .env.example .env   # điền OPENAI_API_KEY và OPENAI_BASE_URL

# Bước 0: Khởi tạo Hồ sơ Quy chuẩn sách mới từ URL OpenStax
node pipeline-v2/init_book_v2.js --url https://openstax.org/books/<slug>/pages/preface --title-en "<EN>" --title-vi "<VI>" --domains <fieldSlug>

# Bước 1: Cào 100% trang & ảnh từ URL OpenStax duy nhất -> 01-raw / 02-clean / 04-prep + Pre-flight Audit
node pipeline-v2/scrape_openstax_v2.js --url https://openstax.org/books/<slug>/pages/preface --concurrency 12

# Bước 2: Kế thừa cứng Kho Lĩnh vực + tách riêng Delta mới & Audit/Merge Glossary
node pipeline-v2/glossary_v2.js --extract --book <slug>
node pipeline-v2/glossary_v2.js --merge   --book <slug>
node pipeline-v2/glossary_v2.js --audit   --book <slug>

# Bước 4A: Dịch toàn bộ văn bản song ngữ v2 (100% Glossary khớp + Ghi chú đa nghĩa + tự nối tiếp resume)
node pipeline-v2/api_translate_v2.js --book <slug> --all --concurrency 3

# Bước 5: Kiểm kê 100% ảnh, xuất Contact Sheets EN|VI & kiểm định W×H
node pipeline-v2/image_pipeline_v2.js --inventory      --book <slug>
node pipeline-v2/image_pipeline_v2.js --contact-sheets --book <slug>
node pipeline-v2/image_pipeline_v2.js --verify         --book <slug>

# Bước 6: Build BỘT Clean JSON thẳng vào ../web-site/ (tự cập nhật books.json, bảo toàn 26 sách cũ, không xuất comments)
node pipeline-v2/build_bot_v2.js --book <slug>

# Bước 4B: Việt hóa Công thức MathML & định dạng số/USD trên BỘT JSON (chỉ vế VI, 0 byte chạm EN)
node pipeline-v2/localize_mathml_v2.js --book <slug> --apply

# Bước 7: Chạy Hệ thống Audit 6 Tầng Toàn diện trên ../web-site/ + Chrome thật (bắt buộc PASS)
node pipeline-v2/audit_book_v2.js --book <slug> --chrome --strict

# Bước 8: Chạy thử cục bộ hoặc Deploy / Push ../web-site/ lên Liberian-Book/web-site
npm run dev:bot
npm run deploy:bot
```
