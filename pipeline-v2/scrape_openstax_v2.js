#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/scrape_openstax_v2.js
 * Bước 1 (Zero-HITL — Đầu vào duy nhất là link sách OpenStax):
 *   1. Tự phân tích URL OpenStax (`openstax.org/books/<slug>/pages/...` hoặc `openstax.org/details/books/<slug>`)
 *   2. Tải cây mục lục `__PRELOADED_STATE__` và sinh `<book>/scrape-plan.json`
 *   3. Cào toàn bộ trang gốc (`01-raw/`), tải 100% hình ảnh cục bộ (`chapter-N/assets/` + `assets/`)
 *   4. Làm sạch DOM (`02-clean/`), GỠ `<mjx-container>` về `<math>` thuần và xóa `<annotation-xml>` ngay tại Bước 1
 *   5. Bọc song ngữ 100% (`04-prep/`) cho cả chương nội dung, EOC, bài tập, phụ lục bằng nhãn động từ `standards/system-terms.json`
 *   6. Chạy Pre-flight Parity Audit (`01-raw` ↔ `02-clean` ↔ `04-prep`) và xuất `<book>/preflight_audit_v2.json`
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/scrape_openstax_v2.js \
 *     --url https://openstax.org/books/calculus-volume-2/pages/preface \
 *     [--book calculus-volume-2] [--concurrency 12] [--chapter 1] [--force-plan] [--skip-preflight]
 */

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, STANDARDS_DIR, resolveBookDir } = require('./paths_v2');
const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));
const axios = require(path.join(REPO_ROOT, 'node_modules/axios'));

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
};

const BLOCK_TAGS = new Set([
  'p', 'div', 'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'figure', 'figcaption', 'section', 'article', 'pre', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6'
]);

const STEM_SHORT_TOKENS = new Set([
  'h', 'he', 'li', 'be', 'b', 'c', 'n', 'o', 'f', 'ne', 'na', 'mg', 'al', 'si', 'p', 's', 'cl', 'ar',
  'k', 'ca', 'fe', 'co', 'ni', 'cu', 'zn', 'mn', 'mo', 'se', 'br', 'kr', 'ag', 'i', 'au', 'hg', 'pb',
  'dna', 'rna', 'mrna', 'trna', 'rrna', 'snrna', 'mirna', 'sirna', 'cdna', 'atp', 'adp', 'amp', 'gtp', 'gdp',
  'nad', 'nadh', 'nadp', 'nadph', 'fad', 'fadh', 'fadh2', 'coa', 'ph', 'poh', 'pi', 'ppi',
  'ml', 'ul', 'dl', 'kl', 'cm', 'mm', 'km', 'nm', 'um', 'pm', 'kg', 'mg', 'ug', 'ng', 'pg',
  'mol', 'mmol', 'umol', 'kj', 'kcal', 'cal', 'atm', 'mmhg', 'kpa', 'pa', 'mv', 'kv', 'hz', 'khz', 'mhz',
  'bp', 'kb', 'mb', 'gb', 'da', 'kda', 'min', 'hr', 'hrs', 'sec', 'ms', 'yr', 'yrs', 'mya', 'bya', 'ma', 'ga',
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'ln', 'log', 'exp', 'lim', 'max', 'min', 'det', 'deg', 'rad'
]);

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

function parseOpenStaxUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) throw new Error('Thiếu tham số --url (link sách OpenStax)');
  const u = new URL(cleaned);
  // Hỗ trợ cả /books/<slug>/pages/... và /details/books/<slug>
  const mBooks = u.pathname.match(/\/books\/([^/]+)/i);
  if (!mBooks) {
    throw new Error(`URL không đúng định dạng OpenStax (/books/<slug>/... hoặc /details/books/<slug>): ${cleaned}`);
  }
  const slug = mBooks[1].toLowerCase();
  const isPageUrl = /\/books\/[^/]+\/pages\/[^/]+/i.test(u.pathname);
  const entryPageUrl = isPageUrl ? cleaned : `https://openstax.org/books/${slug}/pages/preface`;
  return { slug, entryPageUrl, originalUrl: cleaned };
}

