#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/build_bot_v2.js
 * Bước 6 (Zero-HITL — Di động 100%): Biên dịch sách đã dịch sang Clean JSON cho web BỘT (`bot-web/`).
 *
 * Tính năng v2.1:
 *   - Hoạt động độc lập ngay trong repo `translate-agents` (mặc định xuất vào `bot-web/`, hoặc `--out <dir>`).
 *   - Hỗ trợ trực tiếp sách Giai đoạn 2 (`books/<slug>/chapter-N/05-translated/*.html` + `scrape-plan.json`
 *     + `book-style-sheet.json`) KHÔNG CẦN bước trung gian `.html/` hay sửa mã nguồn catalog thủ công.
 *   - Tương thích ngược 100% với cấu trúc `.html/` và `book-reader/book-pages.js` của Giai đoạn 1.
 *   - Tích hợp toàn bộ bản vá v2.1: gỡ `<mjx-container>`, xóa `<annotation-xml>`, viết lại URL ảnh nội tuyến
 *     trong `tableHtml*`/`bodyHtml*`/`listHtml*` phân tách EN/VI, và dọn ảnh thừa an toàn.
 *   - Mặc định KHÔNG xuất dữ liệu phản biện (`comments.json`).
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/build_bot_v2.js --book <slug> [--out <bot-dir>] [--books-root <dir>] [--src <html-dir>]
 */

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, PARENT_ROOT, resolveBotDir, resolveBookDir } = require('./paths_v2');
const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));

const MASTER_TITLES_PATH = path.join(__dirname, 'master_chapter_titles.json');
const MASTER_TITLES = fs.existsSync(MASTER_TITLES_PATH)
  ? JSON.parse(fs.readFileSync(MASTER_TITLES_PATH, 'utf8'))
  : {};

const DOMAIN_DEFAULTS = {
  'kinh-doanh': { gradient: 'linear-gradient(135deg, #0f766e 0%, #115e59 100%)', icon: '📈' },
  'khoa-hoc-xa-hoi': { gradient: 'linear-gradient(135deg, #7c2d12 0%, #9a3412 100%)', icon: '👥' },
  'khoa-hoc-tu-nhien': { gradient: 'linear-gradient(135deg, #065f46 0%, #0d9488 100%)', icon: '🔬' },
  'toan-hoc': { gradient: 'linear-gradient(135deg, #1d4ed8 0%, #312e81 100%)', icon: '∫' },
  'khoa-hoc-may-tinh': { gradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', icon: '💻' },
  'nhan-van': { gradient: 'linear-gradient(135deg, #4c1d95 0%, #1e1b4b 100%)', icon: '🏛️' }
};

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

function cleanText(str) {
  if (!str) return '';
  return String(str).replace(/^[*\-•\s]+/, '').replace(/\s+/g, ' ').trim();
}

function cleanHtml(str) {
  if (!str) return '';
  return String(str).replace(/\s+/g, ' ').trim();
}

function parseCsvRow(line) {
  const parts = [];
  let inQuote = false;
  let cur = '';
  for (let j = 0; j < line.length; j++) {
    const c = line[j];
    if (c === '"') {
      if (inQuote && line[j + 1] === '"') { cur += '"'; j++; }
      else inQuote = !inQuote;
    } else if (c === ',' && !inQuote) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  parts.push(cur.trim());
  return parts;
}

function loadExistingBooksCatalog(booksBase) {
  const p = path.join(booksBase, 'books.json');
  if (fs.existsSync(p)) {
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(data)) return data;
    } catch (_) {}
  }
  return [];
}

function buildBookDef(bookSlug, bookDir, existingEntry) {
  const ssPath = path.join(bookDir, 'book-style-sheet.json');
  let ss = null;
  if (fs.existsSync(ssPath)) {
    try { ss = JSON.parse(fs.readFileSync(ssPath, 'utf8')); } catch (_) {}
  }

  const fieldSlug = ss?.book?.fieldSlug || existingEntry?.fieldSlug || 'khoa-hoc-tu-nhien';
  const defVisual = DOMAIN_DEFAULTS[fieldSlug] || DOMAIN_DEFAULTS['khoa-hoc-tu-nhien'];

  if (!ss && !existingEntry) {
    throw new Error(`Không tìm thấy metadata sách "${bookSlug}" trong books.json lẫn ${ssPath}. Hãy chạy init_book_v2.js trước.`);
  }

  return {
    slug: bookSlug,
    status: ss?.book?.status || existingEntry?.status || 'raw_translated',
    titleVi: ss?.book?.titleVi || existingEntry?.titleVi || bookSlug,
    titleEn: ss?.book?.titleEn || existingEntry?.titleEn || bookSlug,
    field: ss?.book?.field || existingEntry?.field || 'Khoa học tự nhiên',
    fieldSlug,
    fields: ss?.book?.fields || existingEntry?.fields || [ss?.book?.field || 'Khoa học tự nhiên'],
    fieldSlugs: ss?.book?.fieldSlugs || existingEntry?.fieldSlugs || [fieldSlug],
    badge: ss?.book?.badge !== undefined ? ss.book.badge : (existingEntry?.badge || 'Mới ra mắt'),
    gradient: ss?.book?.gradient || existingEntry?.gradient || defVisual.gradient,
    icon: ss?.book?.icon || existingEntry?.icon || defVisual.icon,
    openstaxUrl: ss?.book?.openstaxUrl || existingEntry?.openstaxUrl || `https://openstax.org/details/books/${bookSlug}`,
    descriptionVi: ss?.book?.descriptionVi || existingEntry?.descriptionVi || `Giáo trình học thuật OpenStax: ${ss?.book?.titleVi || bookSlug}.`,
    webSitePath: existingEntry?.webSitePath || '',
    authors: ss?.book?.authors || existingEntry?.authors || 'OpenStax - Đại học Rice',
    customChapterTitles: ss?.chapterTitles || {}
  };
}

function hasPhase2TranslatedHtml(bookDir) {
  if (!fs.existsSync(bookDir)) return false;
  const chDirs = fs.readdirSync(bookDir).filter(d => /^chapter-\d+$/.test(d));
  for (const ch of chDirs) {
    const tDir = path.join(bookDir, ch, '05-translated');
    if (fs.existsSync(tDir) && fs.readdirSync(tDir).some(f => f.endsWith('.html'))) {
      return true;
    }
  }
  return false;
}

function resolveBookSource(bookDef, bookDir, args) {
  if (args.src) {
    const abs = path.resolve(args.src);
    if (!fs.existsSync(abs)) throw new Error(`Không tìm thấy thư mục nguồn --src: ${abs}`);
    return { mode: 'compiled-html', srcDir: abs };
  }
  if (hasPhase2TranslatedHtml(bookDir)) {
    return { mode: 'phase2-native', srcDir: bookDir };
  }
  const dotHtml = path.join(bookDir, '.html');
  if (fs.existsSync(dotHtml)) {
    return { mode: 'compiled-html', srcDir: dotHtml };
  }
  if (bookDef.webSitePath) {
    const legacyDir = path.join(PARENT_ROOT, bookDef.webSitePath);
    if (fs.existsSync(legacyDir)) {
      return { mode: 'compiled-html', srcDir: legacyDir };
    }
  }
  if (args['allow-prep'] && fs.existsSync(bookDir)) {
    return { mode: 'phase2-native', srcDir: bookDir };
  }
  throw new Error(`Không tìm thấy nguồn HTML đã dịch cho "${bookDef.slug}" tại ${bookDir}/chapter-*/05-translated/ hoặc ${dotHtml}`);
}

function syncBookAssets(bookDef, bookDir, source, assetsBase) {
  const bookAssetsDir = path.join(assetsBase, bookDef.slug);
  fs.mkdirSync(bookAssetsDir, { recursive: true });

  const copyIfDir = (dir) => {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      fs.cpSync(dir, bookAssetsDir, { recursive: true });
    }
  };

  if (source.mode === 'compiled-html') {
    copyIfDir(path.join(source.srcDir, 'assets'));
    for (const entry of fs.readdirSync(source.srcDir)) {
      copyIfDir(path.join(source.srcDir, entry, 'assets'));
    }
  } else {
    for (const entry of fs.readdirSync(bookDir)) {
      if (/^chapter-\d+$/.test(entry)) {
        copyIfDir(path.join(bookDir, entry, 'assets'));
      }
    }
  }

  // Luôn ưu tiên bản mới nhất từ <bookDir>/assets (gồm ảnh .vi.webp từ Bước 5)
  copyIfDir(path.join(bookDir, 'assets'));

  // Đồng bộ file tải xuống glossary (nếu Bước 2 sinh ra trong <bookDir>/glossary-downloads)
  const localGlossDl = path.join(bookDir, 'glossary-downloads');
  if (fs.existsSync(localGlossDl) && fs.statSync(localGlossDl).isDirectory()) {
    const targetGlossDl = path.join(assetsBase, 'glossary-downloads', bookDef.slug);
    fs.mkdirSync(targetGlossDl, { recursive: true });
    fs.cpSync(localGlossDl, targetGlossDl, { recursive: true });
  }

  const count = fs.readdirSync(bookAssetsDir).length;
  console.log(`[Assets] ${bookDef.slug}: Đã đồng bộ ${count} tệp ảnh vào ${bookAssetsDir}`);
}

