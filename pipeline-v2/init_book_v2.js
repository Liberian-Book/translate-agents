#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/init_book_v2.js
 * Bước 0 (Zero-HITL): Tự động khởi tạo <book>/book-style-sheet.json từ Domain Truth Packs.
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/init_book_v2.js \
 *     --slug calculus-volume-2 \
 *     --title-en "Calculus Volume 2" \
 *     --title-vi "Giải tích (Tập 2)" \
 *     --domains toan-hoc \
 *     --url https://openstax.org/books/calculus-volume-2/pages/preface
 */

const fs = require('fs');
const path = require('path');
const { STANDARDS_DIR, resolveBookDir } = require('./paths_v2');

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

function validateAndNormalizeTitleVi(titleVi) {
  const warnings = [];
  let t = String(titleVi || '').normalize('NFC').trim();
  if (!t) throw new Error('Thiếu --title-vi');

  // Chặn định dạng ấn bản cũ (2e), (3e), (Tái bản lần thứ N)
  t = t.replace(/\(\s*(\d+)\s*e\s*\)/gi, (_, n) => {
    warnings.push(`Chuẩn hóa "(${n}e)" → "(Ấn bản ${n})" theo file 01`);
    return `(Ấn bản ${n})`;
  });
  t = t.replace(/\(\s*tái bản lần(?: thứ)?\s*(\d+)\s*\)/gi, (_, n) => {
    warnings.push(`Chuẩn hóa "(Tái bản lần ${n})" → "(Ấn bản ${n})" theo file 01`);
    return `(Ấn bản ${n})`;
  });
  // Chặn số tập chưa đặt trong ngoặc
  t = t.replace(/(?<!\()\b[Tt]ập\s+(\d+)\b(?!\))/g, (_, n) => {
    warnings.push(`Chuẩn hóa "tập ${n}" → "(Tập ${n})" theo file 01`);
    return `(Tập ${n})`;
  });
  // Kiểm tra quy tắc "Nhập môn <Ngành>" / "Nguyên lý <Ngành>"
  for (const prefix of ['Nhập môn ', 'Nguyên lý ']) {
    if (t.startsWith(prefix)) {
      const rest = t.slice(prefix.length);
      if (rest && rest[0] === rest[0].toLowerCase()) {
        warnings.push(`Viết hoa chữ cái đầu tên ngành sau "${prefix.trim()}" theo file 01`);
        t = prefix + rest[0].toUpperCase() + rest.slice(1);
      }
    }
  }
  return { titleVi: t, warnings };
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.slug && args.url) {
    const m = String(args.url).match(/\/books\/([^/]+)/i);
    if (m) args.slug = m[1].toLowerCase();
  }
  if (!args.slug || !args['title-en'] || !args['title-vi'] || !args.domains) {
    console.error('Cách dùng: node init_book_v2.js --slug <slug> --title-en "<EN>" --title-vi "<VI>" --domains <slug1,slug2> [--url <openstax-url>] [--description-vi "<mô tả>"] [--books-root <dir>]');
    process.exit(1);
  }

  const globalRules = JSON.parse(fs.readFileSync(path.join(STANDARDS_DIR, 'global-style-rules.json'), 'utf8'));
  const validDomainMap = new Map(globalRules.openstaxCategories.map(c => [c.fieldSlug, c]));

  const domainSlugs = String(args.domains).split(',').map(s => s.trim()).filter(Boolean);
  for (const d of domainSlugs) {
    if (!validDomainMap.has(d)) {
      console.error(`❌ Lĩnh vực không hợp lệ: "${d}". Chỉ chấp nhận: ${[...validDomainMap.keys()].join(', ')}`);
      process.exit(1);
    }
  }

  const { titleVi, warnings } = validateAndNormalizeTitleVi(args['title-vi']);
  for (const w of warnings) console.warn(`⚠️  ${w}`);

  // Hợp nhất chuẩn chuyên ngành & danh sách phiên âm cũ bị cấm từ các Kho Lĩnh vực
  const domainStandards = [];
  const prohibitedLegacyTerms = new Set();
  const domainGlossaryFiles = [];

  for (const d of domainSlugs) {
    const dgPath = path.join(STANDARDS_DIR, 'domain-glossaries', `${d}.json`);
    if (fs.existsSync(dgPath)) {
      const dg = JSON.parse(fs.readFileSync(dgPath, 'utf8'));
      domainGlossaryFiles.push(`standards/domain-glossaries/${d}.json`);
      (dg.standards || []).forEach(s => domainStandards.push(`[${dg.domainNameVi}] ${s}`));
      (dg.prohibitedLegacyTerms || []).forEach(t => prohibitedLegacyTerms.add(t));
    }
  }

  const bookDir = resolveBookDir(args.slug, args['books-root']);
  fs.mkdirSync(bookDir, { recursive: true });

  const primaryDomain = validDomainMap.get(domainSlugs[0]);
  const styleSheet = {
    version: '2.1.0',
    mode: 'ZERO_HITL_AUTONOMOUS',
    generatedAt: new Date().toISOString(),
    book: {
      slug: args.slug,
      titleEn: args['title-en'],
      titleVi,
      openstaxUrl: args.url || `https://openstax.org/books/${args.slug}/pages/preface`,
      field: primaryDomain.field,
      fieldSlug: primaryDomain.fieldSlug,
      fields: domainSlugs.map(d => validDomainMap.get(d).field),
      fieldSlugs: domainSlugs,
      badge: args.badge || 'Mới ra mắt',
      descriptionVi: args['description-vi'] || `Giáo trình học thuật OpenStax: ${titleVi}.`,
      status: 'raw_translated'
    },
    domainTruthPacks: {
      systemTermsFile: 'standards/system-terms.json',
      globalStyleRulesFile: 'standards/global-style-rules.json',
      domainGlossaryFiles
    },
    domainStandards,
    prohibitedLegacyTerms: [...prohibitedLegacyTerms],
    lockedOverrides: {
      currency: globalRules.currency.lockedFormat,
      numbersAndUnits: globalRules.numbersAndUnits,
      orthographyIY: globalRules.languageAndStyle.orthographyIY,
      usNaming: globalRules.languageAndStyle.usNaming,
      forbidEmDash: true,
      prefaceWelcome: (globalRules.threeRegionStructure.frontMatter.prefaceTemplates?.welcomePattern || 'Chào mừng bạn đến với {titleVi}, một học liệu của OpenStax.').replace('{titleVi}', titleVi),
      doNotTranslateZones: globalRules.doNotTranslateZones
    },
    customBookSystemTerms: {},
    customBookNotes: []
  };

  const outPath = path.join(bookDir, 'book-style-sheet.json');
  fs.writeFileSync(outPath, JSON.stringify(styleSheet, null, 2), 'utf8');
  console.log(`✅ Đã khởi tạo Book Style Sheet v2.1: ${outPath}`);
  console.log(`   - Tên chuẩn: ${titleVi} (${args['title-en']})`);
  console.log(`   - Lĩnh vực: ${styleSheet.book.fields.join(', ')}`);
  console.log(`   - Kế thừa Kho Glossary: ${domainGlossaryFiles.join(', ')}`);
  console.log(`   - Từ phiên âm cũ bị cấm: ${styleSheet.prohibitedLegacyTerms.length} mục`);
}

if (require.main === module) main();
module.exports = { validateAndNormalizeTitleVi };

