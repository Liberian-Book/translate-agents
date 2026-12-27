#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/glossary_v2.js
 * Bước 2 (Zero-HITL): Kiến trúc 3 Tầng Thuật ngữ Tự động
 *   - Tầng 1: Kế thừa standards/system-terms.json + quét nhãn hộp mới trong 02-clean/
 *   - Tầng 2: Kế thừa cứng 100% từ standards/domain-glossaries/<fieldSlug>.json
 *   - Tầng 3: Chỉ trích xuất phần Delta (thuật ngữ mới) để AI Maker → Critic thẩm định,
 *             sau đó chạy audit_glossary_v2 (0 lỗi) và xuất đủ glossary.csv / glossary.json / v4.xlsx
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/glossary_v2.js --extract --book <slug>
 *   node translate-agents/pipeline-v2/glossary_v2.js --merge   --book <slug> --delta <delta_curated.json>
 *   node translate-agents/pipeline-v2/glossary_v2.js --audit   --book <slug>
 */

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, STANDARDS_DIR, resolveBookDir, resolveBotDir } = require('./paths_v2');
const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));
const XLSX = require(path.join(REPO_ROOT, 'node_modules/xlsx'));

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

function normSpace(s) {
  return String(s ?? '').normalize('NFC').replace(/[\u00A0\u200B\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadBookStyleSheet(bookSlug, booksRoot) {
  const p = path.join(resolveBookDir(bookSlug, booksRoot), 'book-style-sheet.json');
  if (!fs.existsSync(p)) {
    throw new Error(`Chưa có ${p}. Hãy chạy init_book_v2.js trước.`);
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function loadDomainGlossaryMap(styleSheet) {
  const map = new Map();
  const files = styleSheet.domainTruthPacks?.domainGlossaryFiles || [];
  // Load theo thứ tự ưu tiên: lĩnh vực chính trước
  for (const rel of files) {
    const fp = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(fp)) continue;
    const d = JSON.parse(fs.readFileSync(fp, 'utf8'));
    for (const t of d.terms || []) {
      const k = t.termEn.toLowerCase();
      if (!map.has(k)) {
        map.set(k, { ...t, inheritedFrom: d.domainSlug });
      }
    }
  }
  return map;
}

function loadSystemTermsMap() {
  const d = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'system-terms.json'), 'utf8'));
  const map = new Map();
  for (const t of d.terms || []) {
    map.set(t.en.toLowerCase(), t);
  }
  return map;
}

function walkCleanHtmlFiles(bookDir) {
  const results = [];
  if (!fs.existsSync(bookDir)) return results;
  const chDirs = fs.readdirSync(bookDir)
    .filter(d => /^chapter-\d+$/.test(d))
    .sort((a, b) => parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10));

  for (const ch of chDirs) {
    const chNum = ch.replace('chapter-', '');
    const cleanDir = path.join(bookDir, ch, '02-clean');
    if (!fs.existsSync(cleanDir)) continue;
    for (const f of fs.readdirSync(cleanDir).filter(x => x.endsWith('.html')).sort()) {
      results.push({ chapter: chNum, file: f, fullPath: path.join(cleanDir, f) });
    }
  }
  return results;
}

