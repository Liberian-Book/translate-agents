#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/image_pipeline_v2.js
 * Bước 5 (Zero-HITL): Bộ công cụ Dịch & Kiểm định Hình ảnh Chuẩn 13 Tiêu chí.
 *
 * Hợp nhất toàn bộ công nghệ tối ưu nhất cuối tháng 12/2026:
 *   - Kiểm kê 100% ảnh toàn sách (gồm cả ảnh không đánh số, ảnh công thức/bảng nội tuyến,
 *     ảnh trong Callout, Bảng, Lời giải Ví dụ, Bài tập, Đáp án, Phụ lục).
 *   - Multi-mode Seamless Inpainting (horizontal / vertical / bilinear / median từ bio2e_audit2_lib.js
 *     + Selective Ink-Only Harmonic Diffusion từ wh2_img_utils.js) — CẤM dán hộp trắng đục & CẤM OCR fallback!
 *   - Kết xuất chữ Vector SVG qua Headless Chrome/Puppeteer với sharp.cache(false), khóa 100% W×H gốc.
 *   - Xuất Contact Sheets 3×3 (EN gốc | VI mới) cho 100% ảnh .vi.webp phục vụ Vision Critic AI tự kiểm duyệt (tối đa 2 vòng auto-retry).
 *
 * Cách dùng:
 *   node translate-agents/pipeline-v2/image_pipeline_v2.js --inventory      --book <slug>
 *   node translate-agents/pipeline-v2/image_pipeline_v2.js --contact-sheets --book <slug>
 *   node translate-agents/pipeline-v2/image_pipeline_v2.js --verify         --book <slug>
 */

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, resolveBookDir, resolveBotDir, loadSharp: _loadSharp, detectChromeExecutable } = require('./paths_v2');

function loadSharp() {
  const s = _loadSharp();
  if (!s) throw new Error('Không tìm thấy module sharp. Hãy chạy `npm install` trong translate-agents.');
  s.cache(false); // Chống lỗi cache ảnh cũ khi render lặp
  return s;
}

function loadPuppeteer() {
  return require(path.join(REPO_ROOT, 'node_modules/puppeteer'));
}

