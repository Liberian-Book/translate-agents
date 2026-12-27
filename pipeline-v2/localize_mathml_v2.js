#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/localize_mathml_v2.js
 * Bước 4B (100% Deterministic): Chuẩn hóa MathML & Định dạng Số/Tiền tệ/Chỉ số
 * RIÊNG TRÊN VẾ TIẾNG VIỆT (0 byte chạm vào cột tiếng Anh!).
 *
 * Khắc phục toàn bộ lỗi MathML biên tập viên tìm thấy ở Vật lý 1, Giải tích 1,
 * Hóa học 2e, Sinh học 2e, Thống kê 2e, Tài chính, Kinh tế, KH Dữ liệu:
 *   1. Gỡ bỏ <mjx-container> thừa về <math> chuẩn (tránh nhân đôi công thức).
 *   2. Strip <annotation-xml encoding="MathML-Content"> & <annotation> gây hiển thị lặp đôi.
 *   3. Đổi dấu chấm thập phân (.) → dấu phẩy (,) trong <mn>, <mtext>, và cả số tách nút (<mn>46</mn><mo>.</mo><mn>75</mn>).
 *   4. Đổi dấu phẩy hàng nghìn (,) → dấu chấm (.) cho số ≥4 chữ số trong <mn>/<mtext>.
 *   5. Đổi dấu phẩy ngăn cách tọa độ/danh sách thập phân → dấu chấm phẩy (;).
 *   6. Đổi ký hiệu "$" trong công thức → "USD" đặt sau số (tránh dính chữ).
 *   7. Việt hóa toàn bộ chỉ số & từ tiếng Anh trong <mtext>, <mi> đa ký tự và <mi> tách lẻ
 *      theo bảng ánh xạ chung + <book>/formula_subscripts.json (giữ nguyên ký hiệu SI/toán quốc tế).
 *   8. Xóa dấu câu lặp ngay sau </math> (,, hoặc ..).
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/localize_mathml_v2.js --book <slug> --target bot-json [--apply]
 */

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, resolveBookDir, resolveBotDir } = require('./paths_v2');
const cheerio = require(path.join(REPO_ROOT, 'node_modules/cheerio'));

// Whitelist ký hiệu toán học / SI / hóa học quốc tế KHÔNG BAO GIỜ dịch
const KEEP_MATH_IDENTIFIERS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'ln', 'log', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'dim', 'ker', 'deg', 'gcd', 'lcm',
  'mod', 'sgn', 'arg', 'Re', 'Im', 'rms', 'atm', 'mol', 'mmol', 'kcal', 'cal', 'kJ', 'mL', 'uL',
  'cm', 'mm', 'km', 'nm', 'um', 'pm', 'kg', 'mg', 'ug', 'ng', 'Hz', 'kHz', 'MHz', 'GHz', 'Pa',
  'kPa', 'MPa', 'mmHg', 'mV', 'kV', 'mA', 'uA', 'rad', 'sr', 'dB', 'amu', 'pH', 'pOH', 'pKa', 'pKb',
  'Ksp', 'Ka', 'Kb', 'Kw', 'Kc', 'Kp', 'Kf', 'DNA', 'RNA', 'ATP', 'ADP', 'NAD', 'NADH', 'GDP',
  'GNP', 'CPI', 'NPV', 'IRR', 'WACC', 'CAPM', 'ROI', 'ROE', 'ROA', 'EPS', 'PV', 'FV', 'PMT',
  'APR', 'EAR', 'YTM', 'DDM', 'DCF', 'MC', 'MR', 'ATC', 'AVC', 'AFC', 'AD', 'AS', 'SRAS', 'LRAS',
  'MPC', 'MPS', 'SD', 'SE', 'IQR', 'df', 'ANOVA', 'SSE', 'SSR', 'SST', 'USD', 'SI', 'IUPAC', 'STP'
]);

