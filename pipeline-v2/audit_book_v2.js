#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/audit_book_v2.js
 * Bước 7 (Zero-HITL Hard Gate): HỆ THỐNG AUDIT 6 TẦNG TOÀN DIỆN.
 *
 * Khắc phục toàn bộ 6 điểm mù của audit_*_final.js Giai đoạn 1:
 *   - Chạy trực tiếp trên dữ liệu BỘT JSON thực tế (bot-preview/data/books/<slug>/*.json)
 *     + kho ảnh live (bot-preview/assets/<slug>/) + trình duyệt Chrome thật (--chrome).
 *   - Quét 100% trường hiển thị: p, heading, callout (bodyHtmlVi, paragraphs), list (listHtmlVi, items),
 *     table (headers, rows, tableHtmlVi), figure (captionVi), key-terms, toc, meta, aria-label/alt,
 *     và TOÀN BỘ vế VI bên trong *Bilingual (giữ nguyên đối soát 0 byte lệch ở cột EN).
 *   - Bỏ ngưỡng <15 ký tự cũ để bắt sạch nhãn ngắn ("No", "Solution", "1st", "Table X", "credit:").
 *   - Quét toàn diện MathML, số thập phân, hàng nghìn, USD, gạch ngang dài, Title Case,
 *     phiên âm cũ, rò rỉ đa nghĩa, U+FFFD/CJK, ảnh vỡ/lệch W×H, liên kết hỏng & Chrome E2E.
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/audit_book_v2.js --book <slug> [--chrome] [--allow-dola] [--strict]
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { REPO_ROOT, STANDARDS_DIR, resolveBotDir, resolveBookDir, loadSharp: _loadSharp, detectChromeExecutable } = require('./paths_v2');

const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));
const { KEEP_MATH_IDENTIFIERS } = require('./localize_mathml_v2');

function loadSharp() {
  const s = _loadSharp();
  if (s) s.cache(false);
  return s;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      out[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    }
  }
  return out;
}

const VN_DIACRITICS_RE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
// Ký tự ĐẶC THÙ CHỈ CÓ TRONG TIẾNG VIỆT (loại trừ dấu Pháp/Đức/Tây Ban Nha như é, è, ê, ü, ö, ñ trong văn bản tiếng Anh)
const VN_EXCLUSIVE_RE = /[ăằắẳẵặâầấẩẫậđềếểễệỉịỏõọồốổỗộơờớởỡợủũụưừứửữựỳýỷỹỵ]/i;
const FOREIGN_GARBAGE_RE = /[\uFFFD\u4E00-\u9FFF\u0400-\u04FF\u0900-\u097F\u0600-\u06FF]/;
const SHORT_UNTRANSLATED_CELL_RE = /^(Yes|No|True|False|None|Solution|Answer|Example|Summary|Note|Source|Table|Figure|Exhibit|All of the above|None of the above)$/i;
const BANNED_AIESE_CLICHES = ['bệ phóng', 'tay chơi lớn', 'ngọn hải đăng'];

function isVietnameseThousands(numStr) {
  // Hợp lệ theo chuẩn Việt: 1.000, 20.000, 18.840, 1.392.000 (nhóm đầu 1-3 chữ số khác 0, các nhóm sau đúng 3 chữ số)
  return /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(numStr);
}

function norm(s) {
  return String(s ?? '').normalize('NFC').replace(/[\s\u00A0\u200B]+/g, ' ').trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listPageJsons(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json') && !['toc.json', 'meta.json', 'glossary.json', 'changelog.json', 'comments.json'].includes(e.name)) {
        out.push(path.relative(dir, p));
      }
    }
  })(dir);
  return out.sort();
}

function stripTagsKeepText(html) {
  if (!html) return '';
  const $ = cheerio.load(`<div id="__r">${html}</div>`, { xmlMode: false });
  $('#__r math, #__r mjx-container, #__r code, #__r pre, #__r script, #__r style').remove();
  return norm($('#__r').text());
}

/**
 * Trích toàn bộ vế VI và vế EN từ 1 block BỘT JSON (phủ 100% trường hiển thị, kể cả *Bilingual).
 */
function extractAllBlockFields(block) {
  const viFields = [];
  const enFields = [];

  const pushVi = (field, html) => { if (typeof html === 'string' && html.trim()) viFields.push({ field, html }); };
  const pushEn = (field, html) => { if (typeof html === 'string' && html.trim()) enFields.push({ field, html }); };

  for (const k of ['vi', 'viHtml', 'captionVi', 'titleVi', 'subtitleVi', 'labelVi', 'bodyHtmlVi', 'listHtmlVi', 'tableHtmlVi']) {
    pushVi(k, block[k]);
  }
  for (const k of ['en', 'enHtml', 'captionEn', 'titleEn', 'subtitleEn', 'labelEn', 'bodyHtmlEn', 'listHtmlEn', 'tableHtmlEn']) {
    pushEn(k, block[k]);
  }
  if (Array.isArray(block.paragraphs)) {
    block.paragraphs.forEach((p, i) => { pushVi(`paragraphs[${i}].vi`, p?.vi); pushEn(`paragraphs[${i}].en`, p?.en); });
  }
  if (Array.isArray(block.items)) {
    block.items.forEach((it, i) => { pushVi(`items[${i}].vi`, it?.vi); pushEn(`items[${i}].en`, it?.en); });
  }
  if (Array.isArray(block.headers)) {
    block.headers.forEach((h, i) => {
      pushVi(`headers[${i}].vi`, h?.viHtml || h?.vi);
      pushEn(`headers[${i}].en`, h?.enHtml || h?.en);
    });
  }
  if (Array.isArray(block.rows)) {
    block.rows.forEach((row, r) => {
      if (Array.isArray(row)) {
        row.forEach((c, ci) => {
          pushVi(`rows[${r}][${ci}].vi`, c?.viHtml || c?.vi);
          pushEn(`rows[${r}][${ci}].en`, c?.enHtml || c?.en);
        });
      }
    });
  }
  if (Array.isArray(block.terms)) {
    block.terms.forEach((t, i) => {
      pushVi(`terms[${i}].termVi`, t?.termVi);
      pushVi(`terms[${i}].defVi`, t?.defVi);
      pushEn(`terms[${i}].termEn`, t?.termEn);
      pushEn(`terms[${i}].defEn`, t?.defEn);
    });
  }

  // Quét cả 2 vế bên trong *Bilingual
  for (const bk of ['bodyHtmlBilingual', 'listHtmlBilingual', 'tableHtmlBilingual']) {
    if (typeof block[bk] === 'string' && block[bk].trim()) {
      const $ = cheerio.load(`<div id="__bi">${block[bk]}</div>`, { xmlMode: false });
      $('#__bi .vn, #__bi .sub-vi, #__bi .cell-vi, #__bi .th-vi, #__bi .col-vn').each((i, el) => {
        pushVi(`${bk}.vi[${i}]`, $(el).html() || '');
      });
      $('#__bi .eng, #__bi .sub-en, #__bi .cell-en, #__bi .th-en, #__bi .col-en').each((i, el) => {
        pushEn(`${bk}.en[${i}]`, $(el).html() || '');
      });
    }
  }
  return { viFields, enFields };
}

function loadDomainBannedTerms(bookSlug, meta, booksRoot) {
  const set = new Set(['hộp tính năng']);
  const ssPath = path.join(resolveBookDir(bookSlug, booksRoot), 'book-style-sheet.json');
  if (fs.existsSync(ssPath)) {
    const ss = JSON.parse(fs.readFileSync(ssPath, 'utf8'));
    (ss.prohibitedLegacyTerms || []).forEach(t => { if (!t.includes('(')) set.add(t.toLowerCase()); });
    return [...set];
  }
  const fSlugs = meta?.fieldSlugs || (meta?.fieldSlug ? [meta.fieldSlug] : []);
  for (const f of fSlugs) {
    const dgPath = path.join(STANDARDS_DIR, 'domain-glossaries', `${f}.json`);
    if (fs.existsSync(dgPath)) {
      const dg = JSON.parse(fs.readFileSync(dgPath, 'utf8'));
      (dg.prohibitedLegacyTerms || []).forEach(t => { if (!t.includes('(')) set.add(t.toLowerCase()); });
    }
  }
  return [...set];
}

// Kiểm tra số thập phân kiểu Anh trong text thuần (bỏ qua URL, số mục 3.2, Hình 4.1, Bảng 2.3, Ví dụ 1.2...)
function findEnglishDecimalDotsInProse(text) {
  const cleaned = text
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/(?:Creative Commons[^.\d]{0,80}|CC[- ]BY(?:-[A-Z]+)*\s+)\d+\.\d+/gi, ' ')
    .replace(/\b(?:Hình|Bảng|Ví dụ|Mục|Chương|Câu|Phương trình|Định lý|Định nghĩa|Bài tập|Kiểm tra nhanh|Kiểm tra mức độ hiểu bài|Kiểm tra việc học|Phụ lục|Quy tắc|Hệ quả|Bổ đề|Chiến lược|Tương tác|Figure|Table|Section|Example|Equation|Chapter|Theorem|v|ver\.?)\s+\d+(?:\.\d+)+/gi, ' ')
    .replace(/\b\d+\.\d+\.\d+\b/g, ' ');
  const hits = [];
  const re = /(?:^|[\s(\[=+\-−≈<>])(\d+(?:\.\d+)+)(?=$|[\s.,;:!?%)\]°×·/])/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const val = m[1];
    if (isVietnameseThousands(val)) continue;
    if (m.index === 0 && /^\d{1,2}\.\d{1,2}$/.test(val)) continue;
    hits.push(val);
  }
  return hits;
}