function syncBookGlossary(bookDef, bookDir, source, booksBase) {
  const bookDataDir = path.join(booksBase, bookDef.slug);
  fs.mkdirSync(bookDataDir, { recursive: true });

  const items = [];
  const csvCandidates = [
    path.join(bookDir, 'glossary.csv'),
    path.join(source.srcDir, 'glossary.csv')
  ];
  const csvPath = csvCandidates.find(p => fs.existsSync(p));
  const v2JsonPath = path.join(bookDir, 'glossary-v2.json');

  if (csvPath) {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const lines = csvContent.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length > 1) {
      const headerLine = lines[0].replace(/^\uFEFF/, '');
      const headers = parseCsvRow(headerLine).map(h => h.trim().toLowerCase());

      let colEn = headers.findIndex(h => h === 'key' || h.includes('tiếng anh') || h === 'term' || h.includes('(en)') || h === 'en');
      let colVi = headers.findIndex(h => h === 'translation' || h.includes('(vi)') || h === 'vi' || (h.includes('tiếng việt') && !h.includes('giải')));
      let colDescVi = headers.findIndex(h => h === 'desc_vi' || h.includes('giải thích') || h.includes('giải nghĩa'));
      let colDescEn = headers.findIndex(h => h === 'desc_en');
      let colChapter = headers.findIndex(h => h === 'chapter' || h.includes('chương'));

      if (colEn === -1) colEn = 0;
      if (colVi === -1) colVi = 1;

      for (let i = 1; i < lines.length; i++) {
        const parts = parseCsvRow(lines[i]);
        if (parts[colEn]) {
          items.push({
            termEn: cleanText(parts[colEn]),
            termVi: cleanText(parts[colVi] || parts[colEn]),
            descEn: colDescEn !== -1 ? cleanText(parts[colDescEn] || '') : '',
            descVi: colDescVi !== -1 ? cleanText(parts[colDescVi] || '') : '',
            chapter: colChapter !== -1 ? cleanText(parts[colChapter] || '') : ''
          });
        }
      }
    }
  } else if (fs.existsSync(v2JsonPath)) {
    const raw = JSON.parse(fs.readFileSync(v2JsonPath, 'utf8'));
    for (const t of Array.isArray(raw) ? raw : (raw.terms || [])) {
      if (t.termEn) {
        items.push({
          termEn: cleanText(t.termEn),
          termVi: cleanText(t.termVi || t.termEn),
          descEn: cleanText(t.descEn || ''),
          descVi: cleanText(t.descVi || ''),
          chapter: cleanText(t.chapter || '')
        });
      }
    }
  }

  fs.writeFileSync(path.join(bookDataDir, 'glossary.json'), JSON.stringify(items, null, 2));
  console.log(`[Glossary] ${bookDef.slug}: Đã lưu ${items.length} thuật ngữ vào glossary.json`);
}

function extractViHeadingFromHtml(htmlFile) {
  if (!fs.existsSync(htmlFile)) return '';
  try {
    const $ = cheerio.load(fs.readFileSync(htmlFile, 'utf8'));
    const viTitle = cleanText($('h1.vn, .os-title.vn, h2.vn, h3.vn, [data-type="document-title"].vn, .title.vn').first().text());
    if (viTitle) return viTitle;
    return cleanText($('h1, h2, title').first().text());
  } catch (_) {
    return '';
  }
}

function getBookToc(bookDef, bookDir, source, booksBase, allowPrep) {
  const cleanToc = [];
  const seenSlugs = new Set();
  const chapterTitlesFromPages = {};

  if (source.mode === 'phase2-native') {
    const planPath = path.join(bookDir, 'scrape-plan.json');
    let entries = [];
    if (fs.existsSync(planPath)) {
      const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
      for (const ch of plan.chapters || []) {
        const chKey = ch.chapterKey || `chapter-${ch.index}`;
        const pages = ch.pages || (plan.chaptersMap ? plan.chaptersMap[chKey] : []) || [];
        for (const p of pages) {
          entries.push({ chapter: chKey, slug: p.slug, planTitle: p.title || '', planChTitle: ch.cleanTitle || '' });
        }
      }
    } else {
      const chDirs = fs.readdirSync(bookDir)
        .filter(d => /^chapter-\d+$/.test(d))
        .sort((a, b) => parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10));
      for (const ch of chDirs) {
        const tDir = path.join(bookDir, ch, '05-translated');
        const pDir = path.join(bookDir, ch, '04-prep');
        const scanDir = fs.existsSync(tDir) ? tDir : (allowPrep && fs.existsSync(pDir) ? pDir : null);
        if (!scanDir) continue;
        for (const f of fs.readdirSync(scanDir).filter(x => x.endsWith('.html')).sort()) {
          entries.push({ chapter: ch, slug: f.replace(/\.html$/, ''), planTitle: '', planChTitle: '' });
        }
      }
    }

    for (const ent of entries) {
      let { chapter, slug } = ent;
      if (slug === 'index') continue; // Quy tắc biên tập file 03: bỏ Index cuối sách

      let htmlFile = path.join(bookDir, chapter, '05-translated', `${slug}.html`);
      if (!fs.existsSync(htmlFile) && allowPrep) {
        htmlFile = path.join(bookDir, chapter, '04-prep', `${slug}.html`);
      }
      if (!fs.existsSync(htmlFile)) continue;

      if (seenSlugs.has(slug)) slug = `${chapter}-${slug}`;
      seenSlugs.add(slug);

      const viHeading = extractViHeadingFromHtml(htmlFile);
      const title = viHeading || ent.planTitle || slug;

      if (!chapterTitlesFromPages[chapter] && (/introduction|preface/i.test(slug) || !chapterTitlesFromPages[chapter])) {
        if (viHeading && !/^(Giới thiệu|Introduction)$/i.test(viHeading)) {
          chapterTitlesFromPages[chapter] = viHeading;
        }
      }

      cleanToc.push({
        title,
        chapter,
        slug,
        path: `/${chapter}/${slug}.html`,
        _absHtmlPath: htmlFile
      });
    }
  } else {
    const bPath = source.srcDir;
    const bpPath = path.join(bPath, 'book-reader', 'book-pages.js');
    let pages = [];
    let titles = {};

    if (fs.existsSync(bpPath)) {
      const code = fs.readFileSync(bpPath, 'utf8');
      const pMatch = code.match(/window\.BOOK_PAGES\s*=\s*(\[[^\]]+\])/);
      const tMatch = code.match(/window\.SECTION_TITLES\s*=\s*(\{[\s\S]+?\});/);
      const cMatch = code.match(/window\.CHAPTER_TITLES\s*=\s*(\{[\s\S]+?\});/);
      if (pMatch) { try { pages = eval('(' + pMatch[1] + ')'); } catch (_) {} }
      if (tMatch) { try { titles = eval('(' + tMatch[1] + ')'); } catch (_) {} }
      if (cMatch) { try { Object.assign(chapterTitlesFromPages, eval('(' + cMatch[1] + ')')); } catch (_) {} }
    }

    if (!pages.length) {
      const dirs = fs.readdirSync(bPath).filter(d => (d.startsWith('chapter-') || d === '_book-level') && fs.statSync(path.join(bPath, d)).isDirectory());
      dirs.sort((a, b) => (parseInt(a.replace(/\D/g, ''), 10) || 0) - (parseInt(b.replace(/\D/g, ''), 10) || 0));
      for (const d of dirs) {
        const files = fs.readdirSync(path.join(bPath, d)).filter(f => f.endsWith('.html'));
        for (const f of files) pages.push(`/${d}/${f}`);
      }
    }

    for (const pagePath of pages) {
      const parts = pagePath.split('/').filter(Boolean);
      let chapter = parts[0] || 'chapter-1';
      const file = parts[1] || '';
      let slug = file.replace('.html', '') || chapter;

      if (file === 'index.html' || slug === 'index') continue;
      if (slug === 'preface' && chapter === '_book-level') chapter = 'chapter-0';
      if (seenSlugs.has(slug)) slug = `${chapter}-${slug}`;
      seenSlugs.add(slug);

      const htmlFile = path.join(bPath, pagePath);
      let title = titles[pagePath] || '';
      if (!title || !/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(title)) {
        const viTitle = extractViHeadingFromHtml(htmlFile);
        if (viTitle) title = viTitle;
      }
      if (!title) title = slug;

      cleanToc.push({
        title,
        chapter,
        slug,
        path: pagePath,
        _absHtmlPath: htmlFile
      });
    }
  }

  const publicToc = cleanToc.map(({ _absHtmlPath, ...rest }) => rest);
  const bookDataDir = path.join(booksBase, bookDef.slug);
  fs.mkdirSync(bookDataDir, { recursive: true });
  fs.writeFileSync(path.join(bookDataDir, 'toc.json'), JSON.stringify(publicToc, null, 2));
  console.log(`[TOC] ${bookDef.slug}: Đã lưu ${publicToc.length} mục vào toc.json`);
  return { cleanToc, chapterTitlesFromPages };
}

function buildChaptersTree(toc, bookDef, chapterTitlesFromPages = {}) {
  const chapterMap = new Map();
  toc.forEach(item => {
    if (!chapterMap.has(item.chapter)) chapterMap.set(item.chapter, []);
    chapterMap.get(item.chapter).push(item);
  });

  const masterBookTitles = { ...(MASTER_TITLES[bookDef.slug] || {}), ...(bookDef.customChapterTitles || {}) };

  function getChapterSortRank(chId) {
    if (chId === 'chapter-0' || chId === 'chapter-preface' || chId === 'preface') return 0;
    if (chId === '_book-level') return 9999;
    if (chId.startsWith('chapter-appendix') || chId.includes('appendix')) return 9998;
    const m = chId.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 5000;
  }

  const sortedChapterIds = Array.from(chapterMap.keys()).sort((a, b) => getChapterSortRank(a) - getChapterSortRank(b));
  const chapters = [];
  for (const chId of sortedChapterIds) {
    const sections = chapterMap.get(chId);
    let num = chId.replace('chapter-', '');
    if (chId === 'chapter-0' || chId === 'chapter-preface') num = 0;
    else if (chId === '_book-level' || chId === 'chapter-appendix' || chId.includes('appendix')) num = 'PL';
    else num = isNaN(parseInt(num, 10)) ? num : parseInt(num, 10);

    let title = masterBookTitles[num] || masterBookTitles[chId] || chapterTitlesFromPages[num] || chapterTitlesFromPages[chId] || '';
    if (!title) {
      if (num === 0 || chId === 'chapter-0') title = 'Lời nói đầu';
      else if (num === 'PL' || chId === '_book-level') title = 'Phụ lục & Tra cứu';
      else title = `Chương ${num}`;
    }
    chapters.push({ id: chId, num, title, sectionsCount: sections.length });
  }
  return chapters;
}