function extractCandidates(bookSlug, booksRoot) {
  const styleSheet = loadBookStyleSheet(bookSlug, booksRoot);
  const domainMap = loadDomainGlossaryMap(styleSheet);
  const sysMap = loadSystemTermsMap();
  const bookDir = resolveBookDir(bookSlug, booksRoot);
  const htmlFiles = walkCleanHtmlFiles(bookDir);

  if (!htmlFiles.length) {
    throw new Error(`Không tìm thấy file 02-clean/*.html trong ${bookDir}`);
  }

  const candidateMap = new Map(); // lower -> { termEn, sources: Set, chapters: Set, sampleDefEn, freq }
  const unknownSystemLabels = new Map(); // lower -> { label, count, chapters: Set }
  const corpusByChapter = new Map();

  for (const hf of htmlFiles) {
    const html = fs.readFileSync(hf.fullPath, 'utf8');
    const $ = cheerio.load(html);
    const isKeyTerms = /key-terms/i.test(hf.file);
    const isIndex = /^index\.html$/i.test(hf.file);

    const plainText = normSpace($('#main-content').text() || $('body').text());
    corpusByChapter.set(hf.chapter, (corpusByChapter.get(hf.chapter) || '') + '\n' + plainText);

    // 1. Quét nhãn hộp chuyên đề & tiêu đề hệ thống chưa có trong system-terms.json
    $('.os-title-label, [data-type="note"] > .os-title, section > h2.os-title').each((_, el) => {
      const raw = normSpace($(el).text()).replace(/\s+\d+(\.\d+)*\s*$/, '').replace(/:$/, '').trim();
      if (!raw || raw.length < 3 || raw.length > 70 || /^\d/.test(raw)) return;
      const k = raw.toLowerCase();
      if (!sysMap.has(k) && !styleSheet.customBookSystemTerms?.[raw]) {
        if (!unknownSystemLabels.has(k)) unknownSystemLabels.set(k, { label: raw, count: 0, chapters: new Set() });
        const rec = unknownSystemLabels.get(k);
        rec.count++;
        rec.chapters.add(hf.chapter);
      }
    });

    // 2. Trích xuất Key Terms (100% bắt buộc theo Quy tắc xuất glossary)
    if (isKeyTerms) {
      $('dl').each((_, dl) => {
        const dt = normSpace($(dl).find('dt').first().text());
        const dd = normSpace($(dl).find('dd').first().text());
        if (!dt || dt.length < 2) return;
        const k = dt.toLowerCase();
        if (!candidateMap.has(k)) {
          candidateMap.set(k, { termEn: dt, sources: new Set(), chapters: new Set(), sampleDefEn: '', freq: 0 });
        }
        const rec = candidateMap.get(k);
        rec.sources.add('key-terms');
        rec.chapters.add(hf.chapter);
        if (dd && !rec.sampleDefEn) rec.sampleDefEn = dd.slice(0, 400);
      });
    }

    // 3. Trích xuất <span data-type="term"> trong thân bài
    $('span[data-type="term"]').each((_, el) => {
      const cls = ($(el).attr('class') || '').toLowerCase();
      if (cls.includes('no-emphasis')) return;
      const term = normSpace($(el).text());
      if (!term || term.length < 2 || term.length > 90) return;
      const k = term.toLowerCase();
      if (!candidateMap.has(k)) {
        candidateMap.set(k, { termEn: term, sources: new Set(), chapters: new Set(), sampleDefEn: '', freq: 0 });
      }
      const rec = candidateMap.get(k);
      rec.sources.add('inline-term');
      rec.chapters.add(hf.chapter);
    });

    // 4. Trích xuất từ Index (nếu có, lọc rác số trang/mục)
    if (isIndex) {
      $('.os-term, .os-index-item .os-term').each((_, el) => {
        const term = normSpace($(el).text()).replace(/,\s*$/, '');
        if (!term || term.length < 3 || term.length > 70) return;
        if (/\b\d+\.\d+\b/.test(term) || /^\(/.test(term)) return;
        const k = term.toLowerCase();
        if (!candidateMap.has(k)) {
          candidateMap.set(k, { termEn: term, sources: new Set(), chapters: new Set(), sampleDefEn: '', freq: 0 });
        }
        candidateMap.get(k).sources.add('index');
      });
    }
  }

  // Đếm chính xác tần suất nguyên từ (whole-word, gồm số nhiều) trên toàn sách
  const fullCorpus = [...corpusByChapter.values()].join('\n');
  const inherited = [];
  const delta = [];

  for (const [k, rec] of candidateMap.entries()) {
    const re = new RegExp(`\\b${escapeRegex(rec.termEn)}(?:s|es)?\\b`, 'gi');
    const matches = fullCorpus.match(re);
    rec.freq = matches ? matches.length : 0;

    // Đếm chương thực tế xuất hiện
    for (const [ch, txt] of corpusByChapter.entries()) {
      if (ch === '0') continue;
      if (re.test(txt)) rec.chapters.add(ch);
      re.lastIndex = 0;
    }

    const chaptersSorted = [...rec.chapters]
      .sort((a, b) => (parseInt(a, 10) || 999) - (parseInt(b, 10) || 999))
      .join(', ');

    if (domainMap.has(k)) {
      const dom = domainMap.get(k);
      inherited.push({
        termEn: rec.termEn,
        termVi: dom.termVi,
        descVi: dom.descVi || '',
        freq: rec.freq,
        chapter: chaptersSorted,
        notes: dom.notes || '',
        polysemy: !!dom.polysemy,
        status: 'LOCKED_INHERITED',
        inheritedFrom: dom.inheritedFrom,
        primarySource: dom.primarySource
      });
    } else if (rec.sources.has('key-terms') || rec.sources.has('inline-term') || rec.freq >= 3) {
      delta.push({
        termEn: rec.termEn,
        sources: [...rec.sources],
        freq: rec.freq,
        chapter: chaptersSorted,
        sampleDefEn: rec.sampleDefEn
      });
    }
  }

  inherited.sort((a, b) => a.termEn.toLowerCase().localeCompare(b.termEn.toLowerCase(), 'en'));
  delta.sort((a, b) => a.termEn.toLowerCase().localeCompare(b.termEn.toLowerCase(), 'en'));

  const outDir = path.join(bookDir, '03-glossary-v2');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'inherited_terms.json'), JSON.stringify(inherited, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'delta_candidates.json'), JSON.stringify(delta, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(outDir, 'unknown_system_labels.json'),
    JSON.stringify([...unknownSystemLabels.values()].map(x => ({ ...x, chapters: [...x.chapters] })), null, 2),
    'utf8'
  );

  console.log(`✅ [Glossary Extract v2] ${bookSlug}:`);
  console.log(`   - Kế thừa cứng từ Kho Lĩnh vực (Tầng 2): ${inherited.length} thuật ngữ (0 cần dịch lại)`);
  console.log(`   - Cần AI Maker → Critic thẩm định (Delta Tầng 3): ${delta.length} thuật ngữ mới`);
  console.log(`   - Nhãn hộp hệ thống mới cần khóa (Tầng 1): ${unknownSystemLabels.size} nhãn`);
  console.log(`   - Xuất tại: ${outDir}`);
}