function findEnglishThousandsCommas(text) {
  const cleaned = text.replace(/https?:\/\/\S+/gi, ' ');
  const hits = [];
  // Khớp kiểu 1,000 hoặc 12,345 hoặc 1,234,567 (nhưng tránh số thập phân Việt 3 chữ số sau dấu phẩy kiểu 0,400 hoặc 1,610 khi đứng sau chữ/đơn vị thập phân)
  const re = /\b(\d{1,3}(?:,\d{3})+)\b/g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const num = m[1];
    // Nếu chỉ có 1 dấu phẩy và phần đầu là "0" (vd "0,400") hoặc là số thập phân đo lường phổ biến (vd 1,008 ở Bảng tuần hoàn) → bỏ qua 0,xxx
    if (/^0,\d{3}$/.test(num)) continue;
    // Nếu có >=2 nhóm phẩy (1,392,000) hoặc đứng cạnh đơn vị tiền/lớn (>= 10,000) chắc chắn là hàng nghìn kiểu Anh!
    if ((num.match(/,/g) || []).length >= 2 || /^\d{2,3},\d{3}$/.test(num)) {
      hits.push(num);
    }
  }
  return hits;
}

function isLikelyTitleCaseHeading(viText) {
  const clean = norm(viText).replace(/^[\d.]+\s+/, '');
  const words = clean.split(/\s+/).filter(w => /^[A-Za-zÀ-Ỹà-ỹ]/.test(w));
  if (words.length < 4) return false;
  let capMid = 0;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    // Bỏ qua từ viết tắt hoàn toàn (DNA, USD, GDP, IFRS) và tên riêng quen thuộc
    if (w.length >= 2 && w === w.toUpperCase()) continue;
    if (/^(Hoa|Kỳ|Mỹ|Việt|Nam|Anh|Pháp|Đức|Nga|Nhật|Âu|Á|Phi|OpenStax|Rice|Newton|Kepler|Pascal|Mendel|Darwin|Marx|Weber|Keynes|Maslow|Porter|Bayes|Riemann|Euler|Gauss|Lagrange|Leibniz|Taylor|Fourier|Laplace|Maxwell|Einstein|Bohr|Lewis|Planck|Planck|Gibbs|Hess|Nernst|Arrhenius|Excel|Python|SQL|Linux|Windows)$/.test(w.replace(/[.,:;!?()]/g, ''))) continue;
    if (/^[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/.test(w)) capMid++;
  }
  return capMid >= 3 && capMid / (words.length - 1) >= 0.6;
}

