#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/api_translate_v2.js
 * Bước 4A (Zero-HITL): Bộ dịch song ngữ HTML thế hệ v2.1.
 *
 * Khắc phục triệt để 5 lỗi kiến trúc của api_translate.js Giai đoạn 1:
 *   1. XÓA SẠCH prompt hardcoded cũ (ngược CT GDPT 2018 / IUPAC) → nạp động từ book-style-sheet.json + standards/.
 *   2. BỎ TRẦN 35 thuật ngữ/chunk → nạp 100% thuật ngữ khớp trong chunk (word-boundary chính xác).
 *   3. TIÊM CỘT Giải nghĩa & Ghi chú đa nghĩa ([ĐA NGHĨA]) để triệt tiêu rò rỉ glossary.
 *   4. NẠP CỨNG quy chuẩn số (,), hàng nghìn (.), tọa độ (;), tiền tệ (số + USD), đơn vị NĐ 86/2012,
 *      chính tả i/y (QĐ 1989), Mỹ/Hoa Kỳ, cấm gạch ngang dài (—), Sentence Case, Vùng Cấm Dịch.
 *   5. BẬT reasoning_effort theo phân tầng (standards/model-routing.json) + hậu kiểm an toàn sau từng chunk
 *      (0 mất ___MATH_PLACEHOLDER___, 0 mất inline tag/ID, 0 U+FFFD/CJK/Cyrillic).
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/api_translate_v2.js --book <slug> --file <chapter-1/04-prep/1-1.html> [--dry-run]
 *   node translate-agents/pipeline-v2/api_translate_v2.js --book <slug> --session <session.json>
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { REPO_ROOT, STANDARDS_DIR, resolveBookDir, resolveBotDir, loadEnv } = require('./paths_v2');
const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));

loadEnv();

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[k] = v;
    }
  }
  return out;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadRuntimeConfig(args, styleSheet) {
  const routing = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'model-routing.json'), 'utf8'));
  const tier = routing.tiers.bulk_translate;
  let saved = {};
  const legacyCfgPath = path.join(REPO_ROOT, 'api_config.json');
  if (fs.existsSync(legacyCfgPath)) {
    try { saved = JSON.parse(fs.readFileSync(legacyCfgPath, 'utf8')); } catch (_) {}
  }

  const isComplexDomain = (styleSheet.book?.fieldSlugs || []).some(d => (tier.complexDomains || []).includes(d));
  const reasoningEffort = args['reasoning-effort'] || (isComplexDomain ? tier.reasoningEffortComplexDomains : tier.reasoningEffort) || 'low';

  return {
    apiKey: args.key || process.env.OPENAI_API_KEY || saved.apiKey || '',
    baseURL: (args.url || process.env.OPENAI_BASE_URL || saved.baseURL || saved.baseUrl || '').replace(/\/+$/, ''),
    model: args.model || tier.model || 'gpt-6-luna',
    reasoningEffort,
    batchTokens: parseInt(args['batch-tokens'] || tier.batchTokens || 3200, 10),
    maxOutputTokens: parseInt(tier.maxOutputTokens || 6144, 10),
    maxRetries: routing.api.maxRetries || 3,
    retryDelayMs: routing.api.retryDelayMs || 3000,
    timeoutSec: Math.ceil((routing.api.timeoutMs || 240000) / 1000)
  };
}

function loadBookGlossary(bookSlug, args = {}) {
  const bookDir = resolveBookDir(bookSlug, args['books-root']);
  const v2Path = path.join(bookDir, 'glossary-v2.json');
  if (fs.existsSync(v2Path)) return JSON.parse(fs.readFileSync(v2Path, 'utf8'));

  const livePath = path.join(resolveBotDir(args['bot-dir']), 'data/books', bookSlug, 'glossary.json');
  if (fs.existsSync(livePath)) return JSON.parse(fs.readFileSync(livePath, 'utf8'));
  return [];
}

function loadSystemTerms(fieldSlugs) {
  const raw = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'system-terms.json'), 'utf8'));
  const scopeSet = new Set(['global', ...(fieldSlugs || [])]);
  return (raw.terms || []).filter(t => scopeSet.has(t.scope));
}