// Bảng ánh xạ chỉ số & từ tiếng Anh phổ biến trong <mtext>/<mi> (mở rộng thêm từ <book>/formula_subscripts.json)
const DEFAULT_MATH_TEXT_MAP = {
  'net': 'tổng',
  'total': 'tổng',
  'tot': 'tổng',
  'ave': 'tb',
  'avg': 'tb',
  'average': 'trung bình',
  'ext': 'ngoài',
  'int': 'trong',
  'initial': 'ban đầu',
  'final': 'cuối',
  'const': 'hằng số',
  'constant': 'hằng số',
  'and': 'và',
  'or': 'hoặc',
  'if': 'nếu',
  'for': 'với',
  'where': 'trong đó',
  'so': 'nên',
  'therefore': 'do đó',
  'since': 'vì',
  'when': 'khi',
  'to': 'đến',
  'from': 'từ',
  'of': 'của',
  'on': 'trên',
  'in': 'trong',
  'top': 'trên',
  'bottom': 'dưới',
  'left': 'trái',
  'right': 'phải',
  'earth': 'Trái Đất',
  'sun': 'Mặt Trời',
  'moon': 'Mặt Trăng',
  'liter': 'lít',
  'liters': 'lít',
  'hour': 'giờ',
  'hours': 'giờ',
  'day': 'ngày',
  'days': 'ngày',
  'year': 'năm',
  'years': 'năm',
  'mile': 'dặm',
  'miles': 'dặm',
  'second': 'giây',
  'seconds': 'giây',
  'minute': 'phút',
  'minutes': 'phút',
  'revolutions': 'vòng',
  'rev': 'vòng',
  'undefined': 'không xác định',
  'does not exist': 'không tồn tại',
  'true': 'đúng',
  'false': 'sai',
  'yes': 'có',
  'no': 'không'
};

function loadBookSubscriptMap(bookSlug, booksRoot) {
  const merged = { ...DEFAULT_MATH_TEXT_MAP };
  const customPath = path.join(resolveBookDir(bookSlug, booksRoot), 'formula_subscripts.json');
  if (fs.existsSync(customPath)) {
    const custom = JSON.parse(fs.readFileSync(customPath, 'utf8'));
    for (const [k, v] of Object.entries(custom)) {
      merged[k.toLowerCase()] = v;
    }
  }
  return merged;
}

function formatNumberVi(str) {
  let s = String(str);
  // Dùng dấu tạm \uE001 cho dấu chấm hàng nghìn để bước thập phân không ghi đè ngược
  // 1. Số có cả dấu phẩy hàng nghìn và dấu chấm thập phân kiểu Anh: 12,345.67 → 12.345,67
  s = s.replace(/\b(\d{1,3}(?:,\d{3})+)\.(\d+)\b/g, (_, intPart, dec) => `${intPart.replace(/,/g, '\uE001')},${dec}`);
  // 2. Số hàng nghìn kiểu Anh không có thập phân: 10,000 → 10.000
  s = s.replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, m => m.replace(/,/g, '\uE001'));
  // 3. Số thập phân kiểu Anh: 0.79, 6.371 → 0,79, 6,371 (tránh phiên bản 1.2.3 và số đã có dấu phẩy thập phân 12.345,67)
  s = s.replace(/(^|[^\d.,])(\d+)\.(\d+)(?![\d.,])/g, '$1$2,$3');
  s = s.replace(/\uE001/g, '.');
  // 4. Ký hiệu $ đứng trước số: $500 → 500 USD, $12.500,50 → 12.500,50 USD
  s = s.replace(/\$\s*(\d[\d.,]*)/g, '$1 USD');
  return s;
}

/**
 * Chuẩn hóa 1 đoạn HTML tiếng Việt (chứa <math> / <mjx-container>).
 * Tuyệt đối KHÔNG gọi hàm này lên trường tiếng Anh (EN)!
 */