function loadSystemLabelMap(bookDir) {
  const labelMap = new Map([
    ['figure', 'Hình'],
    ['exhibit', 'Hình'],
    ['table', 'Bảng'],
    ['example', 'Ví dụ'],
    ['solution', 'Lời giải'],
    ['answer:', 'Đáp án:'],
    ['answer', 'Đáp án'],
    ['try it', 'Thử thực hành'],
    ['link to learning', 'Liên kết tới việc học'],
    ['check your understanding', 'Kiểm tra mức độ hiểu bài'],
    ['check your learning', 'Kiểm tra việc học'],
    ['visual connection', 'Kết nối trực quan'],
    ['art connection', 'Kết nối hình ảnh'],
    ['evolution connection', 'Kết nối tiến hóa'],
    ['scientific method connection', 'Kết nối phương pháp khoa học'],
    ['career connection', 'Kết nối nghề nghiệp'],
    ['everyday connection', 'Kết nối đời sống hằng ngày'],
    ['work it out', 'Thực hành giải quyết'],
    ['bring it home', 'Áp dụng thực tế'],
    ['clear it up', 'Làm rõ vấn đề'],
    ['checkpoint', 'Điểm kiểm tra'],
    ['problem-solving strategy', 'Chiến lược giải quyết bài toán'],
    ['significance', 'Ý nghĩa'],
    ['strategy', 'Chiến lược']
  ]);

  let bookDomains = [];
  const ssPath = path.join(bookDir, 'book-style-sheet.json');
  if (fs.existsSync(ssPath)) {
    try {
      const ss = JSON.parse(fs.readFileSync(ssPath, 'utf8'));
      bookDomains = ss.book?.fieldSlugs || [];
      if (ss.customBookSystemTerms) {
        for (const [k, v] of Object.entries(ss.customBookSystemTerms)) {
          if (k && v) labelMap.set(k.toLowerCase().trim(), String(v).trim());
        }
      }
    } catch (_) {}
  }

  const sysPath = path.join(STANDARDS_DIR, 'system-terms.json');
  if (fs.existsSync(sysPath)) {
    try {
      const sys = JSON.parse(fs.readFileSync(sysPath, 'utf8'));
      for (const item of sys.terms || []) {
        const key = String(item.en || '').trim().toLowerCase();
        const val = String(item.vi || '').trim();
        if (!key || !val) continue;
        const itemDomains = Array.isArray(item.domains) ? item.domains : ['global'];
        const applies = itemDomains.includes('global') || bookDomains.length === 0 || itemDomains.some(d => bookDomains.includes(d));
        if (applies && !labelMap.has(key)) {
          labelMap.set(key, val);
        }
      }
    } catch (_) {}
  }

  return labelMap;
}