function parseSection(filePath, bookSlug, botBase, assetsBase) {
  const html = fs.readFileSync(filePath, 'utf-8');
  const $ = cheerio.load(html);
  $('script, style, link').remove();
  $('details.attribution-details, details.attribution, .attribution-details, .attribution-content, .attribution, footer, .footer-wrapper, [data-testid="banner"]').remove();

  // [v2.1 Hardening] Gỡ <mjx-container> thừa về <math> chuẩn & strip <annotation-xml>
  $('mjx-container').each((_, el) => {
    const $mjx = $(el);
    const $mml = $mjx.find('mjx-assistive-mml math').first();
    if ($mml.length) $mjx.replaceWith($.html($mml));
  });
  $('math annotation-xml, math annotation').remove();

  const blocks = [];

  function rewriteImgNodesInDom($dom, mode) {
    $dom('img').each((_, imgEl) => {
      const $img = $dom(imgEl);
      const rawImgSrc = $img.attr('src') || '';
      if (rawImgSrc && !/^https?:\/\//i.test(rawImgSrc) && !rawImgSrc.startsWith(`assets/${bookSlug}/`)) {
        let cleanImgName = path.basename(rawImgSrc);
        const effMode = (mode === 'bilingual')
          ? ($img.closest('.eng, .hidden, .col-en, .sub-en, .cell-en').length > 0 ? 'en' : 'vi')
          : mode;
        if (effMode === 'en' && cleanImgName.endsWith('.vi.webp')) {
          const origAttr = $img.attr('data-original-src') || '';
          const origBase = path.basename(origAttr);
          if (origBase && fs.existsSync(path.join(assetsBase, bookSlug, origBase))) {
            cleanImgName = origBase;
          }
        } else if (effMode !== 'en' && !cleanImgName.endsWith('.vi.webp')) {
          const stem = cleanImgName.replace(/\.(png|jpg|jpeg|webp)$/i, '');
          if (fs.existsSync(path.join(assetsBase, bookSlug, `${stem}.vi.webp`))) {
            cleanImgName = `${stem}.vi.webp`;
          }
        }
        let resolvedSrc = `assets/${bookSlug}/${cleanImgName}`;
        if (!fs.existsSync(path.join(botBase, resolvedSrc))) {
          const webpFallback = cleanImgName.replace(/\.(png|jpg|jpeg|webp)$/i, '.webp');
          if (fs.existsSync(path.join(assetsBase, bookSlug, webpFallback))) {
            resolvedSrc = `assets/${bookSlug}/${webpFallback}`;
          } else if (fs.existsSync(path.join(assetsBase, cleanImgName))) {
            resolvedSrc = `assets/${cleanImgName}`;
          }
        }
        $img.attr('src', resolvedSrc);
      }
      const $parentBtn = $img.parent('button.image-button-wrapper');
      if ($parentBtn.length) {
        $img.attr('style', 'max-width:100%;height:auto;display:block;margin:0.75rem auto;');
        $parentBtn.replaceWith($img);
      }
    });
  }

  function resolveFigureImgSrc(rawSrc) {
    if (!rawSrc) return '';
    const cleanName = path.basename(rawSrc);
    let imgSrc = rawSrc.includes('translated/')
      ? `assets/${bookSlug}/translated/${cleanName}`
      : `assets/${bookSlug}/${cleanName}`;

    if (!cleanName.endsWith('.vi.webp') && !rawSrc.includes('translated/')) {
      const viStem = cleanName.replace(/\.(png|jpg|jpeg|webp)$/i, '');
      if (fs.existsSync(path.join(assetsBase, bookSlug, `${viStem}.vi.webp`))) {
        imgSrc = `assets/${bookSlug}/${viStem}.vi.webp`;
      }
    }

    if (!fs.existsSync(path.join(botBase, imgSrc))) {
      const rootPath = path.join(assetsBase, cleanName);
      if (fs.existsSync(rootPath)) {
        imgSrc = `assets/${cleanName}`;
      } else {
        const webpName = cleanName.replace(/\.(png|jpg|jpeg)$/, '.webp').replace('.vi.webp', '.webp');
        if (fs.existsSync(path.join(assetsBase, bookSlug, webpName))) imgSrc = `assets/${bookSlug}/${webpName}`;
        else if (fs.existsSync(path.join(assetsBase, webpName))) imgSrc = `assets/${webpName}`;
      }
    }
    return imgSrc;
  }

  function rewriteInlineImgUrls(htmlStr, mode = 'vi') {
    if (!htmlStr || !htmlStr.includes('<img')) return htmlStr;
    const $frag = cheerio.load(htmlStr, null, false);
    rewriteImgNodesInDom($frag, mode);
    return $frag.html();
  }

  function extractDualText($el) {
    let en = '';
    let vi = '';
    if ($el.hasClass('eng')) {
      en = $el.html() || '';
      const $vn = $el.next('.vn');
      if ($vn.length) vi = $vn.html() || '';
    } else if ($el.hasClass('vn')) {
      vi = $el.html() || '';
      const $eng = $el.prev('.eng');
      if ($eng.length) en = $eng.html() || '';
    } else {
      const $eng = $el.find('.eng').first();
      const $vn = $el.find('.vn').first();
      en = $eng.length ? $eng.html() : $el.html();
      vi = $vn.length ? $vn.html() : '';
    }
    return {
      en: rewriteInlineImgUrls((en || '').trim(), 'en'),
      vi: rewriteInlineImgUrls((vi || '').trim(), 'vi'),
      enClean: cleanText(cheerio.load(en || '').text()),
      viClean: cleanText(cheerio.load(vi || '').text())
    };
  }

  const processedEls = new Set();

  function processElement(el) {
    if (processedEls.has(el)) return;
    const $el = $(el);

    if ($el.is('div[data-type="question-solution"], div[data-type="solution"]')) {
      processedEls.add(el);
      $el.find('[data-type="solution-part"], .os-solution-container, p, .os-table, table, .os-figure, figure').each((_, d) => processedEls.add(d));
      const solId = $el.attr('id') || `sol-${blocks.length + 1}`;
      const qNum = cleanText($el.find('> a.os-number, > .os-number').first().text()) || cleanText($el.find('.os-number').first().text());

      const extractSolutionScope = ($scope) => {
        const $conts = $scope.find('> .os-solution-container');
        const $contEng = $conts.filter('.eng').first();
        const $contVn = $conts.filter('.vn').first();
        const $contSingle = $conts.first();

        let enHtml = '', viHtml = '';
        if ($contEng.length || $contVn.length) {
          const letter = cleanText($contEng.find('> .answer-letters').first().text() || $contVn.find('> .answer-letters').first().text());
          const $cE = ($contEng.length ? $contEng : $contVn).clone();
          const $cV = ($contVn.length ? $contVn : $contEng).clone();
          $cE.find('.vn, .visible').remove();
          $cV.find('.eng, .hidden').remove();
          enHtml = ($cE.html() || '').trim();
          viHtml = ($cV.html() || enHtml).trim();
          if (letter && !cleanText($cE.text()).startsWith(letter)) enHtml = `${letter} ${enHtml}`.trim();
          if (letter && !cleanText($cV.text()).startsWith(letter)) viHtml = `${letter} ${viHtml}`.trim();
        } else if ($contSingle.length) {
          const $cE = $contSingle.clone();
          const $cV = $contSingle.clone();
          $cE.find('.vn, .visible').remove();
          $cV.find('.eng, .hidden').remove();
          enHtml = ($cE.html() || '').trim();
          viHtml = ($cV.html() || enHtml).trim();
        } else {
          enHtml = ($scope.find('p.eng').first().html() || '').trim();
          viHtml = ($scope.find('p.vn').first().html() || enHtml).trim();
        }
        const enClean = cleanText(cheerio.load(enHtml || '').text());
        const viClean = cleanText(cheerio.load(viHtml || '').text()) || enClean;
        return {
          enHtml: rewriteInlineImgUrls(enHtml, 'en'),
          viHtml: rewriteInlineImgUrls(viHtml || enHtml, 'vi'),
          enClean,
          viClean
        };
      };

      const $parts = $el.find('[data-type="solution-part"]');
      if ($parts.length > 0) {
        if (qNum) {
          blocks.push({ id: solId, type: 'paragraph', number: qNum, en: `Question ${qNum}.`, vi: `Câu ${qNum}.`, enClean: `Question ${qNum}.`, viClean: `Câu ${qNum}.` });
        }
        $parts.each((pIdx, partEl) => {
          const $part = $(partEl);
          const partLetter = cleanText($part.find('> a.problem-letter, > .problem-letter').first().text());
          const sol = extractSolutionScope($part);
          const pfx = partLetter ? `${partLetter} ` : '';
          if (sol.enClean || sol.viClean) {
            blocks.push({
              id: $part.attr('id') || `${solId}-part-${pIdx}`,
              type: 'paragraph',
              en: (pfx + sol.enHtml).trim(),
              vi: (pfx + sol.viHtml).trim(),
              enClean: (pfx + sol.enClean).trim(),
              viClean: (pfx + sol.viClean).trim()
            });
          }
        });
      } else {
        const sol = extractSolutionScope($el);
        const pfx = qNum ? `${qNum}. ` : '';
        blocks.push({
          id: solId,
          type: 'paragraph',
          number: qNum || undefined,
          en: (pfx + sol.enHtml).trim(),
          vi: (pfx + sol.viHtml).trim(),
          enClean: (pfx + sol.enClean).trim(),
          viClean: (pfx + sol.viClean).trim()
        });
      }
      return;
    }

    if ($el.hasClass('learning-objectives')) {
      processedEls.add(el);
      const id = $el.attr('id') || 'lo';
      const titleEn = cleanText($el.find('h3.eng').text() || 'Learning Objectives');
      const titleVi = cleanText($el.find('h3.vn').text() || 'Mục tiêu học tập');
      const leadEn = cleanText($el.find('p.eng').first().text());
      const leadVi = cleanText($el.find('p.vn').first().text());
      const items = [];
      const $enItems = $el.find('ul li.eng');
      const $vnItems = $el.find('ul li.vn');
      const count = Math.max($enItems.length, $vnItems.length);
      for (let i = 0; i < count; i++) {
        items.push({ en: cleanText($($enItems[i]).text()), vi: cleanText($($vnItems[i]).text() || $($enItems[i]).text()) });
      }
      blocks.push({ id, type: 'learning-objectives', titleVi: titleVi || 'Mục tiêu học tập', titleEn: titleEn || 'Learning Objectives', leadVi, leadEn, items });
      const $postUlParasEn = $el.find('ul ~ p.eng');
      const $postUlParasVn = $el.find('ul ~ p.vn');
      const pCount = Math.max($postUlParasEn.length, $postUlParasVn.length);
      for (let i = 0; i < pCount; i++) {
        const pEn = cleanText($($postUlParasEn[i]).text());
        const pVi = cleanText($($postUlParasVn[i]).text() || pEn);
        if (pVi || pEn) {
          blocks.push({ id: $($postUlParasVn[i]).attr('id') || $($postUlParasEn[i]).attr('id') || `${id}-p-${i + 1}`, type: 'paragraph', vi: pVi, en: pEn });
        }
      }
      return;
    }

    if ($el.hasClass('os-table') || $el.is('table')) {
      processedEls.add(el);
      const $tblContainer = $el.closest('.os-table').length ? $el.closest('.os-table') : $el;
      const $table = $tblContainer.find('table').length ? $tblContainer.find('table') : $el;
      const id = $table.attr('id') || $tblContainer.attr('id') || 'tbl';

      let rawNum = cleanText($tblContainer.find('.os-number').first().text()).replace(/^(Bảng|Table|#)\s*/i, '').replace(/[.:·\s]+$/, '').trim();
      const numberVi = rawNum ? `Bảng ${rawNum}` : 'Bảng';
      const numberEn = rawNum ? `Table ${rawNum}` : 'Table';

      let titleEn = cleanText($tblContainer.find('.os-caption-container.eng .os-title, .os-caption-container .os-title.eng, .os-table-title.eng, .os-table-title .eng, caption .os-title.eng').first().text());
      let titleVi = cleanText($tblContainer.find('.os-caption-container.vn .os-title, .os-caption-container .os-title.vn, .os-table-title.vn, .os-table-title .vn, caption .os-title.vn').first().text());
      if (!titleEn && !titleVi) {
        const rawTitle = cleanText($tblContainer.find('.os-table-title, .os-caption-container .os-title, caption .os-title').text());
        if (rawTitle) { titleEn = rawTitle; titleVi = rawTitle; }
      }

      const theadRows = $table.find('thead tr');
      let headerRowStartIdx = 0;
      if (!titleVi && theadRows.length >= 1) {
        const firstRowTh = $(theadRows[0]).find('th');
        const hasColspan = firstRowTh.attr('colspan') !== undefined;
        const thEng = cleanText($(theadRows[0]).find('th.eng, th .eng').first().text());
        const thVn = cleanText($(theadRows[0]).find('th.vn, th .vn').first().text()) || thEng;
        const isSingleThPair = (firstRowTh.length <= 2 && $(theadRows[0]).find('th.eng, th.vn').length > 0) || firstRowTh.length === 1;
        if (hasColspan || (isSingleThPair && thEng.length > 2)) {
          titleEn = thEng; titleVi = thVn; headerRowStartIdx = 1;
        }
      }

      let capEn = cleanText($tblContainer.find('.os-caption-container.eng .os-caption, .os-caption-container .os-caption.eng, .os-caption.eng, .os-caption .eng, tfoot .eng').first().text());
      let capVi = cleanText($tblContainer.find('.os-caption-container.vn .os-caption, .os-caption-container .os-caption.vn, .os-caption.vn, .os-caption .vn, tfoot .vn').first().text());
      if (!capVi && !capEn) {
        const rawCap = cleanText($tblContainer.find('.os-caption, .os-caption-container .os-caption, tfoot').first().text());
        if (rawCap) { capEn = rawCap; capVi = rawCap; }
      }

      function generateTableHtml($tableSource, mode) {
        try {
          const $t = cheerio.load($.html($tableSource) || '', null, false);
          const $tbl = $t('table').length ? $t('table') : $t.root();
          $t('.os-caption-container').remove();
          $t('caption .os-caption-container, caption .os-title').remove();
          $tbl.find('caption').each((_, cap) => { if (!$t(cap).text().trim()) $t(cap).remove(); });
          $tbl.addClass('styled-reader-table');
          rewriteImgNodesInDom($t, mode);

          if (mode === 'vi') {
            $t('.eng').remove();
            $t('.vn').removeClass('hidden visible');
            $t('.os-title-label').each((_, lbl) => {
              const txt = $t(lbl).text();
              if (/^\s*Figure\s*$/i.test(txt)) $t(lbl).text(txt.replace(/Figure/i, 'Hình'));
            });
            return cleanHtml($t.html());
          }
          if (mode === 'en') {
            $t('.vn').remove();
            $t('.eng').removeClass('hidden visible');
            return cleanHtml($t.html());
          }
          if (mode === 'bilingual') {
            $tbl.find('tr').each((_, tr) => {
              const $tr = $t(tr);
              const children = $tr.children('th, td').toArray();
              let i = 0;
              while (i < children.length) {
                const $c1 = $t(children[i]);
                const tag = $c1.is('th') ? 'th' : 'td';
                const prefix = tag === 'th' ? 'th' : 'cell';
                if ($c1.hasClass('eng')) {
                  const $c2 = $t(children[i + 1]);
                  if ($c2 && $c2.hasClass('vn')) {
                    $c1.replaceWith(`<${tag}><div class="${prefix}-vi">${$c2.html()}</div><div class="${prefix}-en">${$c1.html()}</div></${tag}>`);
                    $c2.remove();
                    i += 2;
                    continue;
                  }
                }
                i++;
              }
              $tr.find('li.eng, span.eng, p.eng').removeClass('hidden visible').addClass('sub-en');
              $tr.find('li.vn, span.vn, p.vn').removeClass('hidden visible').addClass('sub-vi');
            });
            return cleanHtml($t.html());
          }
        } catch (_) { return ''; }
        return '';
      }

      function parseRowCells(tr) {
        const cells = [];
        const children = $(tr).children('td, th').toArray();
        let i = 0;
        while (i < children.length) {
          const $c = $(children[i]);
          if ($c.hasClass('eng')) {
            const next = $(children[i + 1]);
            if (next && next.hasClass('vn')) {
              cells.push({
                en: cleanText($c.text()),
                vi: cleanText(next.text() || $c.text()),
                enHtml: rewriteInlineImgUrls(cleanHtml($c.html()), 'en'),
                viHtml: rewriteInlineImgUrls(cleanHtml(next.html() || $c.html()), 'vi')
              });
              i += 2;
              continue;
            }
            cells.push({ en: cleanText($c.text()), vi: cleanText($c.text()), enHtml: rewriteInlineImgUrls(cleanHtml($c.html()), 'en'), viHtml: rewriteInlineImgUrls(cleanHtml($c.html()), 'vi') });
            i++;
          } else if ($c.hasClass('vn')) {
            cells.push({ en: cleanText($c.text()), vi: cleanText($c.text()), enHtml: rewriteInlineImgUrls(cleanHtml($c.html()), 'en'), viHtml: rewriteInlineImgUrls(cleanHtml($c.html()), 'vi') });
            i++;
          } else {
            const $enChild = $c.find('.eng');
            const $vnChild = $c.find('.vn');
            if ($enChild.length || $vnChild.length) {
              const $c1 = $c.clone(); $c1.find('.vn').remove(); $c1.find('.eng').removeClass('hidden visible');
              const $c2 = $c.clone(); $c2.find('.eng').remove(); $c2.find('.vn').removeClass('hidden visible');
              const enHtml = rewriteInlineImgUrls(cleanHtml($c1.html()), 'en');
              const viHtml = rewriteInlineImgUrls(cleanHtml($c2.html()), 'vi');
              const enText = cleanText($c1.text());
              const viText = cleanText($c2.text());
              cells.push({ en: enText, vi: viText || enText, enHtml, viHtml: viHtml || enHtml });
            } else {
              const t = cleanText($c.text());
              const h = cleanHtml($c.html());
              cells.push({ en: t, vi: t, enHtml: rewriteInlineImgUrls(h, 'en'), viHtml: rewriteInlineImgUrls(h, 'vi') });
            }
            i++;
          }
        }
        return cells;
      }

      const headers = [];
      const headerRow = theadRows.length > headerRowStartIdx ? theadRows[headerRowStartIdx] : null;
      if (headerRow) headers.push(...parseRowCells(headerRow));
      const rows = [];
      $table.find('tbody tr').each((_, tr) => rows.push(parseRowCells(tr)));

      blocks.push({
        id, type: 'table', number: rawNum || numberVi, numberVi, numberEn,
        titleVi, titleEn, captionVi: capVi, captionEn: capEn,
        tableHtmlVi: rewriteInlineImgUrls(generateTableHtml($table, 'vi'), 'vi'),
        tableHtmlEn: rewriteInlineImgUrls(generateTableHtml($table, 'en'), 'en'),
        tableHtmlBilingual: rewriteInlineImgUrls(generateTableHtml($table, 'bilingual'), 'bilingual'),
        headers, rows
      });
      return;
    }

    if ($el.hasClass('os-figure') || $el.is('figure')) {
      processedEls.add(el);
      const id = $el.attr('id') || 'fig';
      const rawSrc = $el.find('img').attr('src') || '';
      const imgSrc = resolveFigureImgSrc(rawSrc);
      const num = cleanText($el.find('.os-number').first().text());

      const extractCaptionField = ($node) => {
        if (!$node || !$node.length) return '';
        if ($node.find('math').length > 0) return ($node.html() || '').trim();
        return cleanText($node.text());
      };

      const titleVi = extractCaptionField($el.find('.os-title.vn, .os-title.visible, [data-type="title"].vn, [data-type="title"].visible').first());
      let bodyVi = extractCaptionField($el.find('.os-caption.vn, .os-caption.visible').first());
      if (!bodyVi) {
        const $cloneVn = $el.find('figcaption.vn, figcaption.visible').first().clone();
        if ($cloneVn.length) { $cloneVn.find('.os-number, .os-title-label, .os-divider').remove(); bodyVi = extractCaptionField($cloneVn); }
      }
      let capVi = bodyVi;
      if (titleVi) {
        const ct = titleVi.replace(/\.+$/, '').trim();
        const sep = /[.?!]$/.test(ct) ? ' ' : '. ';
        const cb = bodyVi ? bodyVi.replace(/^\.+\s*/, '') : '';
        capVi = (cb && !cb.startsWith(ct)) ? `${ct}${sep}${cb}` : (cb || ct);
      }
      capVi = (capVi || '').replace(/(?<!\.)\.\.(?!\.)/g, '.');

      const titleEn = extractCaptionField($el.find('.os-title.eng, .os-title.hidden, [data-type="title"].eng, [data-type="title"].hidden').first());
      let bodyEn = extractCaptionField($el.find('.os-caption.eng, .os-caption.hidden').first());
      if (!bodyEn) {
        const $cloneEn = $el.find('figcaption.eng, figcaption.hidden').first().clone();
        if ($cloneEn.length) { $cloneEn.find('.os-number, .os-title-label, .os-divider').remove(); bodyEn = extractCaptionField($cloneEn); }
      }
      let capEn = bodyEn;
      if (titleEn) {
        const ct = titleEn.replace(/\.+$/, '').trim();
        const sep = /[.?!]$/.test(ct) ? ' ' : '. ';
        const cb = bodyEn ? bodyEn.replace(/^\.+\s*/, '') : '';
        capEn = (cb && !cb.startsWith(ct)) ? `${ct}${sep}${cb}` : (cb || ct);
      }
      capEn = (capEn || '').replace(/(?<!\.)\.\.(?!\.)/g, '.');

      blocks.push({ id, type: 'figure', imgSrc, number: num, labelVi: 'Hình', labelEn: 'Figure', captionVi: capVi || capEn, captionEn: capEn || capVi });
      return;
    }

    if ($el.is('span[data-type="media"]') && $el.closest('figure, .os-figure, .eng.hidden').length === 0) {
      processedEls.add(el);
      $el.find('*').each((_, d) => processedEls.add(d));
      const imgSrc = resolveFigureImgSrc($el.find('img').attr('src') || '');
      if (imgSrc) {
        blocks.push({ id: $el.attr('id') || `media-${blocks.length + 1}`, type: 'figure', imgSrc, number: '', labelVi: '', labelEn: '', captionVi: '', captionEn: '' });
      }
      return;
    }

    if ($el.is('div[data-type="equation"]') && $el.closest('.eng.hidden').length === 0) {
      processedEls.add(el);
      $el.find('*').each((_, d) => processedEls.add(d));
      const id = $el.attr('id') || `eq-${blocks.length + 1}`;
      const $cloneBase = $el.clone();
      const eqNum = cleanText($cloneBase.find('.os-equation-number .os-number, .os-equation-number').first().text());
      $cloneBase.find('.os-equation-number').remove();

      const $cloneEn = $cloneBase.clone(); $cloneEn.find('.vn').remove(); $cloneEn.find('.eng').removeClass('hidden visible');
      const eqInnerEn = ($cloneEn.html() || '').trim();
      const eqTextEn = (cleanText($cloneEn.text()) + (eqNum ? ` (${eqNum})` : '')).trim();

      const $cloneVi = $cloneBase.clone(); $cloneVi.find('.eng').remove(); $cloneVi.find('.vn').removeClass('hidden visible');
      const eqInnerVi = ($cloneVi.html() || '').trim() || eqInnerEn;
      const eqTextVi = (cleanText($cloneVi.text()) + (eqNum ? ` (${eqNum})` : '')).trim() || eqTextEn;

      const wrapEq = (inner) => `<div class="os-equation-block" style="display:flex;align-items:center;justify-content:center;gap:1rem;margin:1rem 0;overflow-x:auto;padding:0.25rem 0;"><div class="os-equation-math" style="flex:1;text-align:center;">${inner}</div>${eqNum ? `<span class="os-equation-num" style="color:#64748b;font-size:0.9rem;white-space:nowrap;">(${eqNum})</span>` : ''}</div>`;
      if (eqInnerEn || eqInnerVi) {
        blocks.push({ id, type: 'paragraph', en: wrapEq(eqInnerEn || eqInnerVi), vi: wrapEq(eqInnerVi || eqInnerEn), enClean: eqTextEn || eqTextVi, viClean: eqTextVi || eqTextEn });
      }
      return;
    }

    if ($el.is('[data-type="note"], .are-you-ready, .entrepreneur-in-action, .work-it-out, .what-can-you-do, .ethics-in-practice, .managerial-leadership, .catching-the-wave')) {
      if ($el.is('.lab, .statistics.lab')) {
        $el.children().each((_, child) => processElement(child));
        return;
      }
      processedEls.add(el);
      const id = $el.attr('id') || 'note';
      const titleEn = cleanText($el.find('header .os-title.eng, header [data-type="title"].eng').first().text()) || cleanText($el.find('.os-title.eng').first().text());
      const titleVi = cleanText($el.find('header .os-title.vn, header [data-type="title"].vn').first().text()) || cleanText($el.find('.os-title.vn').first().text()) || titleEn;
      const subtitleEn = cleanText($el.find('.os-subtitle.eng, [data-type="subtitle"].eng').first().text());
      const subtitleVi = cleanText($el.find('.os-subtitle.vn, [data-type="subtitle"].vn').first().text()) || subtitleEn;

      function generateCalloutBodyHtml($note, mode) {
        try {
          const $body = $note.find('.os-note-body, section').first();
          const $target = $body.length ? $body : $note;
          const $t = cheerio.load($.html($target) || '', null, false);
          $t('> header, > .os-title, > .os-subtitle, .os-note-body > header, .os-note-body > .os-title, .os-note-body > .os-subtitle').remove();
          rewriteImgNodesInDom($t, mode);

          if (mode === 'vi') {
            $t('.eng').remove();
            $t('.vn').removeClass('hidden visible');
            $t('.os-title-label').each((_, lbl) => {
              const txt = $t(lbl).text();
              if (/^\s*Figure\s*$/i.test(txt)) $t(lbl).text(txt.replace(/Figure/i, 'Hình'));
            });
            return cleanHtml($t.html());
          }
          if (mode === 'en') {
            $t('.vn').remove();
            $t('.eng').removeClass('hidden visible');
            return cleanHtml($t.html());
          }
          if (mode === 'bilingual') {
            $t('p.eng, li.eng, span.eng, figcaption.eng, .os-caption-container.eng').removeClass('hidden visible').addClass('sub-en');
            $t('p.vn, li.vn, span.vn, figcaption.vn, .os-caption-container.vn').removeClass('hidden visible').addClass('sub-vi');
            return cleanHtml($t.html());
          }
        } catch (_) { return ''; }
        return '';
      }

      const paragraphs = [];
      $el.find('p.eng').each((_, p) => {
        const $pVn = $(p).next('p.vn');
        paragraphs.push({
          en: rewriteInlineImgUrls(($(p).html() || '').trim(), 'en'),
          vi: rewriteInlineImgUrls($pVn.length ? ($pVn.html() || '').trim() : '', 'vi'),
          enClean: cleanText($(p).text()),
          viClean: cleanText($pVn.length ? $pVn.text() : '')
        });
      });
      if (paragraphs.length === 0) {
        $el.find('.os-note-body > p, section > p, > p').each((_, p) => {
          const $p = $(p);
          if ($p.hasClass('vn')) return;
          const dual = extractDualText($p);
          if (dual.enClean || dual.viClean) {
            paragraphs.push({ en: dual.en, vi: dual.vi || dual.en, enClean: dual.enClean, viClean: dual.viClean || dual.enClean });
          }
        });
      }

      const items = [];
      $el.find('ul > li.eng, ol > li.eng').each((_, li) => {
        const $liVn = $(li).next('li.vn');
        items.push({ en: cleanText($(li).text()), vi: cleanText($liVn.length ? $liVn.text() : $(li).text()) });
      });
      if (items.length === 0) {
        $el.find('ul > li, ol > li').each((_, li) => {
          const $li = $(li);
          if ($li.hasClass('vn')) return;
          const $enChild = $li.find('.eng, span.eng');
          const $vnChild = $li.find('.vn, span.vn');
          if ($enChild.length || $vnChild.length) {
            items.push({ en: cleanText($enChild.text() || $li.text()), vi: cleanText($vnChild.text() || $enChild.text() || $li.text()) });
          } else {
            const t = cleanText($li.text());
            if (t) items.push({ en: t, vi: t });
          }
        });
      }

      blocks.push({
        id, type: 'callout', titleVi, titleEn, subtitleVi, subtitleEn,
        bodyHtmlVi: rewriteInlineImgUrls(generateCalloutBodyHtml($el, 'vi'), 'vi'),
        bodyHtmlEn: rewriteInlineImgUrls(generateCalloutBodyHtml($el, 'en'), 'en'),
        bodyHtmlBilingual: rewriteInlineImgUrls(generateCalloutBodyHtml($el, 'bilingual'), 'bilingual'),
        paragraphs,
        items: items.length ? items : undefined
      });
      return;
    }

    if ($el.is('[data-type="injected-exercise"], [data-type="exercise"], [data-type="exercise-question"]')) {
      processedEls.add(el);
      $el.find('[data-type="injected-exercise"], [data-type="exercise"], [data-type="exercise-question"], [data-type="problem"]').each((_, d) => processedEls.add(d));

      const $exStimEng = $el.children('[data-type="exercise-stimulus"].eng, [data-type="exercise-stimulus"].hidden').first();
      const $exStimVn = $el.children('[data-type="exercise-stimulus"].vn, [data-type="exercise-stimulus"].visible').first();
      if ($exStimEng.length || $exStimVn.length) {
        const sEn = rewriteInlineImgUrls($exStimEng.html() || '', 'en');
        const sVi = rewriteInlineImgUrls($exStimVn.html() || sEn, 'vi');
        const sEnC = cleanText(cheerio.load(sEn).text());
        const sViC = cleanText(cheerio.load(sVi).text());
        if (sEnC || sViC) {
          blocks.push({ id: ($el.attr('id') || `ex-${blocks.length + 1}`) + '-stim', type: 'paragraph', en: sEn.trim(), vi: (sVi || sEn).trim(), enClean: sEnC, viClean: sViC || sEnC });
        }
      }

      const qEls = $el.find('[data-type="exercise-question"], [data-type="problem"]');
      const targets = qEls.length > 0 ? qEls.toArray() : [el];

      targets.forEach((target) => {
        const $target = $(target);
        const qId = $target.attr('id') || $el.attr('id') || `ex-${blocks.length + 1}`;
        const rawNum = cleanText($target.find('> a.os-number, > .os-number').first().text()) || cleanText($target.find('.os-number').first().text()) || cleanText($el.find('.os-number').first().text());

        const extractInnerBilingual = ($root) => {
          const $engNode = $root.find('[data-type="question-stem"].eng, [data-type="question-stem"].hidden, [data-type="question-stimulus"].eng, [data-type="exercise-stimulus"].eng').first();
          const $vnNode = $root.find('[data-type="question-stem"].vn, [data-type="question-stem"].visible, [data-type="question-stimulus"].vn, [data-type="exercise-stimulus"].vn').first();
          let enH = '', viH = '';
          if ($engNode.length || $vnNode.length) {
            const $cE = $engNode.clone(); $cE.find('.vn, .visible, .os-table, table, .os-figure, figure').remove();
            const $cV = $vnNode.clone(); $cV.find('.eng, .hidden, .os-table, table, .os-figure, figure').remove();
            enH = $cE.html() || '';
            viH = $cV.html() || enH;
          }
          return {
            enH: rewriteInlineImgUrls(enH, 'en'),
            viH: rewriteInlineImgUrls(viH, 'vi'),
            enClean: cleanText(cheerio.load(enH || '').text()),
            viClean: cleanText(cheerio.load(viH || '').text())
          };
        };

        const emitNestedMedia = ($scope) => {
          $scope.find('.os-figure, figure, .os-table, table, span[data-type="media"], div[data-type="equation"]').each((_, mEl) => {
            const $m = $(mEl);
            if ($m.parents('.eng.hidden, .os-table, .os-figure').length > 0 && !$m.is('.os-table, .os-figure')) return;
            if ($m.parents('.eng.hidden').length > 0) return;
            if ($m.is('span[data-type="media"]') && $m.closest('p, li, td, th, .vn.visible, .eng.hidden').length > 0) return;
            if (!processedEls.has(mEl)) processElement(mEl);
          });
        };

        const $multiparts = $target.find('> .os-problem-container > [data-type="alphabetical-question-multipart"], [data-type="alphabetical-question-multipart"]');
        if ($multiparts.length > 0) {
          const $stimEng = $target.find('> .os-problem-container > [data-type="question-stimulus"].eng, > [data-type="exercise-stimulus"].eng').first();
          const $stimVn = $target.find('> .os-problem-container > [data-type="question-stimulus"].vn, > [data-type="exercise-stimulus"].vn').first();
          let stimEn = '', stimVi = '';
          if ($stimEng.length || $stimVn.length) {
            stimEn = rewriteInlineImgUrls($stimEng.clone().find('.vn, .visible').remove().end().html() || '', 'en');
            stimVi = rewriteInlineImgUrls($stimVn.clone().find('.eng, .hidden').remove().end().html() || '', 'vi') || stimEn;
          }
          const stimEnClean = cleanText(cheerio.load(stimEn || '').text());
          const stimViClean = cleanText(cheerio.load(stimVi || '').text());
          if (stimEnClean || stimViClean) {
            const numPrefixVi = rawNum && !stimViClean.startsWith(rawNum) && !stimViClean.startsWith(`Câu ${rawNum}`) ? `Câu ${rawNum}. ` : '';
            const numPrefixEn = rawNum && !stimEnClean.startsWith(rawNum) && !stimEnClean.startsWith(`Question ${rawNum}`) ? `Question ${rawNum}. ` : '';
            blocks.push({ id: qId, type: 'paragraph', number: rawNum || undefined, en: (numPrefixEn + stimEn).trim(), vi: (numPrefixVi + (stimVi || stimEn)).trim(), enClean: (numPrefixEn + stimEnClean).trim(), viClean: (numPrefixVi + (stimViClean || stimEnClean)).trim() });
          } else if (rawNum) {
            blocks.push({ id: qId, type: 'paragraph', number: rawNum, en: `Question ${rawNum}.`, vi: `Câu ${rawNum}.`, enClean: `Question ${rawNum}.`, viClean: `Câu ${rawNum}.` });
          }

          $target.find('> .os-problem-container').first().children('.os-table, table, .os-figure, figure').each((_, mEl) => {
            if (!processedEls.has(mEl)) processElement(mEl);
          });

          $multiparts.each((mIdx, mpEl) => {
            const $mp = $(mpEl);
            const letter = cleanText($mp.find('.problem-letter').first().text());
            const stem = extractInnerBilingual($mp);
            if (stem.enClean || stem.viClean) {
              const pfx = letter ? `${letter} ` : '';
              blocks.push({ id: $mp.attr('id') || `${qId}-part-${mIdx}`, type: 'paragraph', en: (pfx + stem.enH).trim(), vi: (pfx + (stem.viH || stem.enH)).trim(), enClean: (pfx + stem.enClean).trim(), viClean: (pfx + (stem.viClean || stem.enClean)).trim() });
            }
            emitNestedMedia($mp);
          });
          return;
        }

        let stemEn = '', stemVi = '';
        const $stemEng = $target.find('[data-type="question-stem"].eng, [data-type="question-stem"].hidden').first();
        const $stemVn = $target.find('[data-type="question-stem"].vn, [data-type="question-stem"].visible').first();

        if ($stemEng.length || $stemVn.length) {
          const $cEng = $stemEng.clone(); $cEng.find('.vn, .visible, .os-table, table, .os-figure, figure').remove();
          const $cVn = $stemVn.clone(); $cVn.find('.eng, .hidden, .os-table, table, .os-figure, figure').remove();
          stemEn = $cEng.html() || '';
          stemVi = $cVn.html() || stemEn;
        } else {
          const $probEng = $target.find('.os-problem-container.eng').first();
          const $probVn = $target.find('.os-problem-container.vn').first();
          if ($probEng.length || $probVn.length) {
            stemEn = $probEng.html() || '';
            stemVi = $probVn.html() || stemEn;
          } else {
            const $probContainer = $target.find('> .os-problem-container, .os-problem-container').first();
            const $directPEngs = $probContainer.length ? $probContainer.children('p.eng') : $();
            const hasRichProblemChildren = $probContainer.length > 0 && (
              $directPEngs.length > 1 ||
              $probContainer.children('span[data-type="media"], div[data-type="equation"], ol, ul, .os-table, table, .os-figure, figure').length > 0
            );
            if (hasRichProblemChildren) {
              let emittedNum = false;
              $probContainer.children().each((_, childEl) => {
                if (processedEls.has(childEl)) return;
                const $child = $(childEl);
                if ($child.is('p.vn') || $child.is('span.vn')) return;
                if (!emittedNum && ($child.is('p.eng') || $child.is('p') || $child.is('span.eng'))) {
                  processedEls.add(childEl);
                  if ($child.hasClass('eng') && $child.next('.vn').length) processedEls.add($child.next('.vn')[0]);
                  const dual = extractDualText($child);
                  if (dual.enClean || dual.viClean || dual.vi.includes('<img') || dual.vi.includes('<math')) {
                    const numPrefixVi = rawNum && !dual.viClean.startsWith(rawNum) && !dual.viClean.startsWith(`Câu ${rawNum}`) ? `Câu ${rawNum}. ` : '';
                    const numPrefixEn = rawNum && !dual.enClean.startsWith(rawNum) && !dual.enClean.startsWith(`Question ${rawNum}`) ? `Question ${rawNum}. ` : '';
                    blocks.push({ id: qId, type: 'paragraph', number: rawNum || undefined, en: (numPrefixEn + dual.en).trim(), vi: (numPrefixVi + (dual.vi || dual.en)).trim(), enClean: (numPrefixEn + dual.enClean).trim(), viClean: (numPrefixVi + (dual.viClean || dual.enClean)).trim() });
                    emittedNum = true;
                  }
                  return;
                }
                if (!emittedNum && rawNum) {
                  blocks.push({ id: qId, type: 'paragraph', number: rawNum, en: `Question ${rawNum}.`, vi: `Câu ${rawNum}.`, enClean: `Question ${rawNum}.`, viClean: `Câu ${rawNum}.` });
                  emittedNum = true;
                }
                processElement(childEl);
              });
              return;
            }
            const $pEng = $target.find('.os-problem-container p.eng, p.eng').first();
            const $pVn = $target.find('.os-problem-container p.vn, p.vn').first();
            if ($pEng.length || $pVn.length) {
              stemEn = $pEng.html() || '';
              stemVi = $pVn.html() || stemEn;
            } else {
              const $prob = $target.find('.os-problem-container').first();
              if ($prob.length) {
                const $pEng2 = $prob.find('.eng, .hidden').first();
                const $pVn2 = $prob.find('.vn, .visible').first();
                stemEn = $pEng2.html() || $prob.html() || '';
                stemVi = $pVn2.html() || stemEn;
              }
            }
          }
        }

        const stemEnClean = cleanText(cheerio.load(stemEn || '').text());
        const stemViClean = cleanText(cheerio.load(stemVi || '').text());
        if (stemEnClean || stemViClean) {
          const numPrefixVi = rawNum && !stemViClean.startsWith(rawNum) && !stemViClean.startsWith(`Câu ${rawNum}`) ? `Câu ${rawNum}. ` : '';
          const numPrefixEn = rawNum && !stemEnClean.startsWith(rawNum) && !stemEnClean.startsWith(`Question ${rawNum}`) ? `Question ${rawNum}. ` : '';
          blocks.push({
            id: qId, type: 'paragraph', number: rawNum || undefined,
            en: (numPrefixEn + rewriteInlineImgUrls(stemEn, 'en')).trim(),
            vi: (numPrefixVi + rewriteInlineImgUrls(stemVi || stemEn, 'vi')).trim(),
            enClean: (numPrefixEn + stemEnClean).trim(),
            viClean: (numPrefixVi + (stemViClean || stemEnClean)).trim()
          });
          emitNestedMedia($target);

          const $ol = $target.find('ol[data-type="question-answers"], ol');
          if ($ol.length) {
            const items = [];
            $ol.find('> li.eng, > li.hidden, > li').each((_, li) => {
              const $li = $(li);
              let en = '', vi = '';
              if ($li.hasClass('eng') || $li.hasClass('hidden')) {
                const $liE = $li.clone(); $liE.find('.vn, .visible').remove();
                en = $liE.find('[data-type="answer-content"].eng, [data-type="answer-content"].hidden, [data-type="answer-content"]').first().html() || $liE.html() || '';
                const $vnLi = $li.next('li.vn, li.visible');
                if ($vnLi.length) {
                  const $liV = $vnLi.clone(); $liV.find('.eng, .hidden').remove();
                  vi = $liV.find('[data-type="answer-content"].vn, [data-type="answer-content"].visible').first().html()
                    || $liV.find('[data-type="answer-content"]').last().html()
                    || $liV.html() || '';
                } else {
                  const $liV = $li.clone(); $liV.find('.eng, .hidden').remove();
                  vi = $liV.find('[data-type="answer-content"].vn, [data-type="answer-content"].visible').first().html() || en;
                }
              } else if (!$li.hasClass('vn') && !$li.hasClass('visible')) {
                const $innerEng = $li.find('[data-type="answer-content"].eng, [data-type="answer-content"].hidden, .eng, .hidden');
                const $innerVn = $li.find('[data-type="answer-content"].vn, [data-type="answer-content"].visible, .vn, .visible');
                if ($innerEng.length || $innerVn.length) {
                  const $cE = $li.clone(); $cE.find('.vn, .visible').remove();
                  const $cV = $li.clone(); $cV.find('.eng, .hidden').remove();
                  en = $cE.html() || ''; vi = $cV.html() || en;
                } else { en = $li.html() || ''; vi = en; }
              }
              const enText = cleanText(cheerio.load(en || '').text());
              const viText = cleanText(cheerio.load(vi || '').text());
              if (enText || viText) items.push({ en: enText || viText, vi: viText || enText });
            });
            if (items.length > 0) blocks.push({ id: `${qId}-ans`, type: 'list', ordered: true, items });
          }
        }
      });
      return;
    }

    if ($el.is('pre')) {
      processedEls.add(el);
      const codeText = $el.text();
      const codeHtml = $el.html() || '';
      blocks.push({ id: $el.attr('id') || `code-${blocks.length + 1}`, type: 'paragraph', en: `<pre class="${$el.attr('class') || ''}">${codeHtml}</pre>`, vi: `<pre class="${$el.attr('class') || ''}">${codeHtml}</pre>`, enClean: codeText, viClean: codeText });
      return;
    }

    if ($el.is('header') && ($el.parent().is('.lab, .statistics.lab') || $el.closest('.statistics.lab').length)) {
      processedEls.add(el);
      const enTitle = cleanText($el.find('.os-title.eng, .os-title').first().text()) || 'Statistics Lab';
      const viTitle = cleanText($el.find('.os-title.vn, .os-title').last().text()) || enTitle;
      blocks.push({ id: $el.attr('id') || 'lab-header', type: 'heading', level: 3, en: enTitle, vi: viTitle, enClean: enTitle, viClean: viTitle });
      return;
    }

    if ($el.is('div[data-type="title"]') && !$el.parent().is('header, figure, .os-figure, .os-caption-container')) {
      if ($el.hasClass('vn')) return;
      processedEls.add(el);
      const dual = extractDualText($el);
      if (dual.enClean || dual.viClean) {
        blocks.push({ id: $el.attr('id') || 'section-sub-title', type: 'heading', level: 4, en: dual.en, vi: dual.vi || dual.en, enClean: dual.enClean, viClean: dual.viClean || dual.enClean });
      }
      return;
    }

    if ($el.is('h1, h2, h3, h4, h5, h6')) {
      if ($el.hasClass('vn')) return;
      processedEls.add(el);
      const dual = extractDualText($el);
      blocks.push({ id: $el.attr('id') || 'heading', type: 'heading', level: parseInt(el.tagName.substring(1), 10), en: dual.en, vi: dual.vi || dual.en, enClean: dual.enClean, viClean: dual.viClean || dual.enClean });
      return;
    }

    if ($el.is('p') || ($el.is('blockquote') && $el.find('p').length === 0)) {
      if ($el.hasClass('vn')) return;
      processedEls.add(el);
      const dual = extractDualText($el);
      if (!dual.enClean && !dual.viClean) return;
      blocks.push({
        id: $el.attr('id') || ($el.is('blockquote') ? `bq-${blocks.length + 1}` : 'p'),
        type: 'paragraph',
        en: $el.is('blockquote') ? `<blockquote>${dual.en}</blockquote>` : dual.en,
        vi: $el.is('blockquote') ? `<blockquote>${dual.vi || dual.en}</blockquote>` : (dual.vi || dual.en),
        enClean: dual.enClean,
        viClean: dual.viClean || dual.enClean
      });
      return;
    }

    if ($el.is('span.eng') && $el.next('span.vn').length > 0 && $el.closest('p, li, td, th, figcaption, .os-caption-container, h1, h2, h3, h4, h5, h6, a, dt, dd').length === 0) {
      processedEls.add(el);
      processedEls.add($el.next('span.vn')[0]);
      const dual = extractDualText($el);
      if (dual.enClean || dual.viClean || dual.vi.includes('<img') || dual.vi.includes('<math')) {
        blocks.push({ id: $el.attr('id') || `span-p-${blocks.length + 1}`, type: 'paragraph', en: dual.en, vi: dual.vi || dual.en, enClean: dual.enClean, viClean: dual.viClean || dual.enClean });
      }
      return;
    }
    if ($el.is('span.vn') && $el.prev('span.eng').length > 0 && $el.closest('p, li, td, th, figcaption, .os-caption-container, h1, h2, h3, h4, h5, h6, a, dt, dd').length === 0) {
      processedEls.add(el);
      return;
    }

    if ($el.is('ul, ol')) {
      processedEls.add(el);

      function generateListHtml($listSource, mode) {
        try {
          const $t = cheerio.load($.html($listSource) || '', null, false);
          const $lst = $t('ul, ol').first();
          if (!$lst.length) return '';
          $lst.addClass('reader-content-list');
          rewriteImgNodesInDom($t, mode);

          $lst.find('li').each((_, li) => {
            const $li = $t(li);
            if (!$li.hasClass('eng') && !$li.hasClass('vn')) {
              const $next = $li.next('li');
              if ($next.length && !$next.hasClass('eng') && !$next.hasClass('vn')) {
                const curText = $li.clone().children('ul, ol').remove().end().text().trim();
                const nextText = $next.clone().children('ul, ol').remove().end().text().trim();
                const curHasVi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(curText);
                const nextHasVi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(nextText);
                if (!curHasVi && nextHasVi) { $li.addClass('eng hidden'); $next.addClass('vn visible'); }
              }
            }
          });

          if (mode === 'vi') {
            $t('.eng').remove();
            $t('.vn').removeClass('hidden visible');
            $t('.os-title-label').each((_, lbl) => {
              const txt = $t(lbl).text();
              if (/^\s*Figure\s*$/i.test(txt)) $t(lbl).text(txt.replace(/Figure/i, 'Hình'));
            });
            return cleanHtml($t.html());
          }
          if (mode === 'en') {
            $t('.vn').remove();
            $t('.eng').removeClass('hidden visible');
            return cleanHtml($t.html());
          }
          if (mode === 'bilingual') {
            $t('li.eng, span.eng, p.eng').removeClass('hidden visible').addClass('sub-en');
            $t('li.vn, span.vn, p.vn').removeClass('hidden visible').addClass('sub-vi');
            return cleanHtml($t.html());
          }
        } catch (_) { return ''; }
        return '';
      }

      const items = [];
      const $topLis = $el.find('> li');
      for (let liIdx = 0; liIdx < $topLis.length; liIdx++) {
        const $li = $($topLis[liIdx]);
        if ($li.hasClass('eng')) {
          const $liVn = $li.next('li.vn');
          items.push({ en: cleanText($li.text()), vi: cleanText($liVn.length ? $liVn.text() : $li.text()) });
        } else if ($li.hasClass('vn')) {
          continue;
        } else {
          const $next = $li.next('li');
          if ($next.length && !$next.hasClass('eng') && !$next.hasClass('vn')) {
            const curText = cleanText($li.clone().children('ul, ol').remove().end().text());
            const nextText = cleanText($next.clone().children('ul, ol').remove().end().text());
            const curHasVi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(curText);
            const nextHasVi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(nextText);
            if (!curHasVi && nextHasVi) { items.push({ en: curText, vi: nextText }); liIdx++; continue; }
          }
          const $enChild = $li.find('> .eng, > span.eng, > p.eng');
          const $vnChild = $li.find('> .vn, > span.vn, > p.vn');
          if ($enChild.length || $vnChild.length) {
            items.push({ en: cleanText($enChild.text() || $li.text()), vi: cleanText($vnChild.text() || $enChild.text() || $li.text()) });
          } else {
            const clone = $li.clone(); clone.children('ul, ol').remove();
            const t = cleanText(clone.text());
            items.push({ en: t, vi: t });
          }
        }
      }

      blocks.push({
        id: $el.attr('id') || 'list', type: 'list', ordered: $el.is('ol'),
        listHtmlVi: rewriteInlineImgUrls(generateListHtml($el, 'vi'), 'vi'),
        listHtmlEn: rewriteInlineImgUrls(generateListHtml($el, 'en'), 'en'),
        listHtmlBilingual: rewriteInlineImgUrls(generateListHtml($el, 'bilingual'), 'bilingual'),
        items
      });
      return;
    }

    if ($el.is('dl')) {
      processedEls.add(el);
      const terms = [];
      $el.find('dt.eng').each((_, dt) => {
        const $dtVn = $(dt).next('dt.vn');
        const $ddEng = $(dt).nextAll('dd.eng').first();
        const $ddVn = $ddEng.next('dd.vn');
        const defEnVal = $ddEng.find('math').length > 0 ? ($ddEng.html() || '').trim() : cleanText($ddEng.text());
        const defViVal = $ddVn.length ? ($ddVn.find('math').length > 0 ? ($ddVn.html() || '').trim() : cleanText($ddVn.text())) : defEnVal;
        terms.push({ termEn: cleanText($(dt).text()), termVi: cleanText($dtVn.text() || $(dt).text()), defEn: defEnVal, defVi: defViVal || defEnVal });
      });
      if (terms.length > 0) blocks.push({ id: $el.attr('id') || 'glossary-list', type: 'definition-list', terms });
      return;
    }

    $el.children().each((_, child) => processElement(child));
  }

  $('body').children().each((_, el) => processElement(el));
  return blocks;
}

function pruneUnusedBookAssets(bookSlug, booksBase, assetsBase) {
  const bookAssetsDir = path.join(assetsBase, bookSlug);
  const bookDataDir = path.join(booksBase, bookSlug);
  if (!fs.existsSync(bookAssetsDir) || !fs.existsSync(bookDataDir)) return;

  const referenced = new Set();
  const prefix = `assets/${bookSlug}/`;
  function scanJson(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanJson(full);
      else if (entry.name.endsWith('.json')) {
        const raw = fs.readFileSync(full, 'utf8');
        const cleaned = raw.replace(/data-original-src=(?:\\?"[^"\\]*\\?"|'[^']*')/g, '');
        const matches = cleaned.match(/assets\/[A-Za-z0-9._/%-]+/g) || [];
        for (const m of matches) {
          if (m.startsWith(prefix)) referenced.add(m.slice(prefix.length));
        }
      }
    }
  }
  scanJson(bookDataDir);

  let removed = 0, kept = 0;
  function pruneDir(dir, rel = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        pruneDir(full, r);
        if (fs.existsSync(full) && fs.readdirSync(full).length === 0) fs.rmdirSync(full);
      } else if (referenced.has(r)) {
        kept++;
      } else {
        fs.unlinkSync(full);
        removed++;
      }
    }
  }
  pruneDir(bookAssetsDir);
  console.log(`[Assets Prune] ${bookSlug}: Giữ ${kept} ảnh đang dùng, dọn ${removed} ảnh thừa/đã thay thế.`);
}