async function runChromeE2E(bookSlug, pageRels, botBase) {
  const puppeteer = require(path.join(REPO_ROOT, 'node_modules/puppeteer'));
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv' };

  const server = http.createServer((req, res) => {
    const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
    let fp = path.join(botBase, cleanUrl === '/' ? 'index.html' : cleanUrl);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      // Tài nguyên tĩnh (ảnh/JSON) thiếu trả 404 thật để kiểm định chính xác; route SPA trả index.html
      if (/\.(webp|png|jpg|jpeg|svg|json|css|js)$/i.test(cleanUrl)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      fp = path.join(botBase, 'index.html');
    }
    const ext = path.extname(fp).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  // Chọn tối đa 8 trang đại diện (Lời nói đầu, đầu/giữa/cuối sách, Tóm tắt, Thuật ngữ, Đáp án)
  const sampleSlugs = [];
  const pick = re => pageRels.find(p => re.test(p) && !sampleSlugs.includes(p));
  [
    /preface\.json$/,
    /chapter-1\/1-1-/,
    /chapter-3\//,
    /summary\.json$/,
    /key-terms\.json$/,
    /(exercises|problems|review-questions)\.json$/,
    /(answer|chapter-1\.json)/
  ].forEach(re => { const hit = pick(re); if (hit) sampleSlugs.push(hit); });
  if (sampleSlugs.length < 4) pageRels.slice(0, 4).forEach(p => { if (!sampleSlugs.includes(p)) sampleSlugs.push(p); });

  const launchOpts = { headless: 'new', args: ['--no-sandbox'] };
  const chromeExe = detectChromeExecutable();
  if (chromeExe) launchOpts.executablePath = chromeExe;
  const browser = await puppeteer.launch(launchOpts);
  const chromeReport = { testedPages: [], jsErrors: [], http404s: [], brokenImgs: [], domDefects: [] };

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    page.on('pageerror', err => chromeReport.jsErrors.push(err.message));
    page.on('response', res => {
      if (res.status() >= 400 && res.url().startsWith(`http://127.0.0.1:${port}/`)) {
        // comments.json là dữ liệu phản biện tùy chọn (bỏ qua theo cấu hình Giai đoạn 2)
        if (/\/comments\.json(\?|$)/i.test(res.url())) return;
        chromeReport.http404s.push({ status: res.status(), url: res.url() });
      }
    });

    for (const rel of sampleSlugs) {
      const slugId = path.basename(rel, '.json');
      const url = `http://127.0.0.1:${port}/books/${bookSlug}/${slugId}`;
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      // Ép tải tất cả ảnh lazy-loading trước khi đo naturalWidth
      await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('#reader-content img, .reader-content img, main img')];
        imgs.forEach(i => { i.loading = 'eager'; });
        await Promise.all(imgs.map(i => i.complete ? Promise.resolve() : new Promise(res => {
          i.addEventListener('load', res, { once: true });
          i.addEventListener('error', res, { once: true });
          setTimeout(res, 5000);
        })));
      });
      const metrics = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('#reader-content img, .reader-content img, main img')];
        const broken = imgs.filter(i => !i.complete || i.naturalWidth === 0).map(i => i.getAttribute('src'));
        const mjxCount = document.querySelectorAll('mjx-container').length;
        const annCount = document.querySelectorAll('math annotation-xml').length;
        const placeholderCount = (document.body.innerText.match(/___MATH_PLACEHOLDER_/g) || []).length;
        return { imgTotal: imgs.length, broken, mjxCount, annCount, placeholderCount };
      });
      chromeReport.testedPages.push({ rel, slugId, ...metrics });
      metrics.broken.forEach(src => chromeReport.brokenImgs.push({ rel, src }));
      if (metrics.mjxCount > 0 || metrics.annCount > 0 || metrics.placeholderCount > 0) {
        chromeReport.domDefects.push({ rel, mjxCount: metrics.mjxCount, annCount: metrics.annCount, placeholderCount: metrics.placeholderCount });
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return chromeReport;
}