function isPureFormulaOrUnit(plain) {
  const s = plain.replace(/\s+/g, ' ').trim();
  if (s.length <= 2) return true;
  if (/^[\d\s.,%$+\-–—\/():;'"@#*=<>^~|·×°′″→⇌↔↑↓ΔΣΩωαβγλνμρπ±≤≥≠≈\[\]{}]+$/.test(s)) return true;
  const stripped = s
    .replace(/\((s|l|g|aq)\)/gi, ' ')
    .replace(/\b(kJ|J|cal|kcal|mol|mmol|atm|mmHg|kPa|Pa|mL|uL|L|cm|mm|km|nm|um|pm|kg|mg|ug|ng|pg|pH|pOH|mV|Hz|kHz|MHz|bp|kb|Mb|Gb|Da|kDa|min|hr|hrs|sec|yr|yrs|mya|bya|DNA|RNA|mRNA|tRNA|rRNA|ATP|ADP|AMP|GTP|GDP|NAD|NADH|NADP|NADPH|FAD|FADH2)\b/g, ' ')
    .replace(/[A-Z][a-z]?(?=[A-Z0-9(\[\s+\-–—→⇌↔·,.;:\/]|$)/g, (tok) => STEM_SHORT_TOKENS.has(tok.toLowerCase()) ? ' ' : tok);
  const leftoverWords = stripped.match(/[A-Za-z]{2,}/g) || [];
  if (leftoverWords.length === 0) return true;
  if (leftoverWords.every(w => STEM_SHORT_TOKENS.has(w.toLowerCase())) && s.length <= 40) return true;
  return false;
}

function hasTranslatableEnglish(htmlStr) {
  const $tmp = cheerio.load(`<div>${htmlStr}</div>`, null, false);
  $tmp('code, pre, math, mjx-container, [data-type="equation"], [data-type="inline-equation"], script, style').remove();
  const plain = $tmp.text().replace(/\s+/g, ' ').trim();
  if (plain.length < 2) return false;
  const words = plain.match(/[A-Za-z]{2,}/g) || [];
  if (words.length === 0) return false;
  if (isPureFormulaOrUnit(plain)) return false;
  return true;
}

function wrapWholeElement($, el) {
  const $el = $(el);
  const enHtml = $el.html() || '';
  if (!enHtml.trim()) return false;
  const tagName = el.tagName.toLowerCase();
  const attrs = el.attribs || {};
  let attrStr = '';
  for (const [k, v] of Object.entries(attrs)) {
    if (k !== 'class') attrStr += ` ${k}="${String(v).replace(/"/g, '&quot;')}"`;
  }
  const enClass = attrs.class ? `${attrs.class} eng hidden` : 'eng hidden';
  const vnClass = attrs.class ? `${attrs.class} vn visible` : 'vn visible';
  $el.replaceWith(`<${tagName} class="${enClass}"${attrStr}>${enHtml}</${tagName}><${tagName} class="${vnClass}"${attrStr}>${enHtml}</${tagName}>`);
  return true;
}

function wrapInlineRunsSafely($, $container) {
  const children = $container.contents().toArray();
  const outParts = [];
  let run = [];
  let changed = false;

  function flushRun() {
    if (run.length === 0) return;
    const rawHtml = run.map(n => $.html(n)).join('');
    if (hasTranslatableEnglish(rawHtml)) {
      outParts.push(`<span class="eng hidden">${rawHtml}</span><span class="vn visible">${rawHtml}</span>`);
      changed = true;
    } else {
      outParts.push(rawHtml);
    }
    run = [];
  }

  for (const node of children) {
    if (node.type === 'comment') {
      flushRun();
      outParts.push(`<!--${node.data || ''}-->`);
      continue;
    }
    if (node.type === 'text') {
      run.push(node);
      continue;
    }
    if (node.type === 'tag') {
      const tag = node.tagName.toLowerCase();
      const $n = $(node);
      if (
        BLOCK_TAGS.has(tag) ||
        $n.hasClass('eng') ||
        $n.hasClass('vn') ||
        $n.hasClass('os-number') ||
        $n.hasClass('os-divider') ||
        $n.hasClass('problem-letter') ||
        $n.hasClass('answer-letters') ||
        $n.find('.eng, .vn').length > 0
      ) {
        flushRun();
        outParts.push($.html(node));
      } else {
        run.push(node);
      }
    }
  }
  flushRun();
  if (changed) $container.html(outParts.join(''));
  return changed;
}

function prepEocDom($) {
  let modified = false;
  const eocSelectors = [
    'h1, h2, h3, h4, [data-type="document-title"], [data-type="title"]',
    'dt',
    'dd',
    '[data-type="question-stem"]',
    '[data-type="question-answer"]',
    '.os-problem-container p, section.review-questions p, section.conceptual-questions p, section.practice-exercises p',
    '.os-problem-container li'
  ];
  for (const sel of eocSelectors) {
    $(sel).each(function () {
      const el = $(this);
      if (el.hasClass('eng') || el.hasClass('vn')) return;
      if (el.closest('.eng, .vn').length > 0) return;
      if (el.find('.eng, .vn').length > 0) return;
      const clone = el.clone();
      el.addClass('eng hidden');
      clone.removeClass('eng hidden').addClass('vn visible');
      if (clone.attr('id')) clone.attr('id', clone.attr('id') + '-vn');
      el.after(clone);
      modified = true;
    });
  }
  return modified;
}

function prepStandardBilingual(cleanHtml, labelMap) {
  const $ = cheerio.load(cleanHtml);
  if ($('head style').length === 0) {
    $('head').append('\n<style>\n.eng.hidden { display: none; }\n.vn.visible { color: #000; }\n</style>\n');
  }

  const selectors = [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'li', 'blockquote', 'caption', 'figcaption',
    'th', 'td', 'dt', 'dd',
    '[data-type="title"]',
    '[data-type="document-title"]',
    '.os-table-title',
    'span.os-title',
    'span.os-caption',
    '[data-type="question-stimulus"]',
    '[data-type="exercise-stimulus"]',
    '[data-type="question-stem"]',
    '[data-type="question-answer"]',
    '[data-type="answer-content"]',
    '.os-caption-container'
  ];

  selectors.forEach(sel => {
    $(sel).each(function () {
      const $el = $(this);
      if ($el.hasClass('eng') || $el.hasClass('vn')) return;
      if ($el.parents('.eng, .vn').length > 0) return;
      if ($el.find(selectors.join(',')).length > 0) return;
      if (($el.is('td') || $el.is('th') || $el.is('p')) && !hasTranslatableEnglish($el.html() || '')) return;
      wrapWholeElement($, this);
    });
  });

  $('span.os-title-label').each(function () {
    const $el = $(this);
    if ($el.hasClass('eng') || $el.hasClass('vn') || $el.parents('.eng, .vn').length > 0) return;
    const raw = $el.text().trim();
    const mapped = labelMap.get(raw.toLowerCase());
    if (mapped) {
      const needsSpace = /\s$/.test($el.text()) || !/[:.]$/.test(raw);
      const sp = needsSpace ? ' ' : '';
      $el.replaceWith(`<span class="os-title-label eng hidden">${raw}${sp}</span><span class="os-title-label vn visible">${mapped}${sp}</span>`);
    }
  });

  $('a.os-is-link').each(function () {
    const $el = $(this);
    if ($el.hasClass('eng') || $el.hasClass('vn') || $el.parents('.eng, .vn').length > 0) return;
    const raw = $el.text().trim();
    if (/^Access multimedia content$/i.test(raw)) {
      $el.html(`<span class="eng hidden">${raw}</span><span class="vn visible">Truy cập nội dung đa phương tiện</span>`);
    }
  });

  return $;
}

function enhanceRemainingUnwrapped($, isIndex = false) {
  const containerSelectors = [
    '[data-type="question-stimulus"]',
    '[data-type="exercise-stimulus"]',
    '[data-type="question-stem"]',
    '[data-type="question-answer"]',
    '[data-type="answer-content"]',
    '.os-problem-container',
    '.os-solution-container',
    '#main-content p',
    '#main-content td',
    '#main-content th',
    '#main-content li',
    '#main-content blockquote',
    '#main-content span.os-caption',
    '#main-content figcaption',
    '#main-content caption',
    '#main-content .os-table-title',
    '#main-content .os-caption-container',
    '#main-content div.body',
    '#main-content div.os-note-body',
    '#main-content div[data-type="example"]',
    '#main-content div[data-type="solution"]',
    '#main-content div[data-type="problem"]',
    '#main-content section',
    '#main-content h1',
    '#main-content h2',
    '#main-content h3',
    '#main-content h4'
  ];

  for (const sel of containerSelectors) {
    $(sel).each((_, el) => {
      const $el = $(el);
      if ($el.hasClass('eng') || $el.hasClass('vn')) return;
      if ($el.parents('.eng, .vn').length > 0) return;

      const hasComplexChildren = $el.children().toArray().some(c => {
        const tag = c.tagName ? c.tagName.toLowerCase() : '';
        const $c = $(c);
        return (
          BLOCK_TAGS.has(tag) ||
          $c.hasClass('eng') ||
          $c.hasClass('vn') ||
          $c.hasClass('answer-letters') ||
          $c.hasClass('os-number') ||
          $c.hasClass('os-divider') ||
          $c.find('.eng, .vn').length > 0
        );
      });

      if (!hasComplexChildren) {
        if (hasTranslatableEnglish($el.html() || '')) {
          wrapWholeElement($, el);
        }
      } else {
        wrapInlineRunsSafely($, $el);
      }
    });
  }

  if (isIndex) {
    $('span.group-label, span.os-term').each((_, el) => {
      const $el = $(el);
      if ($el.hasClass('eng') || $el.hasClass('vn')) return;
      if ($el.parents('.eng, .vn').length > 0) return;
      if (/[a-zA-Z]{2,}/.test($el.text())) wrapWholeElement($, el);
    });
  }
}

async function fetchBookTree(entryPageUrl, fallbackSlug) {
  const tryUrls = [entryPageUrl];
  if (!entryPageUrl.endsWith('/pages/1-introduction')) {
    tryUrls.push(`https://openstax.org/books/${fallbackSlug}/pages/1-introduction`);
  }

  let html = '';
  let resolvedUrl = entryPageUrl;
  let lastErr = null;
  for (const u of tryUrls) {
    try {
      const res = await axios.get(u, { headers: HEADERS, timeout: 45000, maxRedirects: 5 });
      if (typeof res.data === 'string' && res.data.includes('__PRELOADED_STATE__')) {
        html = res.data;
        resolvedUrl = u;
        break;
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (!html) {
    throw new Error(`Không lấy được __PRELOADED_STATE__ từ OpenStax (${tryUrls.join(' | ')}): ${lastErr?.message || 'HTTP error'}`);
  }

  const idx = html.indexOf('__PRELOADED_STATE__');
  const start = html.indexOf('{', idx);
  const endScript = html.indexOf('</script>', start);
  let jsonStr = html.slice(start, endScript).trim();
  if (jsonStr.endsWith(';')) jsonStr = jsonStr.slice(0, -1);

  const data = JSON.parse(jsonStr);
  const book = data.content?.book || {};
  if (!book.tree || !Array.isArray(book.tree.contents)) {
    throw new Error('Không tìm thấy cấu trúc book.tree.contents trong __PRELOADED_STATE__');
  }

  const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const chaptersSummary = [];
  const chaptersMap = {};
  const allPages = [];

  function collectLeafPages(node, list) {
    if (node.slug && (!node.contents || node.contents.length === 0)) {
      list.push({ title: strip(node.title), rawTitle: node.title, slug: node.slug });
      return;
    }
    if (Array.isArray(node.contents)) {
      node.contents.forEach(ch => collectLeafPages(ch, list));
    }
  }

  function extractChapters(node) {
    const t = strip(node.title);
    const children = Array.isArray(node.contents) ? node.contents : [];
    const hasNestedChapters = children.some(c => Array.isArray(c.contents) && c.contents.length > 0 && c.contents.some(gc => !gc.contents || gc.contents.length === 0));
    const looksLikeUnit = hasNestedChapters && children.every(c => Array.isArray(c.contents) && c.contents.length > 0);
    if (looksLikeUnit) {
      children.forEach(extractChapters);
      return;
    }
    const subPages = [];
    collectLeafPages(node, subPages);
    const chIdx = chaptersSummary.length;
    const chKey = `chapter-${chIdx}`;
    chaptersSummary.push({
      index: chIdx,
      chapterKey: chKey,
      title: node.title,
      cleanTitle: t,
      slug: node.slug || subPages[0]?.slug || chKey,
      pageCount: subPages.length,
      pages: subPages
    });
    chaptersMap[chKey] = subPages;
    subPages.forEach(p => allPages.push({ title: p.title, slug: p.slug, chapterIndex: chIdx, chapterKey: chKey, chapterTitle: t }));
  }

  book.tree.contents.forEach(extractChapters);

  return {
    book: {
      title: strip(book.title) || fallbackSlug,
      slug: book.slug || fallbackSlug,
      sourceUrl: resolvedUrl
    },
    generatedAt: new Date().toISOString(),
    totalChapters: chaptersSummary.length,
    totalPages: allPages.length,
    chapters: chaptersSummary,
    chaptersMap,
    allPages
  };
}

async function downloadAsset(imgUrl, destPath) {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) return true;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await axios.get(imgUrl, { headers: HEADERS, responseType: 'arraybuffer', timeout: 30000 });
      const buf = Buffer.from(res.data);
      if (buf.length > 0) {
        fs.writeFileSync(destPath, buf);
        return true;
      }
    } catch (_) {
      if (attempt < 3) await new Promise(r => setTimeout(r, 800 * attempt));
    }
  }
  return false;
}

async function scrapePage(bookSlug, bookDir, p, chapterFolder, labelMap) {
  const rawDir = path.join(bookDir, chapterFolder, '01-raw');
  const cleanDir = path.join(bookDir, chapterFolder, '02-clean');
  const prepDir = path.join(bookDir, chapterFolder, '04-prep');
  const chapAssetsDir = path.join(bookDir, chapterFolder, 'assets');
  const rootAssetsDir = path.join(bookDir, 'assets');

  [rawDir, cleanDir, prepDir, chapAssetsDir, rootAssetsDir].forEach(d => fs.mkdirSync(d, { recursive: true }));

  const rawFile = path.join(rawDir, `${p.slug}.html`);
  const cleanFile = path.join(cleanDir, `${p.slug}.html`);
  const prepFile = path.join(prepDir, `${p.slug}.html`);

  let html = '';
  if (fs.existsSync(rawFile) && fs.statSync(rawFile).size > 1000) {
    html = fs.readFileSync(rawFile, 'utf8');
  } else {
    const url = `https://openstax.org/books/${bookSlug}/pages/${p.slug}`;
    const res = await axios.get(url, { headers: HEADERS, timeout: 45000 });
    html = res.data;
    fs.writeFileSync(rawFile, html, 'utf8');
  }

  const $ = cheerio.load(html);

  // Tải 100% hình ảnh về cục bộ và chuẩn hóa src -> ../assets/<name>
  const imgPromises = [];
  const failedImages = [];
  $('img').each(function () {
    const src = $(this).attr('src');
    if (!src || src.startsWith('data:')) return;
    let fullUrl = src;
    if (src.startsWith('/')) fullUrl = `https://openstax.org${src}`;
    else if (!src.startsWith('http')) fullUrl = `https://openstax.org/${src}`;

    try {
      const urlObj = new URL(fullUrl);
      let baseName = path.basename(urlObj.pathname);
      if (!baseName.includes('.')) baseName += '.jpg';

      const localAssetPath = path.join(chapAssetsDir, baseName);
      const rootAssetPath = path.join(rootAssetsDir, baseName);

      imgPromises.push(
        downloadAsset(fullUrl, localAssetPath).then((ok) => {
          if (ok && fs.existsSync(localAssetPath)) {
            if (!fs.existsSync(rootAssetPath)) fs.copyFileSync(localAssetPath, rootAssetPath);
          } else {
            failedImages.push({ slug: p.slug, url: fullUrl, baseName });
          }
        })
      );
      $(this).attr('src', `../assets/${baseName}`);
    } catch (_) {}
  });
  await Promise.all(imgPromises);

  // Làm sạch DOM & gỡ <mjx-container> / <annotation-xml> ngay tại 02-clean (Phase 2 v2.1)
  $('script').remove();
  $('.cky-btn-revisit, #onetrust-consent-sdk, .os-feedback').remove();
  $('details.attribution-details, footer.footer-wrapper, .footer-wrapper').remove();
  $('mjx-container').each((_, el) => {
    const $mjx = $(el);
    const $mml = $mjx.find('mjx-assistive-mml math').first();
    if ($mml.length) $mjx.replaceWith($.html($mml));
  });
  $('math annotation-xml, math annotation').remove();

  const cleanHtml = $.html();
  fs.writeFileSync(cleanFile, cleanHtml, 'utf8');

  // Bọc song ngữ 04-prep
  const isEocOrExercise = /key-terms|chapter-summary|summary|review-questions|conceptual-questions|critical-thinking|practice|exercises|problems|solutions|answer-key|references|appendix|^[a-z]-|index/i.test(p.slug);
  const $prep = prepStandardBilingual(cleanHtml, labelMap);
  if (isEocOrExercise) prepEocDom($prep);
  enhanceRemainingUnwrapped($prep, p.slug === 'index');
  fs.writeFileSync(prepFile, $prep.html(), 'utf8');

  return { failedImages };
}

function runPreflightAudit(bookDir, plan) {
  const rootAssetsDir = path.join(bookDir, 'assets');
  const issues = {
    missingFiles: [],
    externalCdnImgs: [],
    missingLocalImgs: [],
    mathParityMismatches: [],
    problemParityMismatches: [],
    mjxContainerLeaks: []
  };

  let pagesChecked = 0;
  let totalMath = 0;
  let totalFigures = 0;
  let totalTables = 0;
  let totalProblems = 0;
  let totalSolutions = 0;

  for (const chKey of Object.keys(plan.chaptersMap)) {
    for (const p of plan.chaptersMap[chKey]) {
      const rawF = path.join(bookDir, chKey, '01-raw', `${p.slug}.html`);
      const cleanF = path.join(bookDir, chKey, '02-clean', `${p.slug}.html`);
      const prepF = path.join(bookDir, chKey, '04-prep', `${p.slug}.html`);
      if (!fs.existsSync(rawF) || !fs.existsSync(cleanF) || !fs.existsSync(prepF)) {
        issues.missingFiles.push({ chKey, slug: p.slug });
        continue;
      }
      pagesChecked++;
      const $clean = cheerio.load(fs.readFileSync(cleanF, 'utf8'));
      const $prep = cheerio.load(fs.readFileSync(prepF, 'utf8'));

      const cleanMath = $clean('math').length;
      const prepEnMath = $prep('.eng math').length;
      const prepVnMath = $prep('.vn math').length;
      const prepAllMath = $prep('math').length;
      totalMath += cleanMath;
      totalFigures += $clean('figure, .os-figure').length;
      totalTables += $clean('table').length;
      totalProblems += $clean('.os-problem-container').length;
      totalSolutions += $clean('.os-solution-container').length;

      if (cleanMath > 0 && prepAllMath < cleanMath) {
        issues.mathParityMismatches.push({ chKey, slug: p.slug, cleanMath, prepAllMath, prepEnMath, prepVnMath });
      }
      if ($prep('mjx-container').length > 0 || $prep('math annotation-xml').length > 0) {
        issues.mjxContainerLeaks.push({ chKey, slug: p.slug, mjx: $prep('mjx-container').length, ann: $prep('math annotation-xml').length });
      }
      const cleanProb = $clean('.os-problem-container').length;
      const prepProb = $prep('.os-problem-container').length;
      if (cleanProb > 0 && prepProb < cleanProb) {
        issues.problemParityMismatches.push({ chKey, slug: p.slug, cleanProb, prepProb });
      }

      $prep('img').each((_, img) => {
        const src = $prep(img).attr('src') || '';
        if (!src || src.startsWith('data:')) return;
        if (/^https?:\/\//i.test(src)) {
          issues.externalCdnImgs.push({ chKey, slug: p.slug, src });
        } else {
          const base = path.basename(src);
          const localP = path.join(bookDir, chKey, 'assets', base);
          const rootP = path.join(rootAssetsDir, base);
          const ok = (fs.existsSync(localP) && fs.statSync(localP).size > 0) || (fs.existsSync(rootP) && fs.statSync(rootP).size > 0);
          if (!ok) issues.missingLocalImgs.push({ chKey, slug: p.slug, src });
        }
      });
    }
  }

  const passed =
    issues.missingFiles.length === 0 &&
    issues.externalCdnImgs.length === 0 &&
    issues.missingLocalImgs.length === 0 &&
    issues.mathParityMismatches.length === 0 &&
    issues.problemParityMismatches.length === 0 &&
    issues.mjxContainerLeaks.length === 0;

  const report = {
    bookSlug: plan.book.slug,
    auditedAt: new Date().toISOString(),
    passed,
    stats: { pagesChecked, totalPlanned: plan.totalPages, totalMath, totalFigures, totalTables, totalProblems, totalSolutions },
    issueCounts: Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, v.length])),
    issues
  };

  const outPath = path.join(bookDir, 'preflight_audit_v2.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  return { report, outPath };
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.url && !args.book) {
    console.error('Cách dùng: node scrape_openstax_v2.js --url https://openstax.org/books/<slug>/pages/preface [--book <slug>] [--books-root <dir>] [--concurrency 12] [--chapter <N>] [--force-plan] [--skip-preflight]');
    process.exit(1);
  }

  let parsedUrl = null;
  if (args.url) parsedUrl = parseOpenStaxUrl(args.url);
  const bookSlug = String(args.book || parsedUrl.slug).toLowerCase();
  const bookDir = resolveBookDir(bookSlug, args['books-root']);
  fs.mkdirSync(bookDir, { recursive: true });

  const planPath = path.join(bookDir, 'scrape-plan.json');
  let plan = null;
  if (fs.existsSync(planPath) && !args['force-plan']) {
    plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    console.log(`📋 Dùng scrape-plan.json hiện có (${plan.totalChapters} chương/phân mục, ${plan.totalPages} trang).`);
  } else {
    const entryUrl = parsedUrl ? parsedUrl.entryPageUrl : `https://openstax.org/books/${bookSlug}/pages/preface`;
    console.log(`🌐 Đang tải cây mục lục OpenStax từ: ${entryUrl}...`);
    plan = await fetchBookTree(entryUrl, bookSlug);
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');
    console.log(`💾 Đã lưu scrape-plan.json: ${plan.book.title} (${plan.totalChapters} phân mục, ${plan.totalPages} trang).`);
  }

  const labelMap = loadSystemLabelMap(bookDir);
  const targetCh = args.chapter !== undefined ? parseInt(args.chapter, 10) : null;
  const concurrency = Math.max(1, parseInt(args.concurrency || '12', 10));

  const allItems = [];
  for (const chKey of Object.keys(plan.chaptersMap)) {
    if (targetCh !== null && chKey !== `chapter-${targetCh}`) continue;
    for (const p of plan.chaptersMap[chKey]) allItems.push({ p, chKey });
  }

  console.log(`\n======================================================`);
  console.log(`📥 SCRAPE OPENSTAX v2.1: ${plan.book.title} (${bookSlug})`);
  console.log(`   Thư mục sách : ${bookDir}`);
  console.log(`   Phạm vi      : ${targetCh !== null ? `chapter-${targetCh}` : `TOÀN BỘ ${plan.totalChapters} phân mục`} (${allItems.length} trang)`);
  console.log(`   Nhãn hệ thống: ${labelMap.size} nhãn từ standards/system-terms.json`);
  console.log(`======================================================\n`);

  let currentIndex = 0, completedCount = 0, failedCount = 0;
  const allFailedImgs = [];

  async function worker() {
    while (currentIndex < allItems.length) {
      const idx = currentIndex++;
      const { p, chKey } = allItems[idx];
      try {
        const { failedImages } = await scrapePage(bookSlug, bookDir, p, chKey, labelMap);
        if (failedImages.length) allFailedImgs.push(...failedImages);
        completedCount++;
        if (completedCount % 30 === 0 || completedCount === allItems.length) {
          console.log(`✅ [${completedCount}/${allItems.length}] (${chKey}) ${p.slug}`);
        }
      } catch (e) {
        try {
          await new Promise(r => setTimeout(r, 2500));
          const { failedImages } = await scrapePage(bookSlug, bookDir, p, chKey, labelMap);
          if (failedImages.length) allFailedImgs.push(...failedImages);
          completedCount++;
          console.log(`✅ [Retry OK] (${chKey}) ${p.slug}`);
        } catch (retryErr) {
          failedCount++;
          console.error(`❌ [Failed] (${chKey}) ${p.slug}: ${retryErr.message}`);
        }
      }
      await new Promise(r => setTimeout(r, 40));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const rootAssetsCount = fs.existsSync(path.join(bookDir, 'assets'))
    ? fs.readdirSync(path.join(bookDir, 'assets')).filter(f => !f.startsWith('.')).length
    : 0;
  console.log(`\n📦 Hoàn tất cào & tiền xử lý 04-prep: ${completedCount}/${allItems.length} trang (${failedCount} lỗi trang, ${allFailedImgs.length} lỗi tải ảnh).`);
  console.log(`🖼️  Kho ảnh cục bộ (${path.join(bookDir, 'assets')}): ${rootAssetsCount} tệp.`);

  if (!args['skip-preflight'] && targetCh === null) {
    const { report, outPath } = runPreflightAudit(bookDir, plan);
    console.log(`\n🔍 PRE-FLIGHT PARITY AUDIT: ${report.passed ? '✅ ĐẠT (ZERO LEAK)' : '⚠️ CÓ LỖI CẦN XỬ LÝ'}`);
    console.log(`   - Trang: ${report.stats.pagesChecked}/${report.stats.totalPlanned} | <math>: ${report.stats.totalMath} | Hình: ${report.stats.totalFigures} | Bảng: ${report.stats.totalTables} | Bài tập: ${report.stats.totalProblems}`);
    console.log(`   - Issue counts:`, JSON.stringify(report.issueCounts));
    console.log(`   - Báo cáo chi tiết: ${outPath}`);
    if (!report.passed) process.exit(1);
  }
  if (failedCount > 0) process.exit(1);
}

if (require.main === module) {
  main().catch(err => {
    console.error('Fatal:', err.message || err);
    process.exit(1);
  });
}

module.exports = { parseOpenStaxUrl, fetchBookTree, prepStandardBilingual, prepEocDom, enhanceRemainingUnwrapped, runPreflightAudit };