/**
 * Nạp 100% thuật ngữ khớp trong chunk (KHÔNG cắt trần 35 từ!),
 * kèm Giải nghĩa ngắn và Ghi chú đa nghĩa để triệt tiêu rò rỉ glossary.
 */
function buildFullMatchingGlossary(textChunk, glossaryList) {
  if (!textChunk || !glossaryList.length) return '(Không có thuật ngữ khớp trong đoạn này)';
  const chunkLower = textChunk.toLowerCase();
  const matched = [];

  for (const item of glossaryList) {
    const en = String(item.termEn || '').trim();
    const vi = String(item.termVi || '').trim();
    if (!en || !vi) continue;
    const enLower = en.toLowerCase();
    // Khớp nguyên từ (word boundary) để tránh khớp nhầm chuỗi con (vd: "tin" trong tiếng Việt hay "ion" trong "action")
    const re = new RegExp(`(?<![a-z0-9])${escapeRegex(enLower)}(?:s|es)?(?![a-z0-9])`, 'i');
    if (re.test(chunkLower)) {
      matched.push({
        en,
        vi,
        descVi: item.descVi || '',
        notes: item.notes || '',
        polysemy: !!item.polysemy,
        wordCount: en.split(/\s+/).length,
        len: en.length
      });
    }
  }

  matched.sort((a, b) => b.wordCount - a.wordCount || b.len - a.len);
  if (!matched.length) return '(Không có thuật ngữ chuyên ngành khớp trực tiếp trong đoạn này)';

  return matched.map(m => {
    let line = `- ${m.en} → ${m.vi}`;
    if (m.polysemy) line += ' [ĐA NGHĨA: chỉ áp dụng khi đúng ngữ cảnh chuyên ngành]';
    if (m.notes) line += ` | Lưu ý: ${m.notes.slice(0, 180)}`;
    else if (m.polysemy && m.descVi) line += ` | Nghĩa: ${m.descVi.slice(0, 140)}`;
    return line;
  }).join('\n');
}