async function auditBook(bookSlug, args) {
  const botBase = resolveBotDir(args['bot-dir']);
  const bookDir = resolveBookDir(bookSlug, args['books-root']);
  const dataDir = path.join(botBase, 'data/books', bookSlug);
  const assetsDir = path.join(botBase, 'assets', bookSlug);
  const rawAssetsDir = path.join(bookDir, 'assets');
  if (!fs.existsSync(dataDir)) throw new Error(`Không tìm thấy dữ liệu BỘT tại ${dataDir}`);

  const meta = fs.existsSync(path.join(dataDir, 'meta.json')) ? JSON.parse(fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8')) : {};
  const toc = fs.existsSync(path.join(dataDir, 'toc.json')) ? JSON.parse(fs.readFileSync(path.join(dataDir, 'toc.json'), 'utf8')) : [];
  const pageRels = listPageJsons(dataDir);
  const bannedTerms = loadDomainBannedTerms(bookSlug, meta, args['books-root']);

  const report = {
    bookSlug,
    titleVi: meta.titleVi || '',
    auditedAt: new Date().toISOString(),
    pagesCount: pageRels.length,
    layers: {
      L1_structureAndEnIntegrity: { emptyPages: [], enLeakedVietnamese: [], enViConcatenated: [] },
      L2_terminologyAndSystem: { titleAndTocViolations: [], prohibitedLegacyTerms: [], systemLabelLeaks: [] },
      L3_formatNumbersMathEncoding: {
        mathMjxContainer: [], mathAnnotationXml: [], mathPlaceholderLeaks: [],
        mathSplitDecDots: [], mathMnDecDots: [], mathEnglishWords: [], mathDoubledPunct: [], mathBrokenStructure: [],
        proseDecDots: [], proseThousandsCommas: [], proseDollarSigns: [], proseDolaInsteadOfUsd: [],
        unitSpacingErrors: [], arabicCenturies: [], encodingOrForeignChars: [], doubledWords: []
      },
      L4_styleCapProperShortEn: {
        emDashes: [], titleCaseHeadings: [], shortUntranslatedCells: [],
        ariaAltEnglish: [], bracketEnglishInHeadings: [], mistranslatedCompanyNames: [],
        longAiEseSentences: [], aiEseCliches: [], semanticCriticCandidatesCount: 0
      },
      L5_imagesAndLinks: {
        missingImagesOnDisk: [], externalImageUrls: [], relativeBrokenImages: [],
        imageDimErrors: [], brokenInternalLinks: []
      },
      L6_chromeE2E: null
    }
  };

  const L1 = report.layers.L1_structureAndEnIntegrity;
  const L2 = report.layers.L2_terminologyAndSystem;
  const L3 = report.layers.L3_formatNumbersMathEncoding;
  const L4 = report.layers.L4_styleCapProperShortEn;
  const L5 = report.layers.L5_imagesAndLinks;

  const pushCap = (arr, item, max = 80) => {
    arr._total = (arr._total || 0) + 1;
    if (arr.length < max) arr.push(item);
  };

  // L2: Kiểm tra tên sách & ToC theo file 01 & 03
  if (meta.titleVi) {
    if (/\(\s*\d+\s*e\s*\)/i.test(meta.titleVi) || /tái bản lần/i.test(meta.titleVi)) {
      pushCap(L2.titleAndTocViolations, { where: 'meta.titleVi', text: meta.titleVi, issue: 'Phải dùng "(Ấn bản N)" theo file 01' });
    }
  }
  const flatToc = Array.isArray(toc) ? toc : (toc.items || []);
  const validPageSlugs = new Set(pageRels.map(r => path.basename(r, '.json')));
  if (flatToc.length > 0) {
    const firstTitle = norm(flatToc[0]?.titleVi || flatToc[0]?.title || '');
    if (firstTitle && firstTitle !== 'Lời nói đầu') {
      pushCap(L2.titleAndTocViolations, { where: 'toc[0]', text: firstTitle, issue: 'Mục đầu tiên của ToC phải là "Lời nói đầu" (file 03)' });
    }
    for (const item of flatToc) {
      const t = norm(item.titleVi || item.title || '');
      if (/\([A-Z][a-z]+[\sA-Za-z-]*\)/.test(t)) {
        pushCap(L2.titleAndTocViolations, { where: `toc:${item.id || item.slug}`, text: t, issue: 'ToC chứa mở ngoặc tiếng Anh thừa' });
      }
      if (/^(appendix|other)\b/i.test(t)) {
        pushCap(L2.titleAndTocViolations, { where: `toc:${item.id || item.slug}`, text: t, issue: 'ToC lộ nhãn kỹ thuật tiếng Anh' });
      }
      if (isLikelyTitleCaseHeading(t)) {
        pushCap(L4.titleCaseHeadings, { where: `toc:${item.id || item.slug}`, text: t });
      }
    }
  }

  // Thu thập toàn bộ block ID hợp lệ trên từng trang để kiểm tra liên kết Tầng 5
  const pageBlockIds = new Map();
  const parsedPages = [];
  for (const rel of pageRels) {
    const page = JSON.parse(fs.readFileSync(path.join(dataDir, rel), 'utf8'));
    parsedPages.push({ rel, page });
    const idSet = new Set();
    for (const b of page.blocks || []) {
      if (b.id) idSet.add(b.id);
      const raw = JSON.stringify(b);
      const idMatches = raw.match(/\bid=\\?"([^"\\]+)\\?"/g) || [];
      for (const im of idMatches) {
        const v = im.replace(/^id=\\?"|\\?"$/g, '');
        if (v) idSet.add(v);
      }
    }
    pageBlockIds.set(path.basename(rel, '.json'), idSet);
  }

  const seenImgFiles = new Map();
  const semanticQueue = [];

  for (const { rel, page } of parsedPages) {
    const isReferencesPage = /references|endnotes|index/i.test(rel);
    const blocks = page.blocks || [];
    if (!blocks.length) {
      pushCap(L1.emptyPages, { rel });
      continue;
    }

    for (const b of blocks) {
      const loc = `${rel}#${b.id || b.type}`;
      const { viFields, enFields } = extractAllBlockFields(b);

      // L1: Kiểm tra cột EN không bị chèn chữ tiếng Việt (dùng ký tự đặc thù tiếng Việt, loại trừ dấu Pháp/Đức)
      for (const ef of enFields) {
        const plainEn = stripTagsKeepText(ef.html);
        if (VN_EXCLUSIVE_RE.test(plainEn) && !/\b(Việt|Vietnam|Nguyễn|Trần|Lê|Phạm|Hồ Chí Minh|Hà Nội|Sài Gòn|Đà Nẵng|Huế|Mê Kông|Phở)\b/i.test(plainEn)) {
          pushCap(L1.enLeakedVietnamese, { loc, field: ef.field, sample: plainEn.slice(0, 120) });
        }
      }

      // L5: Kiểm tra ảnh ở imgSrc và ảnh nội tuyến
      const checkImgSrc = (src, ctx) => {
        if (!src) return;
        if (/^https?:\/\//i.test(src)) {
          pushCap(L5.externalImageUrls, { loc, ctx, src });
          return;
        }
        if (src.startsWith('../assets/')) {
          pushCap(L5.relativeBrokenImages, { loc, ctx, src });
          return;
        }
        const fp = path.join(botBase, src);
        if (!fs.existsSync(fp)) {
          pushCap(L5.missingImagesOnDisk, { loc, ctx, src });
        } else {
          const base = path.basename(src);
          if (!seenImgFiles.has(base)) seenImgFiles.set(base, fp);
        }
      };
      if (b.imgSrc) checkImgSrc(b.imgSrc, 'imgSrc');

      // Quét toàn bộ vế VI
      for (const vf of viFields) {
        const html = vf.html;

        // L5: Ảnh nội tuyến & liên kết nội bộ trong HTML
        if (html.includes('<img')) {
          const $imgDom = cheerio.load(`<div id="__i">${html}</div>`, { xmlMode: false });
          $imgDom('#__i img').each((_, el) => {
            checkImgSrc($imgDom(el).attr('src') || '', vf.field);
            for (const attr of ['alt', 'data-alt']) {
              const av = norm($imgDom(el).attr(attr) || '');
              if (av.length > 20 && !VN_DIACRITICS_RE.test(av) && /\b(the|and|with|from|shows|graph|diagram|figure|table|this|that)\b/i.test(av)) {
                pushCap(L4.ariaAltEnglish, { loc, field: `${vf.field}[${attr}]`, sample: av.slice(0, 100) });
              }
            }
          });
        }
        if (html.includes('<a ')) {
          const $aDom = cheerio.load(`<div id="__a">${html}</div>`, { xmlMode: false });
          $aDom('#__a a').each((_, el) => {
            const href = ($aDom(el).attr('href') || '').trim();
            const aria = norm($aDom(el).attr('aria-label') || '');
            if (aria.length > 8 && !VN_DIACRITICS_RE.test(aria) && /\b(return|jump|go to|link|figure|table|section|chapter|solution|problem|question)\b/i.test(aria)) {
              pushCap(L4.ariaAltEnglish, { loc, field: `${vf.field}[aria-label]`, sample: aria.slice(0, 100) });
            }
            if (!href || /^(https?:|mailto:|tel:|javascript:)/i.test(href)) return;
            if (href.startsWith('./chapter-')) {
              pushCap(L5.brokenInternalLinks, { loc, field: vf.field, href, reason: 'Còn sót ./chapter-N/ cũ' });
            } else if (href.startsWith('#')) {
              const targetId = href.slice(1);
              const ids = pageBlockIds.get(path.basename(rel, '.json'));
              if (targetId && ids && !ids.has(targetId) && !ids.has(`${targetId}-vn`)) {
                pushCap(L5.brokenInternalLinks, { loc, field: vf.field, href, reason: 'Hỏng neo nội trang' });
              }
            } else {
              const [targetPart, hashPart] = href.split('#');
              const slugTarget = path.basename(targetPart.replace(/\.html$/i, ''));
              if (slugTarget && !validPageSlugs.has(slugTarget) && !targetPart.startsWith('/books/')) {
                pushCap(L5.brokenInternalLinks, { loc, field: vf.field, href, reason: 'Trang đích không tồn tại' });
              } else if (hashPart && validPageSlugs.has(slugTarget)) {
                const ids = pageBlockIds.get(slugTarget);
                if (ids && !ids.has(hashPart) && !ids.has(`${hashPart}-vn`)) {
                  pushCap(L5.brokenInternalLinks, { loc, field: vf.field, href, reason: 'Hỏng neo trên trang đích' });
                }
              }
            }
          });
        }

        // L3: Kiểm tra MathML trên vế VI
        if (html.includes('<mjx-container')) pushCap(L3.mathMjxContainer, { loc, field: vf.field });
        if (html.includes('<annotation-xml')) pushCap(L3.mathAnnotationXml, { loc, field: vf.field });
        if (/___MATH_PLACEHOLDER_/i.test(html)) pushCap(L3.mathPlaceholderLeaks, { loc, field: vf.field });
        if (/<\/math>\s*([.,;])\s*\1+/.test(html)) pushCap(L3.mathDoubledPunct, { loc, field: vf.field });

        if (html.includes('<math')) {
          const $m = cheerio.load(`<div id="__m">${html}</div>`, { xmlMode: false });
          $m('#__m math').each((_, mathEl) => {
            const $math = $m(mathEl);
            $math.find('mn').each((_, mnEl) => {
              const t = $m(mnEl).text().trim();
              if (/\d+\.\d+/.test(t) && !isVietnameseThousands(t)) pushCap(L3.mathMnDecDots, { loc, field: vf.field, val: t });
            });
            $math.find('mo').each((_, moEl) => {
              if ($m(moEl).text().trim() === '.' && moEl.prev?.name === 'mn' && moEl.next?.name === 'mn') {
                pushCap(L3.mathSplitDecDots, { loc, field: vf.field, val: `${$m(moEl.prev).text()}.${$m(moEl.next).text()}` });
              }
            });
            $math.find('mfrac').each((_, mf) => {
              const kids = $m(mf).children().length;
              if (kids !== 2) pushCap(L3.mathBrokenStructure, { loc, field: vf.field, issue: `<mfrac> có ${kids} con` });
            });
            $math.find('msub, msup').each((_, ms) => {
              if (!$m(ms).text().trim()) pushCap(L3.mathBrokenStructure, { loc, field: vf.field, issue: `<${ms.name}> rỗng` });
            });
            $math.find('mtext, mi').each((_, el) => {
              const t = $m(el).text().trim();
              if (!t || KEEP_MATH_IDENTIFIERS.has(t)) return;
              if (el.name === 'mi' && t.length <= 2) return;
              if (!VN_DIACRITICS_RE.test(t) && /\b(the|and|for|with|from|where|if|then|so|therefore|average|velocity|speed|total|net|initial|final|mass|length|energy|force|pressure|volume|time|distance|height|base|width|cost|price|profit|revenue|rate|percent|liters|miles|hours|days|undefined|constant|demand|supply|elasticity|present|value)\b/i.test(t)) {
                pushCap(L3.mathEnglishWords, { loc, field: vf.field, tag: el.name, val: t.slice(0, 80) });
              }
            });
          });
        }

        // Bỏ thẻ & MathML để kiểm tra văn bản thuần
        const plain = stripTagsKeepText(html);
        if (!plain) continue;

        // L1: Kiểm tra dính liền EN+VI (vd "ImpressionsLượt hiển thị" hoặc "AnswerĐáp án")
        if (/(?<![a-zà-ỹ])[a-z]{4,}[ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/.test(plain)) {
          pushCap(L1.enViConcatenated, { loc, field: vf.field, sample: plain.slice(0, 120) });
        }

        // L3: Ký tự hỏng / ngoại lai / entity vỡ / lặp từ
        if (FOREIGN_GARBAGE_RE.test(plain)) {
          pushCap(L3.encodingOrForeignChars, { loc, field: vf.field, sample: plain.slice(0, 120) });
        }
        if (/\b(hoạt động|được|các|những|tổ chức|đội)\s+\1\b/i.test(plain)) {
          pushCap(L3.doubledWords, { loc, field: vf.field, sample: plain.slice(0, 120) });
        }

        if (isReferencesPage) continue; // Vùng Cấm Dịch: không soi lỗi văn phong/số trên Tài liệu tham khảo

        // L2: Thuật ngữ hệ thống chưa dịch & phiên âm cũ bị cấm
        if (/\b(Figure|Table|Exhibit)\s+\d+/i.test(plain) || /\b(credit:|Attribution:|modification of work by)\b/i.test(plain)) {
          pushCap(L2.systemLabelLeaks, { loc, field: vf.field, sample: plain.slice(0, 120) });
        }
        for (const bad of bannedTerms) {
          const re = new RegExp(`(?<![a-zà-ỹ])${escapeRegex(bad)}(?![a-zà-ỹ])`, 'i');
          if (re.test(plain)) {
            pushCap(L2.prohibitedLegacyTerms, { loc, field: vf.field, term: bad, sample: plain.slice(0, 110) });
          }
        }

        // L3: Số thập phân, hàng nghìn, tiền tệ ($ / đô la), đơn vị, thế kỷ
        for (const d of findEnglishDecimalDotsInProse(plain)) {
          pushCap(L3.proseDecDots, { loc, field: vf.field, val: d, sample: plain.slice(0, 110) });
        }
        for (const k of findEnglishThousandsCommas(plain)) {
          pushCap(L3.proseThousandsCommas, { loc, field: vf.field, val: k, sample: plain.slice(0, 110) });
        }
        if (/\$\s*\d/.test(plain)) {
          pushCap(L3.proseDollarSigns, { loc, field: vf.field, sample: plain.slice(0, 110) });
        }
        if (!args['allow-dola'] && /\b\d[\d.,]*\s+(?:triệu\s+|tỷ\s+|nghìn\s+)?đô la\b/i.test(plain)) {
          pushCap(L3.proseDolaInsteadOfUsd, { loc, field: vf.field, sample: plain.slice(0, 110) });
        }
        if (/\b\d+-kg\b|độ\s*°C|\b\d+\s*ML\b/.test(plain)) {
          pushCap(L3.unitSpacingErrors, { loc, field: vf.field, sample: plain.slice(0, 110) });
        }
        if (/thế kỷ\s+(?:thứ\s+)?\d+/i.test(plain)) {
          pushCap(L3.arabicCenturies, { loc, field: vf.field, sample: plain.slice(0, 110) });
        }

        // L4: Gạch ngang dài (—), Title Case, nhãn ngắn chưa dịch, tên công ty, AI-ese
        if (/—/.test(plain)) {
          pushCap(L4.emDashes, { loc, field: vf.field, sample: plain.slice(0, 110) });
        }
        if (b.type === 'heading' || vf.field.startsWith('headers[')) {
          if (isLikelyTitleCaseHeading(plain)) pushCap(L4.titleCaseHeadings, { loc, field: vf.field, text: plain.slice(0, 120) });
          if (/\([A-Z][a-z]+[\sA-Za-z-]*\)/.test(plain)) pushCap(L4.bracketEnglishInHeadings, { loc, field: vf.field, text: plain.slice(0, 120) });
        }
        if (SHORT_UNTRANSLATED_CELL_RE.test(plain) || /(?:^|\s)\d+(?:st|nd|rd|th)(?=$|[\s.,;:!?)])/.test(plain)) {
          pushCap(L4.shortUntranslatedCells, { loc, field: vf.field, val: plain.slice(0, 100) });
        }
        if (/Công ty\s+(?:cổ phần\s+)?[A-Z][a-zA-Z]+\s+(?:Corporation|Corp\.|Inc\.|Ltd\.|LLC|Company|Co\.)/.test(plain)) {
          pushCap(L4.mistranslatedCompanyNames, { loc, field: vf.field, sample: plain.slice(0, 120) });
        }
        for (const cl of BANNED_AIESE_CLICHES) {
          if (plain.toLowerCase().includes(cl)) pushCap(L4.aiEseCliches, { loc, field: vf.field, cliche: cl, sample: plain.slice(0, 110) });
        }
        const sentences = plain.split(/[.!?]\s+/);
        for (const s of sentences) {
          const wc = s.split(/\s+/).filter(Boolean).length;
          if (wc > 75 && vf.field === 'vi') {
            pushCap(L4.longAiEseSentences, { loc, words: wc, sample: s.slice(0, 130) });
            if (semanticQueue.length < 300) {
              semanticQueue.push({ loc, reason: `Câu dài ${wc} từ`, vi: s.slice(0, 400), en: (b.enClean || '').slice(0, 400) });
            }
          }
        }
      }
    }
  }

  // L5: Kiểm tra kích thước ảnh .vi.webp khớp W×H gốc
  const sharp = loadSharp();
  if (sharp) {
    for (const [base, fp] of seenImgFiles.entries()) {
      if (!base.endsWith('.vi.webp')) continue;
      const stem = base.replace(/\.vi\.webp$/, '');
      const rawCand = ['.jpg', '.jpeg', '.png', '.webp'].map(e => `${stem}${e}`).find(f => fs.existsSync(path.join(rawAssetsDir, f)));
      if (!rawCand) continue;
      try {
        const enMeta = await sharp(path.join(rawAssetsDir, rawCand)).metadata();
        const viMeta = await sharp(fp).metadata();
        if (viMeta.format !== 'webp' || viMeta.width !== enMeta.width || viMeta.height !== enMeta.height) {
          pushCap(L5.imageDimErrors, { file: base, got: `${viMeta.format} ${viMeta.width}x${viMeta.height}`, expected: `webp ${enMeta.width}x${enMeta.height}` });
        }
      } catch (e) {
        pushCap(L5.imageDimErrors, { file: base, error: e.message });
      }
    }
  }

  L4.semanticCriticCandidatesCount = semanticQueue.length;

  // L6: Headless Chrome E2E (nếu bật --chrome)
  if (args.chrome) {
    report.layers.L6_chromeE2E = await runChromeE2E(bookSlug, pageRels, botBase);
  }

  // Tính tổng đếm thực tế (_total) cho từng chỉ mục
  const counts = {};
  for (const [layerKey, layerObj] of Object.entries(report.layers)) {
    if (!layerObj || layerKey === 'L6_chromeE2E') continue;
    counts[layerKey] = {};
    for (const [k, v] of Object.entries(layerObj)) {
      if (Array.isArray(v)) counts[layerKey][k] = v._total || v.length;
    }
  }
  report.counts = counts;

  const outDir = bookDir;
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, 'audit_6_layers_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  if (semanticQueue.length) {
    fs.writeFileSync(path.join(outDir, 'semantic_critic_queue.json'), JSON.stringify(semanticQueue, null, 2), 'utf8');
  }

  console.log('\n================================================================');
  console.log(`🛡️  BÁO CÁO AUDIT 6 TẦNG (v2.1) — ${bookSlug} (${pageRels.length} trang)`);
  console.log('================================================================');
  let grandTotal = 0;
  for (const [lk, cmap] of Object.entries(counts)) {
    const sum = Object.values(cmap).reduce((a, b) => a + b, 0);
    grandTotal += sum;
    console.log(`\n[${lk}] Tổng cờ phát hiện: ${sum}`);
    for (const [k, v] of Object.entries(cmap)) {
      if (v > 0) console.log(`   • ${k.padEnd(28)}: ${v}`);
    }
    if (sum === 0) console.log('   ✅ 0 lỗi');
  }
  if (report.layers.L6_chromeE2E) {
    const c = report.layers.L6_chromeE2E;
    const cErrs = c.jsErrors.length + c.http404s.length + c.brokenImgs.length + c.domDefects.length;
    grandTotal += cErrs;
    console.log(`\n[L6_chromeE2E] Đã kiểm thử ${c.testedPages.length} trang trên Chrome thật: jsErr=${c.jsErrors.length}, 404=${c.http404s.length}, brokenImg=${c.brokenImgs.length}, domDefects=${c.domDefects.length}`);
  }
  console.log('\n----------------------------------------------------------------');
  console.log(`📄 Báo cáo chi tiết: ${reportPath}`);
  console.log(`🏁 TỔNG CỜ TOÀN BỘ 6 TẦNG: ${grandTotal}`);
  console.log('================================================================\n');

  if (args.strict && grandTotal > 0) process.exit(1);
  return report;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.book) {
    console.error('Cách dùng: node audit_book_v2.js --book <slug> [--chrome] [--allow-dola] [--strict]');
    process.exit(1);
  }
  await auditBook(args.book, args);
}

if (require.main === module) main().catch(e => { console.error('❌', e.message); process.exit(1); });
module.exports = { auditBook };