function auditGlossaryRecords(bookSlug, records, styleSheet) {
  const issues = [];
  const seenEn = new Map();
  const seenVi = new Map();
  const prohibited = (styleSheet.prohibitedLegacyTerms || []).map(t => t.toLowerCase());
  const globalRules = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'global-style-rules.json'), 'utf8'));

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const en = normSpace(r.termEn);
    const vi = normSpace(r.termVi);
    const desc = normSpace(r.descVi);
    const notes = normSpace(r.notes);
    const kEn = en.toLowerCase();
    const kVi = vi.toLowerCase();

    if (!en || !vi) {
      issues.push({ idx: i + 1, type: 'MISSING_FIELD', termEn: en, detail: 'Thiếu Thuật ngữ EN hoặc VI' });
      continue;
    }
    if (/\b\d+\.\d+\s+[A-Z]/.test(en) || /^\([A-Za-z0-9\-]+\)$/.test(en)) {
      issues.push({ idx: i + 1, type: 'CORRUPTED_INDEX_TERM', termEn: en, detail: 'Thuật ngữ dính số mục Index hoặc ngoặc đơn lẻ' });
    }
    if (seenEn.has(kEn)) {
      issues.push({ idx: i + 1, type: 'DUPLICATE_EN', termEn: en, detail: `Trùng với dòng #${seenEn.get(kEn)}` });
    } else seenEn.set(kEn, i + 1);

    if (/\s+\/\s+/.test(vi)) {
      issues.push({ idx: i + 1, type: 'SLASH_MULTIPLE_OPTIONS', termEn: en, termVi: vi, detail: 'Cột VI chứa dấu gạch chéo "/" (chỉ được chốt 1 cách dịch)' });
    }
    if (/[\uFFFD\u4E00-\u9FFF\u0400-\u04FF]/.test(vi + desc + notes)) {
      issues.push({ idx: i + 1, type: 'FOREIGN_OR_ENCODING_CHAR', termEn: en, termVi: vi, detail: 'Chứa ký tự hỏng U+FFFD hoặc CJK/Cyrillic' });
    }
    if (/—/.test(desc)) {
      issues.push({ idx: i + 1, type: 'EM_DASH_IN_DESC', termEn: en, detail: 'Giải nghĩa tiếng Việt chứa gạch ngang dài (—)' });
    }
    // Kiểm tra viết hoa thừa chữ đầu ở thuật ngữ thường
    if (/^[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/.test(vi) && /^[a-z]/.test(en)) {
      const firstTok = vi.split(/[\s\-–—(]/)[0];
      if (!(firstTok.length >= 2 && firstTok === firstTok.toUpperCase()) && !/^(Hoa Kỳ|Mỹ|Đạo luật|Chiến tranh|Cách mạng|Thời kỳ|Đế quốc|Liên hợp quốc|Hiệp ước|Kitô|Hồi giáo|Phật giáo|Nho giáo|Đạo giáo|Ấn Độ giáo)/.test(vi)) {
        issues.push({ idx: i + 1, type: 'UPPERCASE_COMMON_TERM', termEn: en, termVi: vi, detail: 'Thuật ngữ thường phải viết thường chữ cái đầu theo Quy tắc xuất glossary' });
      }
    }
    // Kiểm tra phiên âm cũ bị cấm theo lĩnh vực
    for (const bad of prohibited) {
      if (bad.includes('(')) continue;
      const re = new RegExp(`\\b${escapeRegex(bad)}\\b`, 'i');
      if (re.test(vi)) {
        issues.push({ idx: i + 1, type: 'PROHIBITED_LEGACY_TERM', termEn: en, termVi: vi, detail: `Chứa từ phiên âm cũ bị cấm "${bad}"` });
      }
    }
    // Cảnh báo 2 thuật ngữ EN khác nhau dùng chung 1 cách dịch VI
    if (seenVi.has(kVi)) {
      issues.push({ idx: i + 1, type: 'COLLISION_SAME_VI', termEn: en, termVi: vi, detail: `Trùng cách dịch VI với "${seenVi.get(kVi)}" — cần phân biệt theo mục 3.1d` });
    } else seenVi.set(kVi, en);
  }
  return issues;
}

