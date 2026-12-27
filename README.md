# Dự Án BỘT — Hệ thống Dịch Giáo trình OpenStax Tự động (v2.1)

Hệ thống mã nguồn mở đóng gói trọn bộ **tri thức biên tập, kho thuật ngữ chuẩn hóa theo 6 lĩnh vực, quy trình dịch văn bản – MathML – hình ảnh và bộ kiểm toán 6 tầng** để chuyển ngữ giáo trình đại học [OpenStax](https://openstax.org) sang tiếng Việt với chất lượng học thuật đồng đều, **không cần con người can thiệp giữa chừng (Zero-HITL)**.

> **Kiến trúc 2 Repo gọn nhẹ của tổ chức `Liberian-Book`:**
> 1. **`Liberian-Book/translate-agents`** (repo này — nhẹ gọn): Chứa trọn bộ **Quy trình, Agent Skill, 6 Kho Glossary chuẩn hóa (18.519 thuật ngữ), và Pipeline v2.1 Zero-HITL** — chỉ cần **1 đường link sách OpenStax duy nhất** để dịch sách mới Đợt 2 với chất lượng tương đương 26 cuốn đã hiệu đính.
> 2. **[`Liberian-Book/web-site`](https://github.com/Liberian-Book/web-site)** (repo website): Chứa **100% mã nguồn Web BỘT + dữ liệu Clean JSON & kho ảnh WebP Việt hóa của 26 đầu sách** (không chứa dữ liệu phản biện), sẵn sàng nối trực tiếp Cloudflare Pages Auto-Deploy.

---

## 1. Cấu trúc Kho Tri thức & Công cụ (`translate-agents/`)

```text
workspace/
├── web-site/                               # 🌐 Repo Liberian-Book/web-site (Web BỘT + 26 sách Clean JSON + ảnh WebP)
└── translate-agents/                       # 🤖 Repo này (Quy trình v2.1 + Kho Chân lý + Pipeline)
    ├── .agents/skills/openstax-translate-v2/   # Agent Skill tự kích hoạt (Antigravity / Codex / Claude / Cursor)
    │   ├── SKILL.md                            # Runbook 8 bước Zero-HITL
    │   └── references/                         # Quy chuẩn biên tập, dịch ảnh 13 tiêu chí, Audit 6 tầng & Prompt Kit
    ├── standards/                              # Kho Chân lý Máy đọc được (Machine-Readable Truth Packs)
    │   ├── global-style-rules.json             # Quy chuẩn 01/02/03, số + USD, i/y (QĐ 1989), Mỹ/Hoa Kỳ, cấm "—"
    │   ├── system-terms.json & .csv            # 174 thuật ngữ hệ thống OpenStax (global + 6 lĩnh vực)
    │   ├── model-routing.json                  # Cấu hình phân tầng AI (Maker ≠ Checker)
    │   └── domain-glossaries/                  # 6 Kho Glossary chuẩn biên dịch từ 26 cuốn đã biên tập (18.519 mục)
    │       ├── kinh-doanh.json                 # (5.249 thuật ngữ)
    │       ├── khoa-hoc-tu-nhien.json          # (4.932 thuật ngữ — chuẩn IUPAC CT GDPT 2018 + NĐ 86/2012)
    │       ├── khoa-hoc-xa-hoi.json            # (4.970 thuật ngữ)
    │       ├── khoa-hoc-may-tinh.json          # (1.495 thuật ngữ)
    │       ├── nhan-van.json                   # (1.101 thuật ngữ)
    │       ├── toan-hoc.json                   # (772 thuật ngữ)
    │       └── build-report.json               # Báo cáo nguồn ưu tiên & xung đột đã giải quyết
    ├── pipeline-v2/                            # Bộ công cụ thực thi v2.1 độc lập 100%
    │   ├── paths_v2.js                         # Tự nhận diện ../web-site/ và books/<slug>/
    │   ├── init_book_v2.js                     # Bước 0: Sinh book-style-sheet.json chuẩn 01/02/03 từ URL OpenStax
    │   ├── scrape_openstax_v2.js               # Bước 1: Cào toàn bộ sách & ảnh từ 1 URL OpenStax duy nhất + Pre-flight
    │   ├── glossary_v2.js                      # Bước 2: Kế thừa cứng Kho Lĩnh vực + tách Delta + Audit Glossary
    │   ├── api_translate_v2.js                 # Bước 4A: Dịch văn bản nạp 100% Glossary khớp + Ghi chú đa nghĩa
    │   ├── localize_mathml_v2.js               # Bước 4B: Chuẩn hóa MathML/số/USD/chỉ số (0 byte chạm cột EN)
    │   ├── image_pipeline_v2.js                # Bước 5: Kiểm kê 100% ảnh, Seamless Inpaint + Vector SVG + Contact Sheets
    │   ├── build_bot_v2.js & master_chapter_titles.json  # Bước 6: Biên dịch thẳng vào ../web-site/ & cập nhật books.json
    │   ├── audit_book_v2.js                    # Bước 7: Hệ thống Audit 6 Tầng (../web-site JSON + Ảnh + Link + Chrome E2E)
    │   └── build_domain_truth_packs.js         # Bước 8: Làm mới 6 Kho Chân lý sau khi hoàn thiện sách mới
    ├── workflow/master-workflow.md             # Tài liệu Quy trình v2.1 chính thức
    ├── .env.example                            # Mẫu biến môi trường API (không chứa khóa bí mật)
    └── AGENTS.md                               # Điểm vào tự động cho các AI Coding Agent
```

---

## 2. Kiến trúc Quy trình 8 Bước Tự động (Nâng cấp từ Quy trình 7 Bước cũ)

| Bước | Giai đoạn | Thư mục / Đầu ra | Cải tiến cốt lõi ở v2.1 |
| :---: | :--- | :--- | :--- |
| **0** | **Khởi tạo Hồ sơ Sách** | `<book>/book-style-sheet.json` | Tự áp quy chuẩn tên sách (`01`), 6 lĩnh vực (`02`), cấu trúc 3 vùng (`03`), tiền tệ `số + USD`, `i/y`, `Mỹ/Hoa Kỳ`, cấm `—`. |
| **1** | **Scrape, Clean & Prep** | `01-raw/`, `02-clean/`, `04-prep/` | Tải 100% ảnh nội tuyến/callout/lời giải; gỡ `<mjx-container>` & `<annotation-xml>` ngay từ nguồn; kiểm Pre-flight Parity. |
| **2** | **Thuật ngữ 3 Tầng** | `03-glossary-v2/`, `glossary.csv`, `v4.xlsx` | **Kế thừa cứng 100%** từ Kho Lĩnh vực + Kho Hệ thống; chỉ dùng AI suy luận cao (Maker → Critic) cho phần Delta mới; tự Audit về `0` lỗi. |
| **3** | **Khóa ToC & Dry-run** | `toc.json`, chương mẫu | Khóa 3 vùng Đầu sách – Chương – Cuối sách (gồm đoạn *Về OpenStax* đóng băng); tự chạy thử & kiểm định 1 chương mẫu trước khi chạy toàn cuốn. |
| **4** | **Dịch Văn bản + MathML** | `05-translated/` | Bỏ trần 35 từ/chunk, xóa prompt lạc hậu, nạp 100% thuật ngữ khớp kèm `Ghi chú` đa nghĩa; chạy pass chuyên biệt Việt hóa `<math>` (chỉ vế VI). |
| **5** | **Dịch Ảnh 13 Tiêu chí** | `assets/*.vi.webp`, `qa_contact_sheets_v2/` | Kiểm kê 100% ảnh; phân loại 3 Track; tẩy chữ bằng Seamless Inpainting + vẽ chữ Vector SVG (**cấm hộp trắng & OCR fallback**); Vision Critic tự soi 100% Contact Sheets & sửa lặp. |
| **6** | **Build BỘT Clean JSON** | `../web-site/data/books/<slug>/` | Chạy `pipeline-v2/build_bot_v2.js`: đọc thẳng `05-translated/` + `book-style-sheet.json`, tự cập nhật `books.json`, rewrite 100% ảnh nội tuyến trước khi prune, không xuất `comments.json`. |
| **7** | **Audit 6 Tầng (Hard Gate)** | `audit_6_layers_report.json` | Kiểm trực tiếp trên `../web-site/` JSON, kho ảnh & **Chrome thật** trên 100% trường (gồm `*Bilingual` và nhãn ngắn `<15` ký tự) + **LLM Semantic Critic độc lập**. |
| **8** | **Deploy & Knowledge Loop** | `Liberian-Book/web-site` → Cloudflare Pages | Push `../web-site/` lên GitHub (Auto-Deploy) hoặc `npm run deploy:bot`; cập nhật ngược thuật ngữ mới vào 6 Kho Lĩnh vực. |

---

## 3. Hướng dẫn Dựng lại Web BỘT & Dịch Tiếp Đợt 2 (Quickstart)

1. **Clone 2 repo đặt cạnh nhau & cài đặt phụ thuộc:**
   ```bash
   git clone https://github.com/Liberian-Book/translate-agents.git
   git clone https://github.com/Liberian-Book/web-site.git
   cd translate-agents
   npm install
   cp .env.example .env   # Điền OPENAI_API_KEY và OPENAI_BASE_URL
   ```
2. **Dựng lại 100% Web BỘT đang chạy (26 đầu sách):**
   ```bash
   # Xem thử cục bộ ngay lập tức
   npm run dev:bot
   # Hoặc deploy trực tiếp Cloudflare Pages (hay nối Git Auto-Deploy vào repo Liberian-Book/web-site)
   npx wrangler pages deploy ../web-site --project-name <ten-du-an-cua-ban>
   ```
3. **Bắt đầu dịch cuốn sách Đợt 2 từ 1 link OpenStax duy nhất với AI Agent (Antigravity / Claude Code / Codex / Cursor):**
   Mở repo và nhắn:
   > *"Kích hoạt skill `openstax-translate-v2`, dịch trọn gói cuốn `<URL OpenStax>` theo quy trình v2.1 Zero-HITL, cập nhật vào `../web-site/` và đạt 0 lỗi trên Audit 6 Tầng."*
4. **Hoặc chạy trực tiếp bằng CLI:** Xem đầy đủ bộ lệnh từ Bước 0 → Bước 8 tại [`AGENTS.md`](AGENTS.md) và [`workflow/master-workflow.md`](workflow/master-workflow.md).

---
*Dự án BỘT — Vì một nền giáo dục đại học mở, chuẩn mực và công bằng.*