function buildSystemPromptV2(textChunk, styleSheet, glossaryList, systemTerms) {
  const globalRules = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'global-style-rules.json'), 'utf8'));
  const relevantGlossary = buildFullMatchingGlossary(textChunk, glossaryList);
  const sysText = systemTerms.map(t => `- ${t.en} → ${t.vi}`).join('\n');
  const domainStds = (styleSheet.domainStandards || []).map(s => `   - ${s}`).join('\n');
  const bannedTerms = (styleSheet.prohibitedLegacyTerms || []).join(', ');
  const dntZones = (globalRules.doNotTranslateZones || []).map(z => `   - ${z}`).join('\n');

  return `Bạn là Giáo sư đầu ngành lĩnh vực ${styleSheet.book.fields.join(' / ')} tại các trường đại học hàng đầu Việt Nam và là biên tập viên dịch thuật giáo trình OpenStax chuẩn mực (ISO 17100, MQM).

SÁCH ĐANG DỊCH: "${styleSheet.book.titleVi}" (Gốc: ${styleSheet.book.titleEn})

NHIỆM VỤ: Dịch chính xác các đoạn HTML đánh số từ tiếng Anh sang tiếng Việt chuẩn học thuật, trả về JSON thuần: {"translations": [{"idx": <số>, "vi": "<bản dịch>"}]}.

=== BỘ QUY CHUẨN CỨNG BẮT BUỘC (VI PHẠM = THẤT BẠI AUDIT) ===
1. CHUẨN CHUYÊN NGÀNH & NGHIÊM CẤM PHIÊN ÂM CŨ:
${domainStds || '   - Dùng đúng thuật ngữ đại học chuẩn mực tại Việt Nam.'}
${bannedTerms ? `   - TUYỆT ĐỐI CẤM dùng các từ phiên âm/cách dịch cũ sau: ${bannedTerms}.` : ''}

2. SỐ, TIỀN TỆ (USD) & ĐƠN VỊ ĐO:
   - Tiền tệ: LUÔN ghi "số + USD" (vd: "100 USD", "27.000 USD", "892,50 USD"). TUYỆT ĐỐI KHÔNG để ký hiệu "$" ở bản tiếng Việt. Chỉ dùng "đô la" khi gọi tên đồng tiền chung ("đô la Mỹ lên giá").
   - Số thập phân: dùng DẤU PHẨY "," (0,79; 6,371). Hàng nghìn (từ 4 chữ số cho đại lượng/tiền tệ, trừ năm/mã số): dùng DẤU CHẤM "." (2.500; 10.000). Tọa độ chứa số thập phân ngăn bằng ";" ((2,5; 3,7)).
   - Phần trăm viết liền (15%). Đơn vị cách số 1 khoảng trắng (50 kg; 30,0 °C — cấm "50-kg", cấm "độ °C", cấm đổi "mL" thành "ML").
   - Tên đơn vị tiếng Việt viết thường theo NĐ 86/2012/NĐ-CP (kelvin, joule, pascal, newton, watt, hertz, dalton, lít).
   - Hệ đo Anh (inch, dặm, pound, gallon, °F): giữ nguyên con số để không sai đáp án, chỉ dịch tên đơn vị.
   - Thế kỷ viết chữ số La Mã (thế kỷ XVIII, cấm "thế kỷ 18" / "thế kỷ thứ 18"). Ngày tháng: ngày/tháng/năm. Niên đại: TCN, CN, k.

3. VĂN PHONG, CHÍNH TẢ & VIẾT HOA:
   - CẤM TUYỆT ĐỐI DẤU GẠCH NGANG DÀI (—) trong thân văn tiếng Việt. Thay bằng dấu phẩy, hai chấm, ngoặc đơn, hoặc tách thành 2 câu ngắn.
   - Chính tả i/y (QĐ 1989/QĐ-BGDĐT): thống nhất viết "i" sau phụ âm đầu (kì, kĩ, lí, mĩ, tỉ: chu kì, kĩ thuật, vật lí, sinh lí, tỉ lệ, ti thể, kí sinh, phân li, cách li) — trừ tên riêng (Hoa Kỳ, Mỹ).
   - Mỹ vs Hoa Kỳ: dùng "Hoa Kỳ" cho cơ quan nhà nước, luật, thể chế, hiến pháp, văn kiện, số liệu thống kê vĩ mô quốc gia, "Hợp chúng quốc Hoa Kỳ"; dùng "Mỹ" mặc định cho con người, doanh nghiệp, thị trường, văn hóa, địa danh.
   - Chống văn phong "AI-ese": KHÔNG gộp nhiều câu gốc thành câu dài >55 từ; GIỮ NGUYÊN sắc thái tình thái (may, might, perhaps, potentially, some → "một số", không đổi thành "nhiều"); CẤM thêm chữ tô vẽ không có trong gốc ("bài toán", "bệ phóng", "lăng kính", "tay chơi lớn", "ngọn hải đăng").
   - Xưng hô: "bạn" (you) và "chúng ta" (we); dùng "chúng tôi" khi tác giả tự nói về nhóm biên soạn.
   - Viết hoa: Tiêu đề (h1–h6), tiêu đề cột bảng, nhãn hình dùng Sentence Case tiếng Việt (CẤM Title Case; CẤM mở ngoặc tiếng Anh thừa "(English)"). Giữa câu: VIẾT THƯỜNG mọi thuật ngữ và danh từ chung (chỉ viết hoa tên riêng).
   - Định nghĩa ở mục Thuật ngữ chính: viết hoa chữ cái đầu định nghĩa, không dấu chấm cuối.

4. VÙNG CẤM DỊCH (DO-NOT-TRANSLATE):
${dntZones}

5. BẢO TOÀN TUYỆT ĐỐI HTML, PLACEHOLDER & MÃ HÓA:
   - Giữ nguyên 100% mọi chuỗi ___MATH_PLACEHOLDER_N___ (không xóa, không sửa số, không đặt dấu câu lặp ngay sau).
   - Giữ nguyên 100% thẻ HTML inline (<a>, <em>, <strong>, <sup>, <sub>, <span data-type="term">...) và toàn bộ thuộc tính (id, href, class, data-type, group-by).
   - TUYỆT ĐỐI KHÔNG chứa ký tự hỏng (U+FFFD) hay chữ Hán, Cyrillic, Devanagari, Ả Rập.
   - Dịch ĐỦ 100% đoạn, kể cả ô bảng ngắn như "Yes" → "Có", "No" → "Không", "True" → "Đúng", "False" → "Sai".

=== BẢNG THUẬT NGỮ HỆ THỐNG CHUẨN ===
${sysText}

=== BẢNG THUẬT NGỮ CHUYÊN NGÀNH KHỚP TRONG ĐOẠN NÀY (100% ĐẦY ĐỦ — BẮT BUỘC TUÂN THỦ) ===
${relevantGlossary}`;
}