function exportBookGlossaryBundle(bookSlug, records, opts = {}) {
  const bookDir = resolveBookDir(bookSlug, opts.booksRoot);
  const botDir = resolveBotDir(opts.botDir);
  const sorted = records.slice().sort((a, b) => a.termEn.toLowerCase().localeCompare(b.termEn.toLowerCase(), 'en'));

  // 1. glossary.csv (tương thích 100% với toàn hệ thống)
  const esc = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const csvLines = ['STT,Thuật ngữ (EN),Thuật ngữ (VI),Giải nghĩa tiếng Việt,Số lần xuất hiện,Chương,Ghi chú'];
  sorted.forEach((r, i) => {
    csvLines.push([i + 1, esc(r.termEn), esc(r.termVi), esc(r.descVi), r.freq || 0, esc(r.chapter || ''), esc(r.notes || '')].join(','));
  });
  fs.writeFileSync(path.join(bookDir, 'glossary.csv'), '\uFEFF' + csvLines.join('\n') + '\n', 'utf8');

  // 2. glossary-v2.json (có cờ polysemy cho api_translate_v2 & audit_book_v2)
  fs.writeFileSync(path.join(bookDir, 'glossary-v2.json'), JSON.stringify(sorted, null, 2), 'utf8');

  // 3. Xuất bộ tải về chuẩn 7 cột cho BỘT (.xlsx + .csv)
  const dlDirs = [
    path.join(botDir, 'assets/glossary-downloads', bookSlug),
    path.join(bookDir, 'glossary-downloads')
  ];
  const aoa = [['STT', 'Thuật ngữ (EN)', 'Thuật ngữ (VI)', 'Giải nghĩa tiếng Việt', 'Số lần xuất hiện', 'Chương', 'Ghi chú']];
  sorted.forEach((r, i) => aoa.push([i + 1, r.termEn, r.termVi, r.descVi || '', r.freq || 0, r.chapter || '', r.notes || '']));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Glossary');
  for (const dlDir of dlDirs) {
    fs.mkdirSync(dlDir, { recursive: true });
    fs.writeFileSync(path.join(dlDir, `${bookSlug}-glossary-v4.csv`), '\uFEFF' + csvLines.join('\n') + '\n', 'utf8');
    XLSX.writeFile(wb, path.join(dlDir, `${bookSlug}-glossary-v4.xlsx`));
  }

  console.log(`✅ Đã xuất đồng bộ ${sorted.length} thuật ngữ: glossary.csv, glossary-v2.json, và bộ tải v4 (.xlsx/.csv)`);
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.book) {
    console.error('Thiếu --book <slug>');
    process.exit(1);
  }
  if (args.extract) {
    extractCandidates(args.book, args['books-root']);
    return;
  }
  const styleSheet = loadBookStyleSheet(args.book, args['books-root']);
  const bookDir = resolveBookDir(args.book, args['books-root']);
  const botDir = resolveBotDir(args['bot-dir']);
  const outDir = path.join(bookDir, '03-glossary-v2');

  if (args.merge) {
    const inherited = JSON.parse(fs.readFileSync(path.join(outDir, 'inherited_terms.json'), 'utf8'));
    const deltaPath = args.delta ? path.resolve(args.delta) : path.join(outDir, 'delta_curated.json');
    const delta = fs.existsSync(deltaPath) ? JSON.parse(fs.readFileSync(deltaPath, 'utf8')) : [];
    const merged = [...inherited, ...delta];
    const issues = auditGlossaryRecords(args.book, merged, styleSheet);
    fs.writeFileSync(path.join(outDir, 'glossary_audit_report.json'), JSON.stringify({ total: merged.length, issuesCount: issues.length, issues }, null, 2));
    console.log(`🔎 Audit Glossary v2: ${merged.length} mục | ${issues.length} lỗi`);
    if (issues.length > 0) {
      console.error('❌ Glossary chưa đạt 0 lỗi — xem chi tiết tại:', path.join(outDir, 'glossary_audit_report.json'));
      process.exit(1);
    }
    exportBookGlossaryBundle(args.book, merged, { booksRoot: args['books-root'], botDir });
    return;
  }

  if (args.audit) {
    const gJson = path.join(bookDir, 'glossary-v2.json');
    const liveJson = path.join(botDir, 'data/books', args.book, 'glossary.json');
    const src = fs.existsSync(gJson) ? gJson : liveJson;
    if (!fs.existsSync(src)) { console.error('❌ Không tìm thấy file glossary để audit'); process.exit(1); }
    const recs = JSON.parse(fs.readFileSync(src, 'utf8'));
    const issues = auditGlossaryRecords(args.book, recs, styleSheet);
    console.log(`🔎 Audit Glossary (${args.book}): ${recs.length} mục | ${issues.length} vấn đề`);
    issues.slice(0, 20).forEach(x => console.log(`   - [${x.type}] #${x.idx} "${x.termEn}" → "${x.termVi || ''}": ${x.detail}`));
    if (issues.length > 0) process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { auditGlossaryRecords, exportBookGlossaryBundle };