function localizeMathHtmlVi(html, subMap = DEFAULT_MATH_TEXT_MAP) {
  if (!html || (!html.includes('<math') && !html.includes('<mjx-container'))) return { html, changes: 0 };

  let changes = 0;
  const $ = cheerio.load(`<div id="__mroot">${html}</div>`, { xmlMode: false });

  // 1. Gỡ <mjx-container> giữ lại <math> thuần bên trong <mjx-assistive-mml>
  $('#__mroot mjx-container').each((_, el) => {
    const $mjx = $(el);
    const $mml = $mjx.find('mjx-assistive-mml math').first();
    if ($mml.length) {
      $mjx.replaceWith($.html($mml));
      changes++;
    }
  });

  // 2. Strip <annotation-xml> & <annotation> gây nhân đôi công thức
  $('#__mroot math annotation-xml, #__mroot math annotation').each((_, el) => {
    $(el).remove();
    changes++;
  });

  // 3. Xử lý từng thẻ <math>
  $('#__mroot math').each((_, mathEl) => {
    const $math = $(mathEl);

    // 3a. Gộp số thập phân bị tách nút: <mn>46</mn><mo>.</mo><mn>75</mn> → <mn>46,75</mn>
    $math.find('mo').each((_, moEl) => {
      const $mo = $(moEl);
      if ($mo.text().trim() === '.') {
        const prev = moEl.prev;
        const next = moEl.next;
        if (prev && prev.name === 'mn' && next && next.name === 'mn') {
          const merged = `${$(prev).text().trim()},${$(next).text().trim()}`;
          $(prev).text(merged);
          $mo.remove();
          $(next).remove();
          changes++;
        }
      }
    });

    // 3b. Đổi số thập phân, hàng nghìn và $ trong <mn>
    let hasDecimalInMath = false;
    $math.find('mn').each((_, mnEl) => {
      const $mn = $(mnEl);
      const orig = $mn.text();
      const next = formatNumberVi(orig);
      if (next !== orig) {
        $mn.text(next);
        changes++;
      }
      if (/\d,\d/.test(next)) hasDecimalInMath = true;
    });

    // 3c. Đổi <mo>$</mo><mn>X</mn> → <mn>X</mn><mspace width="0.2em"/><mtext>USD</mtext>
    $math.find('mo').each((_, moEl) => {
      const $mo = $(moEl);
      if ($mo.text().trim() === '$') {
        const next = moEl.next;
        if (next && (next.name === 'mn' || next.name === 'mrow')) {
          $mo.remove();
          $(next).after('<mspace width="0.2em"></mspace><mtext>USD</mtext>');
          changes++;
        }
      }
    });

    // 3d. Nếu công thức chứa số thập phân (dấu phẩy), đổi dấu phẩy ngăn cách phần tử <mo>,</mo> thành <mo>;</mo>
    if (hasDecimalInMath) {
      $math.find('mo').each((_, moEl) => {
        const $mo = $(moEl);
        if ($mo.text().trim() === ',') {
          // Không đổi dấu phẩy cuối cùng nằm ở ngoài cùng của phương trình (dấu ngắt câu)
          const isTrailingPunct = !moEl.next && $mo.parent().is('math, mrow:last-child');
          if (!isTrailingPunct) {
            $mo.text(';');
            changes++;
          }
        }
      });
    }

    // 3e. Dịch chữ & chuẩn hóa số trong <mtext> và <mi> đa ký tự
    $math.find('mtext, mi').each((_, el) => {
      const $el = $(el);
      const raw = $el.text();
      const trimmed = raw.trim();
      if (!trimmed) return;
      if (KEEP_MATH_IDENTIFIERS.has(trimmed)) return;
      // Bỏ qua biến 1 ký tự đơn
      if (el.name === 'mi' && trimmed.length <= 1) return;

      let updated = formatNumberVi(raw);
      const keyLower = trimmed.toLowerCase();
      if (subMap[keyLower]) {
        const lead = raw.match(/^\s*/)[0];
        const trail = raw.match(/\s*$/)[0];
        updated = lead + subMap[keyLower] + trail;
      } else if (el.name === 'mtext' && /[a-zA-Z]{2,}/.test(updated)) {
        // Thay từng từ đơn khớp bảng trong mtext nhiều từ (vd: "150,7 liters" → "150,7 lít")
        updated = updated.replace(/\b([A-Za-z]{2,})\b/g, (word) => {
          if (KEEP_MATH_IDENTIFIERS.has(word)) return word;
          return subMap[word.toLowerCase()] || word;
        });
      }
      if (updated !== raw) {
        $el.text(updated);
        changes++;
      }
    });
  });

  let out = $('#__mroot').html() || '';

  // 4. Xóa dấu câu lặp ngay sau </math> (vd: </math>., hoặc </math>,, hoặc </math>..)
  const cleanedPunct = out.replace(/(<\/math>\s*)([.,;])\s*\2+/g, '$1$2');
  if (cleanedPunct !== out) {
    out = cleanedPunct;
    changes++;
  }

  return { html: out, changes };
}