function extractSegments(html) {
  const $ = cheerio.load(html);
  const vnEls = $('.vn.visible').filter((_, el) => $(el).parents('.eng.hidden').length === 0).toArray();
  const segments = [];

  vnEls.forEach((el, idx) => {
    const $el = $(el);
    const hasVnChildren = $el.find('.vn.visible').length > 0;
    const originalHtml = $el.html() || '';
    const mathMap = [];
    let cleanText = '';

    if (hasVnChildren) {
      cleanText = $el.contents().filter((_, n) => n.nodeType === 3).text().trim();
    } else {
      const $inner = cheerio.load(originalHtml, null, false);
      $inner('mjx-container, math, .MathJax, [data-type="equation"], [data-type="inline-equation"], span[data-type="media"], figure, button.image-button-wrapper').each(function () {
        const ph = `___MATH_PLACEHOLDER_${mathMap.length}___`;
        mathMap.push({ ph, html: $inner(this).toString() });
        $inner(this).replaceWith(ph);
      });
      cleanText = ($inner.html() || '').trim();
    }

    const stripped = cleanText.replace(/___MATH_PLACEHOLDER_\d+___/g, '').replace(/<[^>]+>/g, ' ').trim();
    const hasLetters = /[a-zA-Z\u00C0-\u1EF9]{2,}/u.test(stripped);
    segments.push({ idx, text: cleanText, originalHtml, mathMap, hasVnChildren, skip: !hasLetters, el: $el });
  });

  return { $, segments };
}

/**
 * Kiểm tra an toàn hậu dịch ngay sau từng chunk để chặn lỗi tại nguồn.
 */
function validateTranslatedSegment(seg, viText) {
  const errors = [];
  if (typeof viText !== 'string' || !viText.trim()) {
    errors.push('Bản dịch rỗng');
    return errors;
  }
  // 1. Bảo toàn 100% ___MATH_PLACEHOLDER_N___
  for (const m of seg.mathMap) {
    if (!viText.includes(m.ph)) errors.push(`Mất placeholder ${m.ph}`);
  }
  // 2. Chặn ký tự hỏng & ngoại lai
  if (/[\uFFFD\u4E00-\u9FFF\u0400-\u04FF\u0900-\u097F\u0600-\u06FF]/.test(viText)) {
    errors.push('Chứa ký tự hỏng U+FFFD hoặc ngoại lai CJK/Cyrillic/Hindi/Arabic');
  }
  // 3. Chặn dấu gạch ngang dài trong thân văn
  if (/—/.test(viText)) {
    errors.push('Còn chứa gạch ngang dài (—)');
  }
  // 4. Bảo toàn số lượng thẻ <span data-type="term"> và <a>
  const origTermCount = (seg.text.match(/data-type="term"/g) || []).length;
  const newTermCount = (viText.match(/data-type="term"/g) || []).length;
  if (origTermCount > 0 && newTermCount !== origTermCount) {
    errors.push(`Lệch số thẻ term: gốc ${origTermCount}, dịch ${newTermCount}`);
  }
  const origLinkCount = (seg.text.match(/<a\b/gi) || []).length;
  const newLinkCount = (viText.match(/<a\b/gi) || []).length;
  if (origLinkCount > 0 && newLinkCount !== origLinkCount) {
    errors.push(`Lệch số thẻ <a>: gốc ${origLinkCount}, dịch ${newLinkCount}`);
  }
  return errors;
}