function median(arr) {
  if (!arr.length) return 255;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Multi-mode Seamless Box Inpainting (horizontal, vertical, bilinear, median)
 * trên ảnh gốc EN OpenStax — KHÔNG BAO GIỜ dùng hộp trắng che cắt nét vẽ.
 */
async function inpaintBoxes(enPath, boxes) {
  const sharp = loadSharp();
  const { data, info } = await sharp(enPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const buf = Buffer.from(data);

  for (const b of boxes || []) {
    const x0 = Math.max(0, Math.round(b.x));
    const x1 = Math.min(W - 1, Math.round(b.x + b.w));
    const y0 = Math.max(0, Math.round(b.y));
    const y1 = Math.min(H - 1, Math.round(b.y + b.h));
    if (x1 <= x0 || y1 <= y0) continue;
    const mode = b.mode || 'vertical';

    if (mode === 'horizontal') {
      const lx0 = Math.max(2, x0), lx1 = Math.min(W - 3, x1);
      const span = Math.max(1, lx1 - lx0);
      for (let y = y0; y <= y1; y++) {
        const iL1 = (y * W + (lx0 - 2)) * 4, iL2 = (y * W + (lx0 - 1)) * 4;
        const iR1 = (y * W + (lx1 + 1)) * 4, iR2 = (y * W + (lx1 + 2)) * 4;
        const L = [(buf[iL1] + buf[iL2]) / 2, (buf[iL1 + 1] + buf[iL2 + 1]) / 2, (buf[iL1 + 2] + buf[iL2 + 2]) / 2];
        const R = [(buf[iR1] + buf[iR2]) / 2, (buf[iR1 + 1] + buf[iR2 + 1]) / 2, (buf[iR1 + 2] + buf[iR2 + 2]) / 2];
        for (let x = lx0; x <= lx1; x++) {
          const t = (x - lx0) / span;
          const idx = (y * W + x) * 4;
          buf[idx] = Math.round(L[0] * (1 - t) + R[0] * t);
          buf[idx + 1] = Math.round(L[1] * (1 - t) + R[1] * t);
          buf[idx + 2] = Math.round(L[2] * (1 - t) + R[2] * t);
        }
      }
    } else if (mode === 'vertical') {
      const ly0 = Math.max(2, y0), ly1 = Math.min(H - 3, y1);
      const span = Math.max(1, ly1 - ly0);
      for (let x = x0; x <= x1; x++) {
        const iT1 = ((ly0 - 2) * W + x) * 4, iT2 = ((ly0 - 1) * W + x) * 4;
        const iB1 = ((ly1 + 1) * W + x) * 4, iB2 = ((ly1 + 2) * W + x) * 4;
        const top = [(buf[iT1] + buf[iT2]) / 2, (buf[iT1 + 1] + buf[iT2 + 1]) / 2, (buf[iT1 + 2] + buf[iT2 + 2]) / 2];
        const bot = [(buf[iB1] + buf[iB2]) / 2, (buf[iB1 + 1] + buf[iB2 + 1]) / 2, (buf[iB1 + 2] + buf[iB2 + 2]) / 2];
        for (let y = ly0; y <= ly1; y++) {
          const t = (y - ly0) / span;
          const idx = (y * W + x) * 4;
          buf[idx] = Math.round(top[0] * (1 - t) + bot[0] * t);
          buf[idx + 1] = Math.round(top[1] * (1 - t) + bot[1] * t);
          buf[idx + 2] = Math.round(top[2] * (1 - t) + bot[2] * t);
        }
      }
    } else if (mode === 'bilinear') {
      const lx0 = Math.max(2, x0), lx1 = Math.min(W - 3, x1);
      const ly0 = Math.max(2, y0), ly1 = Math.min(H - 3, y1);
      const orig = Buffer.from(buf);
      for (let y = ly0; y <= ly1; y++) {
        for (let x = lx0; x <= lx1; x++) {
          const wL = 1 / (x - lx0 + 1), wR = 1 / (lx1 - x + 1), wT = 1 / (y - ly0 + 1), wB = 1 / (ly1 - y + 1);
          const wSum = wL + wR + wT + wB;
          const iL = (y * W + (lx0 - 1)) * 4, iR = (y * W + (lx1 + 1)) * 4;
          const iT = ((ly0 - 1) * W + x) * 4, iB = ((ly1 + 1) * W + x) * 4;
          const idx = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) {
            buf[idx + c] = Math.round((orig[iL + c] * wL + orig[iR + c] * wR + orig[iT + c] * wT + orig[iB + c] * wB) / wSum);
          }
        }
      }
    } else if (mode === 'median') {
      const rs = [], gs = [], bs = [];
      const pushPx = (px, py) => {
        if (px < 0 || px >= W || py < 0 || py >= H) return;
        const i = (py * W + px) * 4;
        rs.push(buf[i]); gs.push(buf[i + 1]); bs.push(buf[i + 2]);
      };
      for (let x = x0; x <= x1; x++) { pushPx(x, y0 - 1); pushPx(x, y1 + 1); }
      for (let y = y0; y <= y1; y++) { pushPx(x0 - 1, y); pushPx(x1 + 1, y); }
      const R = median(rs), G = median(gs), B = median(bs);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = (y * W + x) * 4;
          buf[idx] = R; buf[idx + 1] = G; buf[idx + 2] = B;
        }
      }
    } else if (mode === 'harmonic') {
      // Harmonic diffusion cho bản đồ / đường cong / nền địa hình
      const mask = new Uint8Array(W * H);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = (y * W + x) * 4;
          // Chỉ tẩy mực chữ tối (ink-selective) nếu có cờ inkThreshold
          if (b.inkThreshold) {
            const lum = 0.299 * buf[idx] + 0.587 * buf[idx + 1] + 0.114 * buf[idx + 2];
            if (lum < b.inkThreshold) mask[y * W + x] = 1;
          } else {
            mask[y * W + x] = 1;
          }
        }
      }
      const indices = [];
      const filled = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) {
        if (!mask[i]) filled[i] = 1;
        else indices.push(i);
      }
      let rem = indices;
      while (rem.length) {
        const nextRem = [], updates = [];
        for (const p of rem) {
          const y = (p / W) | 0, x = p - y * W;
          let rS = 0, gS = 0, bS = 0, cnt = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
              const ni = ny * W + nx;
              if (filled[ni]) {
                const wt = (dx === 0 || dy === 0) ? 2 : 1;
                rS += buf[ni * 4] * wt; gS += buf[ni * 4 + 1] * wt; bS += buf[ni * 4 + 2] * wt; cnt += wt;
              }
            }
          }
          if (cnt) updates.push([p, Math.round(rS / cnt), Math.round(gS / cnt), Math.round(bS / cnt)]);
          else nextRem.push(p);
        }
        if (!updates.length) break;
        for (const [p, r, g, bl] of updates) {
          buf[p * 4] = r; buf[p * 4 + 1] = g; buf[p * 4 + 2] = bl; filled[p] = 1;
        }
        rem = nextRem;
      }
      for (let it = 0; it < 14; it++) {
        const snap = Buffer.from(buf);
        for (const p of indices) {
          const y = (p / W) | 0, x = p - y * W;
          if (x <= 0 || x >= W - 1 || y <= 0 || y >= H - 1) continue;
          for (let c = 0; c < 3; c++) {
            buf[p * 4 + c] = (snap[(p - W) * 4 + c] + snap[(p + W) * 4 + c] + snap[(p - 1) * 4 + c] + snap[(p + 1) * 4 + c] + 2) >> 2;
          }
        }
      }
    }
  }
  return sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