/**
 * Áp dụng chuẩn hóa MathML chỉ lên các vế TIẾNG VIỆT trong một block BỘT JSON
 * (kể cả chế độ Song ngữ *Bilingual, bảo toàn 100% nút EN!).
 */
function localizeBlockMathVi(block, subMap) {
  let totalChanges = 0;

  const runField = (obj, key) => {
    if (typeof obj?.[key] === 'string' && (obj[key].includes('<math') || obj[key].includes('<mjx-container'))) {
      const r = localizeMathHtmlVi(obj[key], subMap);
      if (r.changes > 0) {
        obj[key] = r.html;
        totalChanges += r.changes;
      }
    }
  };

  for (const k of ['vi', 'viHtml', 'captionVi', 'titleVi', 'bodyHtmlVi', 'listHtmlVi', 'tableHtmlVi']) {
    runField(block, k);
  }
  if (Array.isArray(block.paragraphs)) block.paragraphs.forEach(p => runField(p, 'vi'));
  if (Array.isArray(block.items)) block.items.forEach(it => runField(it, 'vi'));
  if (Array.isArray(block.headers)) block.headers.forEach(h => { runField(h, 'vi'); runField(h, 'viHtml'); });
  if (Array.isArray(block.rows)) {
    block.rows.forEach(row => {
      if (Array.isArray(row)) row.forEach(c => { runField(c, 'vi'); runField(c, 'viHtml'); });
    });
  }
  if (Array.isArray(block.terms)) block.terms.forEach(t => { runField(t, 'termVi'); runField(t, 'defVi'); });

  // Chỉ cập nhật vế tiếng Việt bên trong *Bilingual, giữ nguyên 100% các nút .eng/.sub-en/.cell-en/.th-en/.col-en
  for (const bk of ['bodyHtmlBilingual', 'listHtmlBilingual', 'tableHtmlBilingual']) {
    if (typeof block[bk] === 'string' && (block[bk].includes('<math') || block[bk].includes('<mjx-container'))) {
      const $ = cheerio.load(`<div id="__bi">${block[bk]}</div>`, { xmlMode: false });
      let biChanged = false;
      $('#__bi .vn, #__bi .sub-vi, #__bi .cell-vi, #__bi .th-vi, #__bi .col-vn').each((_, el) => {
        const $el = $(el);
        const r = localizeMathHtmlVi($el.html() || '', subMap);
        if (r.changes > 0) {
          $el.html(r.html);
          totalChanges += r.changes;
          biChanged = true;
        }
      });
      if (biChanged) block[bk] = $('#__bi').html() || block[bk];
    }
  }

  return totalChanges;
}

function main() {
  const args = {};
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i].startsWith('--')) {
      const k = process.argv[i].slice(2);
      args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
    }
  }
  if (!args.book) {
    console.error('Cách dùng: node localize_mathml_v2.js --book <slug> [--apply]');
    process.exit(1);
  }

  const subMap = loadBookSubscriptMap(args.book, args['books-root']);
  const dataDir = path.join(resolveBotDir(args['bot-dir']), 'data/books', args.book);
  if (!fs.existsSync(dataDir)) {
    console.error(`❌ Không tìm thấy dữ liệu BỘT tại ${dataDir}`);
    process.exit(1);
  }

  let filesTouched = 0, totalChanges = 0;
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.json') && !['toc.json', 'meta.json', 'glossary.json', 'changelog.json', 'comments.json'].includes(e.name)) {
        const page = JSON.parse(fs.readFileSync(full, 'utf8'));
        let fileChanges = 0;
        for (const b of page.blocks || []) {
          fileChanges += localizeBlockMathVi(b, subMap);
        }
        if (fileChanges > 0) {
          filesTouched++;
          totalChanges += fileChanges;
          if (args.apply) fs.writeFileSync(full, JSON.stringify(page, null, 2), 'utf8');
        }
      }
    }
  }
  walk(dataDir);

  console.log(`🧮 [MathML Localizer v2] ${args.book} (${args.apply ? 'APPLIED' : 'DRY-RUN'}): ${totalChanges} chỉnh sửa trên ${filesTouched} trang (0 byte chạm cột EN).`);
}

if (require.main === module) main();
module.exports = { localizeMathHtmlVi, localizeBlockMathVi, formatNumberVi, KEEP_MATH_IDENTIFIERS, DEFAULT_MATH_TEXT_MAP };