async function buildBook(bookSlug, args) {
  const botBase = resolveBotDir(args.out || args['bot-dir']);
  const booksBase = path.join(botBase, 'data', 'books');
  const assetsBase = path.join(botBase, 'assets');
  fs.mkdirSync(booksBase, { recursive: true });
  fs.mkdirSync(assetsBase, { recursive: true });

  const catalog = loadExistingBooksCatalog(booksBase);
  const existingEntry = catalog.find(b => b.slug === bookSlug);
  const bookDir = resolveBookDir(bookSlug, args['books-root']);
  const bookDef = buildBookDef(bookSlug, bookDir, existingEntry);
  const source = resolveBookSource(bookDef, bookDir, args);

  console.log(`\n======================================================`);
  console.log(`🏗️  BUILD BỘT CLEAN JSON v2.1: ${bookDef.titleVi} (${bookSlug})`);
  console.log(`   Nguồn HTML : [${source.mode}] ${source.srcDir}`);
  console.log(`   Đích BỘT   : ${botBase}`);
  console.log(`======================================================`);

  syncBookAssets(bookDef, bookDir, source, assetsBase);
  syncBookGlossary(bookDef, bookDir, source, booksBase);

  const { cleanToc, chapterTitlesFromPages } = getBookToc(bookDef, bookDir, source, booksBase, Boolean(args['allow-prep']));
  const chapters = buildChaptersTree(cleanToc, bookDef, chapterTitlesFromPages);

  const { customChapterTitles, ...publicBookDef } = bookDef;
  const meta = {
    ...publicBookDef,
    totalChapters: chapters.length,
    totalSections: cleanToc.length,
    chapters
  };
  const bookDataDir = path.join(booksBase, bookSlug);
  fs.writeFileSync(path.join(bookDataDir, 'meta.json'), JSON.stringify(meta, null, 2));

  const changelogPath = path.join(bookDataDir, 'changelog.json');
  if (!fs.existsSync(changelogPath)) {
    fs.writeFileSync(changelogPath, JSON.stringify([{
      id: `log_${bookSlug}_v2_1`,
      bookSlug,
      sectionSlug: cleanToc[0]?.slug || '',
      version: 'v2.1',
      versionName: 'Bản dịch chuẩn hóa Phase 2 (Zero-HITL)',
      timestamp: new Date().toISOString(),
      agent: 'OpenStax Pipeline v2.1',
      type: 'INITIAL_IMPORT',
      blockId: 'ALL',
      targetText: '',
      replacementText: '',
      summary: `Biên dịch toàn bộ ${cleanToc.length} mục sách ${bookDef.titleVi} sang Clean JSON chuẩn hóa`,
      status: 'BASELINE'
    }], null, 2));
  }

  let converted = 0, totalBlocks = 0;
  for (const item of cleanToc) {
    const htmlPath = item._absHtmlPath;
    if (!htmlPath || !fs.existsSync(htmlPath)) {
      console.warn(`[Missing File] ${bookSlug}: ${htmlPath}`);
      continue;
    }
    const chapterDir = path.join(bookDataDir, item.chapter);
    fs.mkdirSync(chapterDir, { recursive: true });
    const blocks = parseSection(htmlPath, bookSlug, botBase, assetsBase);
    fs.writeFileSync(path.join(chapterDir, `${item.slug}.json`), JSON.stringify({
      slug: item.slug,
      bookSlug,
      chapter: item.chapter,
      titleVi: item.title,
      totalBlocks: blocks.length,
      blocks
    }, null, 2));
    converted++;
    totalBlocks += blocks.length;
  }
  console.log(`[Sections] ${bookSlug}: Đã chuyển đổi ${converted}/${cleanToc.length} trang (${totalBlocks} blocks).`);

  pruneUnusedBookAssets(bookSlug, booksBase, assetsBase);

  // Cập nhật hoặc chèn mới vào master books.json (bảo toàn 100% các sách hiện có)
  const idx = catalog.findIndex(b => b.slug === bookSlug);
  if (idx >= 0) catalog[idx] = meta;
  else catalog.push(meta);
  fs.writeFileSync(path.join(booksBase, 'books.json'), JSON.stringify(catalog, null, 2));
  console.log(`[Catalog] Đã cập nhật ${path.join(booksBase, 'books.json')} (${catalog.length} đầu sách).`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.book) {
    console.error('Cách dùng: node build_bot_v2.js --book <slug> [--out <bot-dir>] [--books-root <dir>] [--src <html-dir>] [--allow-prep]');
    process.exit(1);
  }
  await buildBook(String(args.book).toLowerCase(), args);
}

if (require.main === module) {
  main().catch(err => {
    console.error('❌ Build thất bại:', err.message || err);
    process.exit(1);
  });
}

module.exports = { buildBook, parseSection };