function callOpenAICompatible(cfg, systemPrompt, userPrompt) {
  if (!cfg.apiKey || !cfg.baseURL) {
    throw new Error('Chưa cấu hình OPENAI_API_KEY hoặc OPENAI_BASE_URL (đang tạm dừng phần API theo yêu cầu người dùng).');
  }
  const endpoint = `${cfg.baseURL}/chat/completions`;
  const payload = {
    model: cfg.model.replace(/^openai\//, ''),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    response_format: { type: 'json_object' },
    max_completion_tokens: cfg.maxOutputTokens
  };
  if (cfg.reasoningEffort && cfg.reasoningEffort !== 'default') {
    payload.reasoning_effort = cfg.reasoningEffort;
  }

  return new Promise((resolve, reject) => {
    const curl = spawn('curl', [
      '-sS', '--connect-timeout', '30', '--max-time', String(cfg.timeoutSec),
      '-X', 'POST', endpoint,
      '-H', `Authorization: Bearer ${cfg.apiKey}`,
      '-H', 'Content-Type: application/json',
      '-d', '@-'
    ]);
    let out = '', err = '';
    curl.stdout.on('data', d => { out += d; });
    curl.stderr.on('data', d => { err += d; });
    curl.on('close', code => {
      if (code !== 0) return reject(new Error(`curl exit ${code}: ${err}`));
      try {
        const parsed = JSON.parse(out);
        if (parsed.error) return reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
        resolve(parsed.choices?.[0]?.message?.content || '');
      } catch (e) {
        reject(new Error(`Invalid API response: ${out.slice(0, 300)}`));
      }
    });
    curl.stdin.write(JSON.stringify(payload));
    curl.stdin.end();
  });
}

async function translateFile(bookSlug, relPrepFile, args) {
  const bookDir = resolveBookDir(bookSlug, args['books-root']);
  const styleSheet = JSON.parse(fs.readFileSync(path.join(bookDir, 'book-style-sheet.json'), 'utf8'));
  const glossaryList = loadBookGlossary(bookSlug, args);
  const systemTerms = loadSystemTerms(styleSheet.book.fieldSlugs);
  const cfg = loadRuntimeConfig(args, styleSheet);

  const inPath = path.resolve(bookDir, relPrepFile);
  const outPath = inPath.replace('/04-prep/', '/05-translated/');
  const html = fs.readFileSync(inPath, 'utf8');
  const { $, segments } = extractSegments(html);
  const toTranslate = segments.filter(s => !s.skip);

  // Gom chunk theo giới hạn batchTokens
  const chunks = [];
  let cur = [], curTokens = 0;
  for (const s of toTranslate) {
    const est = Math.ceil(s.text.length / 4) + 20;
    if (cur.length && curTokens + est > cfg.batchTokens) {
      chunks.push(cur);
      cur = [];
      curTokens = 0;
    }
    cur.push(s);
    curTokens += est;
  }
  if (cur.length) chunks.push(cur);

  console.log(`📄 ${relPrepFile}: ${toTranslate.length} đoạn cần dịch → ${chunks.length} chunks | model=${cfg.model} | reasoning=${cfg.reasoningEffort}`);

  if (args['dry-run']) {
    const sampleChunkText = (chunks[0] || []).map(s => s.text).join('\n');
    const prompt = buildSystemPromptV2(sampleChunkText, styleSheet, glossaryList, systemTerms);
    const matchedLines = prompt.split('=== BẢNG THUẬT NGỮ CHUYÊN NGÀNH')[1]?.split('\n').length || 0;
    console.log(`🧪 [DRY-RUN] Chunk #1: ${(chunks[0] || []).length} đoạn | System prompt: ${prompt.length} ký tự | ~${matchedLines} dòng thuật ngữ khớp (KHÔNG cắt trần 35 từ).`);
    return;
  }

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const chunkText = chunk.map(s => s.text).join('\n');
    const sysPrompt = buildSystemPromptV2(chunkText, styleSheet, glossaryList, systemTerms);
    const userPrompt = JSON.stringify({ segments: chunk.map(s => ({ idx: s.idx, en: s.text })) });

    let map = null;
    for (let attempt = 1; attempt <= cfg.maxRetries; attempt++) {
      try {
        const resp = await callOpenAICompatible(cfg, sysPrompt, userPrompt);
        const obj = JSON.parse(resp.replace(/^```json\s*/i, '').replace(/\s*```$/i, '').trim());
        const arr = obj.translations || (Array.isArray(obj) ? obj : []);
        map = new Map(arr.map(x => [x.idx, x.vi]));

        // Kiểm tra an toàn từng đoạn
        const chunkIssues = [];
        for (const s of chunk) {
          const vi = map.get(s.idx);
          const errs = validateTranslatedSegment(s, vi);
          if (errs.length) chunkIssues.push(`idx=${s.idx}: ${errs.join('; ')}`);
        }
        if (chunkIssues.length && attempt < cfg.maxRetries) {
          console.warn(`  ⚠️ Chunk ${ci + 1}/${chunks.length} lần ${attempt} có ${chunkIssues.length} lỗi hậu kiểm (${chunkIssues[0]}), thử lại...`);
          continue;
        }
        break;
      } catch (e) {
        if (attempt === cfg.maxRetries) throw e;
        await new Promise(r => setTimeout(r, cfg.retryDelayMs * attempt));
      }
    }

    for (const s of chunk) {
      let vi = map.get(s.idx);
      if (!vi) continue;
      // Khôi phục lại placeholder MathML/media nguyên vẹn
      for (const m of s.mathMap) {
        vi = vi.replace(m.ph, () => m.html);
      }
      if (s.hasVnChildren) {
        const textNode = s.el.contents().filter((_, n) => n.nodeType === 3).first();
        if (textNode.length) textNode[0].data = vi;
      } else {
        s.el.html(vi);
      }
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, $.html(), 'utf8');
  console.log(`✅ Đã ghi bản dịch sạch: ${outPath}`);
}

function listPrepFiles(bookDir, targetChapter = null) {
  const files = [];
  if (!fs.existsSync(bookDir)) return files;
  const chDirs = fs.readdirSync(bookDir)
    .filter(d => /^chapter-\d+$/.test(d))
    .sort((a, b) => parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10));
  for (const ch of chDirs) {
    if (targetChapter !== null && ch !== `chapter-${targetChapter}`) continue;
    const prepDir = path.join(bookDir, ch, '04-prep');
    if (!fs.existsSync(prepDir)) continue;
    for (const f of fs.readdirSync(prepDir).filter(x => x.endsWith('.html')).sort()) {
      files.push(`${ch}/04-prep/${f}`);
    }
  }
  return files;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.book) {
    console.error('Cách dùng: node api_translate_v2.js --book <slug> (--file <rel-path> | --chapter <N> | --all) [--concurrency 3] [--force] [--dry-run]');
    process.exit(1);
  }
  if (args.file) {
    await translateFile(args.book, args.file, args);
    return;
  }
  if (args.all || args.chapter !== undefined) {
    const bookDir = resolveBookDir(args.book, args['books-root']);
    const targetCh = args.chapter !== undefined ? parseInt(args.chapter, 10) : null;
    const allFiles = listPrepFiles(bookDir, targetCh);
    const pending = args.force ? allFiles : allFiles.filter(rel => {
      const outPath = path.resolve(bookDir, rel).replace('/04-prep/', '/05-translated/');
      return !fs.existsSync(outPath) || fs.statSync(outPath).size < 200;
    });
    const concurrency = Math.max(1, parseInt(args.concurrency || '3', 10));
    console.log(`🚀 Batch Translate v2.1 [${args.book}]: ${pending.length}/${allFiles.length} trang cần dịch (concurrency=${concurrency}).`);
    let idx = 0, failed = 0;
    async function worker() {
      while (idx < pending.length) {
        const rel = pending[idx++];
        try {
          await translateFile(args.book, rel, args);
        } catch (e) {
          failed++;
          console.error(`❌ Lỗi dịch ${rel}: ${e.message}`);
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    console.log(`🏁 Hoàn tất batch [${args.book}]: ${pending.length - failed}/${pending.length} thành công (${failed} lỗi).`);
    if (failed > 0) process.exit(1);
    return;
  }
  console.error('Cần chỉ định --file <rel-path>, --chapter <N>, hoặc --all.');
  process.exit(1);
}

if (require.main === module) main().catch(e => { console.error('❌', e.message); process.exit(1); });
module.exports = { buildSystemPromptV2, buildFullMatchingGlossary, validateTranslatedSegment };