/**
 * Kết xuất lô ảnh từ specs sang .vi.webp bằng Puppeteer Vector SVG, bảo toàn 100% W×H gốc.
 */
async function renderSvgSpecsBatch(bookSlug, specs, outDir, opts = {}) {
  const sharp = loadSharp();
  const puppeteer = loadPuppeteer();
  const rawAssetsDir = path.join(resolveBookDir(bookSlug, opts.booksRoot), 'assets');
  fs.mkdirSync(outDir, { recursive: true });

  const launchOpts = { headless: 'new', args: ['--no-sandbox'] };
  const chromeExe = detectChromeExecutable();
  if (chromeExe) launchOpts.executablePath = chromeExe;
  const browser = await puppeteer.launch(launchOpts);
  const results = [];
  try {
    for (const s of specs) {
      const enPath = path.join(rawAssetsDir, s.rawFile);
      const meta = await sharp(enPath).metadata();
      const W = meta.width, H = meta.height;

      const baseBuf = (s.inpaintBoxes && s.inpaintBoxes.length)
        ? await inpaintBoxes(enPath, s.inpaintBoxes)
        : await sharp(enPath).png().toBuffer();
      const baseB64 = baseBuf.toString('base64');
      const overlaySvg = typeof s.svgOverlay === 'function' ? s.svgOverlay(W, H) : (s.svgOverlay || '');

      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:#fff;}
        svg{display:block;width:${W}px;height:${H}px;}
      </style></head><body>
        <svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
          <image href="data:image/png;base64,${baseB64}" x="0" y="0" width="${W}" height="${H}"/>
          ${overlaySvg}
        </svg>
      </body></html>`;

      const page = await browser.newPage();
      await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
      await page.setContent(html, { waitUntil: 'load' });
      const pngBuf = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } });
      await page.close();

      const stem = s.rawFile.replace(/\.(jpg|jpeg|png|webp)$/i, '');
      const outWebp = path.join(outDir, `${stem}.vi.webp`);
      await sharp(pngBuf).webp({ quality: 92 }).toFile(outWebp);

      const outMeta = await sharp(outWebp).metadata();
      if (outMeta.width !== W || outMeta.height !== H) {
        throw new Error(`Dimension mismatch for ${outWebp}: got ${outMeta.width}x${outMeta.height}, expected ${W}x${H}`);
      }
      results.push({ rawFile: s.rawFile, outWebp, width: W, height: H, bytes: fs.statSync(outWebp).size });
    }
  } finally {
    await browser.close();
  }
  return results;
}

/**
 * Kiểm kê 100% tài sản hình ảnh của 1 cuốn sách trên dữ liệu BỘT JSON
 * (gồm ảnh figure, ảnh nội tuyến trong callout/bảng/lời giải/bài tập/đáp án).
 */
function buildImageInventory(bookSlug, opts = {}) {
  const botDir = resolveBotDir(opts.botDir);
  const bookDir = resolveBookDir(bookSlug, opts.booksRoot);
  const dataDir = path.join(botDir, 'data/books', bookSlug);
  const liveAssets = path.join(botDir, 'assets', bookSlug);
  const rawAssets = path.join(bookDir, 'assets');
  if (!fs.existsSync(dataDir)) throw new Error(`Không tìm thấy ${dataDir}`);

  const imgMap = new Map();
  const externalUrls = [];
  const relativeBroken = [];

  function recordRef(src, pageRel, context) {
    if (!src) return;
    if (/^https?:\/\//i.test(src)) {
      externalUrls.push({ pageRel, context, src });
      return;
    }
    if (src.startsWith('../assets/')) {
      relativeBroken.push({ pageRel, context, src });
    }
    const base = path.basename(src);
    if (!imgMap.has(base)) {
      const stem = base.replace(/\.vi\.webp$|\.(jpg|jpeg|png|webp)$/i, '');
      const hasVi = fs.existsSync(path.join(liveAssets, `${stem}.vi.webp`));
      const liveExists = fs.existsSync(path.join(liveAssets, base));
      const rawCand = ['.jpg', '.jpeg', '.png', '.webp'].map(e => `${stem}${e}`).find(f => fs.existsSync(path.join(rawAssets, f)));
      imgMap.set(base, {
        file: base,
        stem,
        isViWebp: base.endsWith('.vi.webp'),
        hasViWebp: hasVi,
        liveExists,
        rawFile: rawCand || null,
        refs: []
      });
    }
    imgMap.get(base).refs.push({ pageRel, context });
  }

  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.json') && !['toc.json', 'meta.json', 'glossary.json', 'changelog.json', 'comments.json'].includes(e.name)) {
        const pageRel = path.relative(dataDir, full);
        const page = JSON.parse(fs.readFileSync(full, 'utf8'));
        for (const b of page.blocks || []) {
          if (b.imgSrc) recordRef(b.imgSrc, pageRel, `${b.type}.imgSrc`);
          const rawStr = JSON.stringify(b);
          const re = /<img\b[^>]*?\ssrc=\\?"([^"\\]+)\\?"/gi;
          let m;
          while ((m = re.exec(rawStr)) !== null) {
            recordRef(m[1], pageRel, `${b.type}.inline_img`);
          }
        }
      }
    }
  }
  walk(dataDir);

  const items = [...imgMap.values()].sort((a, b) => a.file.localeCompare(b.file));
  const summary = {
    bookSlug,
    generatedAt: new Date().toISOString(),
    uniqueImages: items.length,
    viWebpCount: items.filter(x => x.isViWebp).length,
    passthroughCount: items.filter(x => !x.isViWebp).length,
    missingOnDisk: items.filter(x => !x.liveExists).length,
    externalCdnUrls: externalUrls.length,
    relativeBrokenPaths: relativeBroken.length,
    items,
    externalUrls: externalUrls.slice(0, 50),
    relativeBroken: relativeBroken.slice(0, 50)
  };

  const outPath = path.join(bookDir, 'image_inventory_v2.json');
  fs.mkdirSync(bookDir, { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`🖼️  [Image Inventory v2] ${bookSlug}: ${summary.uniqueImages} ảnh duy nhất (${summary.viWebpCount} .vi.webp, ${summary.passthroughCount} gốc) | thiếu trên đĩa: ${summary.missingOnDisk} | CDN ngoài: ${summary.externalCdnUrls} | ../assets lỗi: ${summary.relativeBrokenPaths}`);
  return summary;
}

/**
 * Xây dựng Contact Sheets cặp EN gốc | VI mới cho 100% ảnh .vi.webp phục vụ Vision Critic QA.
 */
async function buildComparisonContactSheets(bookSlug, opts = {}) {
  const sharp = loadSharp();
  const botDir = resolveBotDir(opts.botDir);
  const bookDir = resolveBookDir(bookSlug, opts.booksRoot);
  const liveAssets = path.join(botDir, 'assets', bookSlug);
  const rawAssets = path.join(bookDir, 'assets');
  const sheetsDir = path.join(bookDir, 'qa_contact_sheets_v2');
  fs.mkdirSync(sheetsDir, { recursive: true });

  const viFiles = fs.readdirSync(liveAssets).filter(f => f.endsWith('.vi.webp')).sort();
  const perSheet = 6; // 6 cặp (EN | VI) mỗi trang để Vision Critic soi rõ chữ nhỏ!
  const cellW = 540, cellH = 340, pad = 14, hdrH = 26;
  const sheetPaths = [];

  for (let start = 0; start < viFiles.length; start += perSheet) {
    const chunk = viFiles.slice(start, start + perSheet);
    const cols = 2; // Trái: EN gốc | Phải: VI mới
    const canvasW = cols * (cellW + pad) + pad;
    const canvasH = chunk.length * (cellH + hdrH + pad) + pad;
    const composites = [];

    for (let i = 0; i < chunk.length; i++) {
      const vf = chunk[i];
      const stem = vf.replace(/\.vi\.webp$/, '');
      const origCand = ['.jpg', '.jpeg', '.png', '.webp'].map(e => `${stem}${e}`).find(f => fs.existsSync(path.join(rawAssets, f)));
      const y = pad + i * (cellH + hdrH + pad);
      const viPath = path.join(liveAssets, vf);
      const viThumb = await sharp(viPath).resize(cellW, cellH, { fit: 'contain', background: { r: 248, g: 250, b: 252, alpha: 1 } }).png().toBuffer();

      const labelSvg = (txt, bg) => Buffer.from(
        `<svg width="${cellW}" height="${hdrH}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${bg}"/><text x="10" y="18" font-family="Arial,sans-serif" font-size="13" font-weight="bold" fill="#fff">${txt.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`
      );

      if (origCand) {
        const enThumb = await sharp(path.join(rawAssets, origCand)).resize(cellW, cellH, { fit: 'contain', background: { r: 248, g: 250, b: 252, alpha: 1 } }).png().toBuffer();
        composites.push({ input: labelSvg(`EN GỐC: ${origCand}`, '#334155'), left: pad, top: y });
        composites.push({ input: enThumb, left: pad, top: y + hdrH });
      }
      composites.push({ input: labelSvg(`VI MỚI: ${vf}`, '#0f766e'), left: pad * 2 + cellW, top: y });
      composites.push({ input: viThumb, left: pad * 2 + cellW, top: y + hdrH });
    }

    const outPath = path.join(sheetsDir, `qa_pair_sheet_${String(Math.floor(start / perSheet) + 1).padStart(3, '0')}.png`);
    await sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 226, g: 232, b: 240, alpha: 1 } } })
      .composite(composites).png().toFile(outPath);
    sheetPaths.push(outPath);
  }
  console.log(`✅ Đã xuất ${sheetPaths.length} Contact Sheets đối chiếu (EN | VI) cho ${viFiles.length} ảnh tại ${sheetsDir}`);
  return sheetPaths;
}

async function verifyAllBookImages(bookSlug, opts = {}) {
  const sharp = loadSharp();
  const botDir = resolveBotDir(opts.botDir);
  const bookDir = resolveBookDir(bookSlug, opts.booksRoot);
  const liveAssets = path.join(botDir, 'assets', bookSlug);
  const rawAssets = path.join(bookDir, 'assets');
  const inv = buildImageInventory(bookSlug, opts);
  const dimErrors = [];
  const tinyErrors = [];

  for (const item of inv.items) {
    if (!item.isViWebp || !item.liveExists) continue;
    const viPath = path.join(liveAssets, item.file);
    const st = fs.statSync(viPath);
    if (st.size < 1000) tinyErrors.push({ file: item.file, bytes: st.size });
    if (item.rawFile) {
      const enMeta = await sharp(path.join(rawAssets, item.rawFile)).metadata();
      const viMeta = await sharp(viPath).metadata();
      if (viMeta.format !== 'webp' || viMeta.width !== enMeta.width || viMeta.height !== enMeta.height) {
        dimErrors.push({ file: item.file, got: `${viMeta.format} ${viMeta.width}x${viMeta.height}`, expected: `webp ${enMeta.width}x${enMeta.height}` });
      }
    }
  }
  console.log(`🔎 [Image Verify v2] ${bookSlug}: dimErrors=${dimErrors.length} | tinyErrors=${tinyErrors.length} | missing=${inv.missingOnDisk}`);
  if (dimErrors.length || tinyErrors.length || inv.missingOnDisk || inv.externalCdnUrls || inv.relativeBrokenPaths) {
    process.exitCode = 1;
  }
  return { inv, dimErrors, tinyErrors };
}

async function main() {
  const args = {};
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i].startsWith('--')) {
      const k = process.argv[i].slice(2);
      args[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
    }
  }
  if (!args.book) {
    console.error('Cách dùng: node image_pipeline_v2.js (--inventory|--contact-sheets|--verify) --book <slug>');
    process.exit(1);
  }
  const opts = { botDir: args['bot-dir'], booksRoot: args['books-root'] };
  if (args.inventory) buildImageInventory(args.book, opts);
  else if (args['contact-sheets']) await buildComparisonContactSheets(args.book, opts);
  else if (args.verify) await verifyAllBookImages(args.book, opts);
  else console.error('Chọn một cờ: --inventory | --contact-sheets | --verify');
}

if (require.main === module) main().catch(e => { console.error('❌', e.message); process.exit(1); });
module.exports = { inpaintBoxes, renderSvgSpecsBatch, buildImageInventory, buildComparisonContactSheets, verifyAllBookImages };
