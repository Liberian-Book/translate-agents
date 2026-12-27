#!/usr/bin/env node
'use strict';
/**
 * translate-agents/pipeline-v2/build_domain_truth_packs.js
 *
 * Tổng hợp toàn bộ tri thức đã được biên tập viên chốt ở Giai đoạn 1 thành
 * bộ Kho Chân lý máy đọc được (Machine-Readable Domain Truth Packs) đặt trong
 * `translate-agents/standards/`:
 *   1. standards/domain-glossaries/<fieldSlug>.json  (6 kho lĩnh vực chuẩn OpenStax)
 *   2. standards/domain-glossaries/build-report.json (báo cáo kiểm kê & xử lý xung đột)
 *   3. standards/system-terms.json & system-terms.csv (bảng thuật ngữ hệ thống cứng)
 *   4. standards/global-style-rules.json             (quy chuẩn 01/02/03, USD, số/đơn vị, i/y, Mỹ/Hoa Kỳ, DNT)
 *
 * Độ ưu tiên nguồn Glossary cho từng cuốn sách (cao → thấp):
 *   (1) File editor mới nhất ngay trong thư mục sách (<book>/Glossary_*.xlsx)
 *   (2) File tải v4 đã cập nhật (bot-preview/assets/glossary-downloads/<slug>/*-v4.xlsx)
 *   (3) File chuẩn hóa trong thư mục Thuật ngữ/ (non-backup .xlsx mới nhất)
 *   (4) Dữ liệu live bot-preview/data/books/<slug>/glossary.json
 *   (5) <book>/glossary.csv
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..');
const STANDARDS_DIR = path.join(REPO_ROOT, 'standards');
const DOMAIN_GLOSS_DIR = path.join(STANDARDS_DIR, 'domain-glossaries');
const XLSX = require(path.join(REPO_ROOT, 'node_modules/xlsx'));

fs.mkdirSync(DOMAIN_GLOSS_DIR, { recursive: true });

// ─────────────────────────────────────────────────────────────────────────────
// 1. HELPER NORMALIZATION
// ─────────────────────────────────────────────────────────────────────────────
function normSpace(s) {
  return String(s ?? '').normalize('NFC').replace(/[\u00A0\u200B\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractDateScore(filename) {
  const m = String(filename || '').match(/(20\d{2})[-_](\d{2})[-_](\d{2})/);
  if (!m) return 0;
  return parseInt(`${m[1]}${m[2]}${m[3]}`, 10);
}

// Kiểm tra xem thuật ngữ EN/VI có cần giữ viết hoa chữ cái đầu không
const PROPER_VI_PREFIXES = /^(Hoa Kỳ|Mỹ|Anh|Pháp|Đức|Nga|Nhật|Trung Quốc|Ấn Độ|Hy Lạp|La Mã|Ai Cập|Châu |Bắc |Nam |Đông |Tây |Liên hợp quốc|Liên Xô|Liên minh|Tổ chức|Quỹ |Ngân hàng|Cục |Bộ |Viện |Hội đồng|Quốc hội|Nghị viện|Hiến pháp|Tuyên ngôn|Đạo luật|Luật |Hiệp ước|Hiệp định|Chiến tranh|Cách mạng|Thế chiến|Phong trào|Đảng |Giáo hội|Kitô|Hồi giáo|Phật giáo|Nho giáo|Đạo giáo|Ấn Độ giáo|Do Thái|Thuyết |Thời kỳ|Kỷ nguyên|Đế quốc|Nhà |Vương triều|Đại học|Trường |OpenStax|Creative Commons|Google|Apple|Microsoft|Amazon|Facebook|Meta|Tesla|Wall Street|Silicon Valley)/;

function shouldKeepCapitalized(termEn, termVi) {
  if (!termVi) return false;
  // Viết tắt / ký hiệu quốc tế đầu cụm (DNA, RNA, ATP, GDP, IFRS, SWOT, 3D, pH, mRNA...)
  if (/^[A-Z0-9]{2,}\b/.test(termVi)) return true;
  if (/^[A-Z]\d/.test(termVi)) return true;
  if (/^[A-Z]-/.test(termVi)) return true;
  // Nếu EN bắt đầu bằng chữ hoa nhưng KHÔNG phải chỉ viết hoa đầu dòng ngẫu nhiên (vd có tên riêng ở đầu)
  if (PROPER_VI_PREFIXES.test(termVi)) return true;
  // Nếu từ đầu tiên trong VI trùng nguyên dạng chữ hoa với từ đầu trong EN (tên riêng: Newton, Maslow, Bayes, Markov, Python, Excel, Keynesian...)
  const firstVi = termVi.split(/[\s,(\-–—]/)[0];
  const firstEn = termEn.split(/[\s,(\-–—]/)[0];
  if (firstVi && firstEn && /^[A-ZÀ-Ỹ]/.test(firstVi) && /^[A-Z]/.test(firstEn)) {
    if (firstVi.toLowerCase() === firstEn.toLowerCase()) return true;
    // Binomial Latin taxon (Homo sapiens, Escherichia coli)
    if (/^[A-Z][a-z]+ [a-z]+/.test(termEn) && termVi.startsWith(firstEn)) return true;
  }
  return false;
}

function normalizeTermVi(termEn, rawVi) {
  let vi = normSpace(rawVi);
  if (!vi) return '';
  // Loại dấu nháy bọc thừa
  vi = vi.replace(/^["“”']+|["“”']+$/g, '').trim();
  // Nếu có nhiều phương án phân cách bằng " / " hoặc "; " thì lấy phương án đầu (đã chuẩn hóa 1 nghĩa theo Quy tắc xuất glossary)
  // Chỉ tách khi không phải đơn vị đo (m/s, km/h) hay cặp đối lập chuẩn (Nợ/Có, tăng/giảm, đồng/dị)
  if (/\s+\/\s+/.test(vi) && !/\b(Nợ|Có|đầu vào|đầu ra|trên|dưới|trái|phải|thuận|nghịch|tăng|giảm|mở|đóng)\s*\/\s*/i.test(vi)) {
    vi = vi.split(/\s+\/\s+/)[0].trim();
  }
  // Hạ chữ thường chữ cái đầu nếu không phải tên riêng/viết tắt (trừ nhóm Đạo luật/Tên riêng)
  if (/^[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/.test(vi) && !shouldKeepCapitalized(termEn, vi)) {
    // Ngoại lệ: không hạ chữ nếu toàn từ đầu viết hoa (viết tắt như "TNHH", "GTGT")
    const firstTok = vi.split(/[\s\-–—(]/)[0];
    if (!(firstTok.length >= 2 && firstTok === firstTok.toUpperCase())) {
      vi = vi.charAt(0).toLowerCase() + vi.slice(1);
    }
  }
  return vi;
}

function isCorruptedTermEn(termEn) {
  if (!termEn || termEn.length < 2) return true;
  // Bỏ lỗi tách dính số mục từ Index kiểu "annuity 8.2 Annuities" hoặc "(ESG)" đứng một mình
  if (/^\([A-Za-z0-9\-]+\)$/.test(termEn)) return true;
  if (/\b\d+\.\d+\s+[A-Z]/.test(termEn)) return true;
  if (/^[\d\s.,;:!?%$+\-–—\/()]+$/.test(termEn)) return true;
  return false;
}

const POLYSEMY_COMMON_WORDS = new Set([
  'control', 'source', 'inversion', 'ratio', 'return', 'margin', 'premium', 'element', 'lens',
  'state', 'period', 'distribution', 'power', 'work', 'field', 'wave', 'base', 'bond', 'cell',
  'culture', 'class', 'strain', 'stress', 'force', 'energy', 'market', 'capital', 'interest',
  'value', 'demand', 'supply', 'credit', 'equity', 'yield', 'index', 'sample', 'population',
  'normal', 'error', 'bias', 'variance', 'model', 'object', 'function', 'domain', 'range',
  'limit', 'series', 'order', 'degree', 'root', 'factor', 'matrix', 'vector', 'space', 'point',
  'line', 'plane', 'surface', 'volume', 'moment', 'pitch', 'beat', 'phase', 'mode', 'scale',
  'plate', 'fault', 'core', 'drift', 'selection', 'fitness', 'character', 'trait', 'clone',
  'expression', 'translation', 'transcription', 'replication', 'division', 'tissue', 'organ',
  'system', 'medium', 'solution', 'concentration', 'salt', 'acid', 'radical', 'ring', 'chain',
  'group', 'family', 'block', 'shell', 'matter', 'substance', 'compound', 'mixture', 'reaction',
  'rate', 'equilibrium', 'constant', 'potential', 'current', 'charge', 'resistance', 'capacity',
  'activity', 'flux', 'flow', 'stock', 'good', 'service', 'firm', 'plant', 'industry', 'sector',
  'agent', 'principal', 'contract', 'trust', 'option', 'future', 'forward', 'swap', 'spread',
  'hedge', 'short', 'long', 'call', 'put', 'issue', 'note', 'bill', 'share', 'dividend', 'pool',
  'fund', 'account', 'entry', 'post', 'balance', 'statement', 'sheet', 'book', 'ledger',
  'journal', 'trial', 'allowance', 'reserve', 'surplus', 'deficit', 'loss', 'gain', 'income',
  'revenue', 'cost', 'expense', 'asset', 'liability', 'debit', 'discount', 'term', 'risk',
  'leverage', 'liquidity', 'solvency', 'efficiency', 'turnover', 'cycle', 'budget', 'standard',
  'driver', 'center', 'segment', 'unit', 'staff', 'span', 'structure', 'climate', 'change',
  'conflict', 'authority', 'influence', 'plan', 'strategy', 'vision', 'mission', 'goal',
  'objective', 'target', 'audit', 'review', 'feedback', 'reward', 'benefit', 'training',
  'development', 'recruitment', 'retention', 'diversity', 'justice', 'ethics', 'integrity',
  'governance', 'brand', 'product', 'price', 'place', 'promotion', 'channel', 'position',
  'mix', 'lead', 'prospect', 'reach', 'frequency', 'impression', 'loyalty', 'utility',
  'shortage', 'ceiling', 'floor', 'monopoly', 'game', 'inflation', 'recession', 'depression',
  'expansion', 'recovery', 'crisis', 'shock', 'policy', 'trade', 'tariff', 'quota', 'exchange',
  'parity', 'debt', 'money', 'currency', 'cash', 'deposit', 'velocity', 'trap', 'lag',
  'growth', 'productivity', 'labor', 'land', 'technology', 'innovation', 'poverty', 'mobility',
  'welfare', 'transfer', 'tax', 'nucleus', 'filament', 'crop', 'origin', 'matrix', 'consensus',
  'response', 'behavior', 'event', 'people', 'team', 'employer', 'client', 'clients', 'wage',
  'section', 'proportion', 'predictions', 'prediction', 'difference', 'differences', 'green',
  'factory', 'empire', 'allies', 'formal', 'informal', 'interval', 'segment'
]);

function detectPolysemy(termEn, notes) {
  const lower = termEn.toLowerCase();
  if (POLYSEMY_COMMON_WORDS.has(lower)) return true;
  if (notes && /không nhầm|không dịch|chỉ dùng|ngữ cảnh|khác với|đa nghĩa|từ loại|nghĩa gốc|nghĩa thường/i.test(notes)) return true;
  return false;
}

// Kiểm tra xem bản dịch trong lĩnh vực KHTN có dùng phiên âm cũ trái CT GDPT 2018 không
const OLD_STEM_TRANSLIT_RE = /\b(obitan|entanpi|entropi|axit|bazơ|anot|catot|photpholipit|lizôxôm|enzim|hoocmôn|hoocmon|xináp|xynáp|alen|cacbon|hiđrô|hiđrocacbon|ankan|anken|ankin|ancol|anđehit|xeton|mômen|môđun|đêxiben|natri|kali|canxi|magie|clo|nitơ|photpho|lưu huỳnh)\b/i;

// ─────────────────────────────────────────────────────────────────────────────
// 2. READ GLOSSARY FROM XLSX / JSON / CSV
// ─────────────────────────────────────────────────────────────────────────────
function readXlsxGlossary(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: false });
  const sheetName = wb.SheetNames.find(n => /glossary|thuật ngữ/i.test(n)) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
  if (!rows.length) return [];

  let hdrIdx = 0;
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const joined = rows[i].map(c => String(c || '').toLowerCase()).join('|');
    if (joined.includes('thuật ngữ') || joined.includes('term') || joined.includes('key') || joined.includes('tiếng anh')) {
      hdrIdx = i;
      break;
    }
  }
  const hdr = rows[hdrIdx].map(c => normSpace(c).toLowerCase());
  const enIdx = hdr.findIndex(h => /thuật ngữ.*\(en\)|thuật ngữ tiếng anh|^en$|^key$|termen|english/.test(h));
  const viIdx = hdr.findIndex(h => /thuật ngữ.*\(vi\)|dịch tiếng việt|^vi$|^translation$|termvi|vietnamese/.test(h));
  const descIdx = hdr.findIndex(h => /giải nghĩa|định nghĩa|desc_vi|descvi|meaning/.test(h));
  const freqIdx = hdr.findIndex(h => /số lần|freq|count/.test(h));
  const chapIdx = hdr.findIndex(h => /chương|chapter/.test(h));
  const noteIdx = hdr.findIndex(h => /ghi chú|note/.test(h));

  const useEn = enIdx >= 0 ? enIdx : 1;
  const useVi = viIdx >= 0 ? viIdx : 2;
  const out = [];

  for (let i = hdrIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const termEn = normSpace(r[useEn]);
    const termViRaw = normSpace(r[useVi]);
    if (!termEn || !termViRaw || isCorruptedTermEn(termEn)) continue;
    out.push({
      termEn,
      termVi: normalizeTermVi(termEn, termViRaw),
      descVi: descIdx >= 0 ? normSpace(r[descIdx]) : '',
      freq: freqIdx >= 0 ? (parseInt(r[freqIdx], 10) || 0) : 0,
      chapter: chapIdx >= 0 ? normSpace(r[chapIdx]) : '',
      notes: noteIdx >= 0 ? normSpace(r[noteIdx]) : ''
    });
  }
  return out;
}

function readJsonGlossary(filePath) {
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const arr = Array.isArray(data) ? data : (data.terms || []);
  const out = [];
  for (const item of arr) {
    if (!item) continue;
    const termEn = normSpace(item.termEn || item.en || item.key);
    const termViRaw = normSpace(item.termVi || item.vi || item.translation);
    if (!termEn || !termViRaw || isCorruptedTermEn(termEn)) continue;
    out.push({
      termEn,
      termVi: normalizeTermVi(termEn, termViRaw),
      descVi: normSpace(item.descVi || item.defVi || ''),
      freq: parseInt(item.freq || item.count || 0, 10) || 0,
      chapter: normSpace(item.chapter || ''),
      notes: normSpace(item.notes || item.note || '')
    });
  }
  return out;
}

// Tìm nguồn glossary tốt nhất (ưu tiên bản editor mới nhất) cho từng cuốn sách
function locateBestGlossarySource(slug, titleEn) {
  const candidates = [];

  // Tier 1: <book>/Glossary_*.xlsx (editor-updated directly in book dir)
  const bookDir = path.join(WORKSPACE_ROOT, slug);
  if (fs.existsSync(bookDir)) {
    for (const f of fs.readdirSync(bookDir)) {
      if (/glossary/i.test(f) && /\.xlsx$/i.test(f) && !/backup/i.test(f) && !f.startsWith('~$')) {
        candidates.push({
          tier: 1,
          dateScore: extractDateScore(f),
          type: 'xlsx',
          filePath: path.join(bookDir, f),
          label: `${slug}/${f}`
        });
      }
    }
  }

  // Tier 2: bot-preview/assets/glossary-downloads/<slug>/*-v4.xlsx
  const dlDir = path.join(WORKSPACE_ROOT, 'bot-preview/assets/glossary-downloads', slug);
  if (fs.existsSync(dlDir)) {
    for (const f of fs.readdirSync(dlDir)) {
      if (/\.xlsx$/i.test(f) && !f.startsWith('~$')) {
        candidates.push({
          tier: 2,
          dateScore: extractDateScore(f) || 20261125,
          type: 'xlsx',
          filePath: path.join(dlDir, f),
          label: `glossary-downloads/${slug}/${f}`
        });
      }
    }
  }

  // Tier 3: bot-preview/data/books/<slug>/glossary.json (live synced — dùng mtime thực tế)
  const liveJson = path.join(WORKSPACE_ROOT, 'bot-preview/data/books', slug, 'glossary.json');
  if (fs.existsSync(liveJson)) {
    const mtime = fs.statSync(liveJson).mtime;
    const mScore = mtime.getFullYear() * 10000 + (mtime.getMonth() + 1) * 100 + mtime.getDate();
    candidates.push({
      tier: 2,
      dateScore: mScore,
      type: 'json',
      filePath: liveJson,
      label: `bot-preview/${slug}/glossary.json`
    });
  }

  // Tier 4: Thuật ngữ/*.xlsx matching titleEn
  const tnDir = path.join(WORKSPACE_ROOT, 'Thuật ngữ');
  if (fs.existsSync(tnDir) && titleEn) {
    const cleanTitle = titleEn.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    for (const f of fs.readdirSync(tnDir)) {
      if (!/\.xlsx$/i.test(f) || /backup/i.test(f) || f.startsWith('~$')) continue;
      const cf = f.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
      if (cf.includes(cleanTitle.split(' ').slice(0, 2).join(' '))) {
        candidates.push({
          tier: 4,
          dateScore: extractDateScore(f),
          type: 'xlsx',
          filePath: path.join(tnDir, f),
          label: `Thuật ngữ/${f}`
        });
      }
    }
  }

  candidates.sort((a, b) => a.tier - b.tier || b.dateScore - a.dateScore);
  return candidates[0] || null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. BUILD 6 MASTER DOMAIN GLOSSARIES
// ─────────────────────────────────────────────────────────────────────────────
const DOMAIN_METADATA = {
  'kinh-doanh': {
    nameVi: 'Kinh doanh',
    nameEn: 'Business',
    standards: [
      'Chuẩn mực Kế toán Việt Nam (VAS), Thông tư 200/2014/TT-BTC, IFRS/IAS',
      'Chuẩn giảng dạy ĐH Kinh tế Quốc dân (NEU), ĐH Ngoại thương (FTU), HV Tài chính (HVTC), ĐH Kinh tế TP.HCM (UEH)',
      'Thống nhất liên sách: return = tỷ suất sinh lời (yield = lợi suất), ratio = hệ số, employer = người sử dụng lao động, state = bang, marketing giữ nguyên marketing'
    ],
    prohibitedLegacyTerms: ['tiếp thị', 'hộp tính năng', 'báo cáo kết quả kinh doanh / chỉ số cốt lõi']
  },
  'khoa-hoc-tu-nhien': {
    nameVi: 'Khoa học tự nhiên',
    nameEn: 'Science',
    standards: [
      'Danh pháp nguyên tố, hợp chất, ion và thuật ngữ Sinh–Hóa theo IUPAC (Chương trình GDPT 2018)',
      'Giữ tên Việt phổ thông cho 10 kim loại truyền thống khi ngữ cảnh đời thường/SGK (sắt, đồng, vàng, bạc, nhôm, kẽm, chì, thiếc, thủy ngân; lưu huỳnh dùng sulfur)',
      'Đơn vị đo theo Nghị định 86/2012/NĐ-CP (viết thường: kelvin, joule, pascal, newton, watt, hertz, becquerel, sievert, dalton)',
      'Phân biệt DNA tái bản vs nhiễm sắc thể nhân đôi; moment, module, mode, tensor giữ chuẩn quốc tế'
    ],
    prohibitedLegacyTerms: [
      'obitan', 'entanpi', 'entropi', 'axit', 'bazơ', 'anot', 'catot',
      'photpholipit', 'lizôxôm', 'enzim', 'hoocmôn', 'hoocmon', 'xináp', 'xynáp',
      'alen', 'cacbon', 'hiđrô', 'hiđrocacbon', 'ankan', 'anken', 'ankin',
      'ancol', 'anđehit', 'xeton', 'mômen', 'môđun', 'đêxiben'
    ]
  },
  'khoa-hoc-xa-hoi': {
    nameVi: 'Khoa học xã hội',
    nameEn: 'Social Sciences',
    standards: [
      'Chuẩn học thuật ĐHKHXH&NV (ĐHQGHN, ĐHQG-HCM), Viện Hàn lâm KHXH Việt Nam (VASS)',
      'Nhất quán trường phái Tâm lý học, Xã hội học, Nhân học, Kinh tế học và Khoa học thần kinh hành vi'
    ],
    prohibitedLegacyTerms: ['hộp tính năng']
  },
  'toan-hoc': {
    nameVi: 'Toán học',
    nameEn: 'Math',
    standards: [
      'Chuẩn Viện Toán học Việt Nam, ĐHKHTN (ĐHQGHN, ĐHQG-HCM), ĐH Bách khoa',
      'Phân biệt đoạn [a, b] vs khoảng (a, b); giá trị lớn nhất/nhỏ nhất (absolute max/min); tăng/giảm trên khoảng I; giả thuyết không (null hypothesis); tỷ lệ (proportion) vs tỷ lệ mẫu (sample proportion); giữ trục x, trục y'
    ],
    prohibitedLegacyTerms: ['giải pháp (cho Solution)', 'hộp tính năng']
  },
  'khoa-hoc-may-tinh': {
    nameVi: 'Khoa học máy tính',
    nameEn: 'Computer Science',
    standards: [
      'Chuẩn ĐH Bách khoa Hà Nội, ĐHKHTN – ĐHQG, Viện CNTT – VAST',
      'Bảo toàn 100% tên thư viện, hàm, lệnh, mã nguồn (Python, R, SQL, Excel, API, JSON, HTML/CSS), giữ nguyên ảnh chụp giao diện code/IDE'
    ],
    prohibitedLegacyTerms: ['hộp tính năng', 'ngôn ngữ lập trình Python (khi gốc chỉ ghi Python)']
  },
  'nhan-van': {
    nameVi: 'Nhân văn',
    nameEn: 'Humanities',
    standards: [
      'Chuẩn Viện Sử học & Viện Triết học (VASS), ĐHKHXH&NV, ĐH Sư phạm Hà Nội',
      'Niên đại: BCE → TCN, CE → CN, c./circa → k./khoảng; thế kỷ viết chữ số La Mã (thế kỷ XVIII)',
      'Nhất quán: Thời kỳ (không Thời đại), Kitô (không Cơ Đốc), đế quốc (không đế chế), Italy/Australia, Nghị viện (Parliament) vs Quốc hội (Congress)'
    ],
    prohibitedLegacyTerms: ['Thời đại Đồ đá', 'Thời đại Đồ đồng', 'Thời đại Đồ sắt', 'Cơ Đốc giáo', 'hộp tính năng']
  }
};

function buildDomainGlossaries() {
  const booksPath = path.join(WORKSPACE_ROOT, 'bot-preview/data/books/books.json');
  const books = JSON.parse(fs.readFileSync(booksPath, 'utf8'));

  const domainStores = {};
  for (const slug of Object.keys(DOMAIN_METADATA)) {
    domainStores[slug] = {
      map: new Map(), // keyLower -> entry
      sources: [],
      conflicts: []
    };
  }

  for (const book of books) {
    const src = locateBestGlossarySource(book.slug, book.titleEn);
    if (!src) {
      console.warn(`⚠️ Không tìm thấy nguồn glossary cho ${book.slug}`);
      continue;
    }
    const entries = src.type === 'xlsx' ? readXlsxGlossary(src.filePath) : readJsonGlossary(src.filePath);
    const fieldSlugs = Array.isArray(book.fieldSlugs) && book.fieldSlugs.length
      ? book.fieldSlugs
      : [book.fieldSlug || 'kinh-doanh'];

    // Tính điểm uy tín của nguồn (tier 1 + ngày mới nhất có điểm cao nhất)
    const authority = (5 - src.tier) * 100000000 + (src.dateScore || 0);

    for (const fSlug of fieldSlugs) {
      if (!domainStores[fSlug]) continue;
      const store = domainStores[fSlug];
      store.sources.push({
        bookSlug: book.slug,
        titleVi: book.titleVi,
        sourceFile: src.label,
        tier: src.tier,
        dateScore: src.dateScore,
        rawCount: entries.length
      });

      for (const e of entries) {
        const key = e.termEn.toLowerCase();
        // Penalty nếu ở KHTN mà bản dịch vẫn chứa phiên âm cũ
        let itemAuth = authority;
        if (fSlug === 'khoa-hoc-tu-nhien' && OLD_STEM_TRANSLIT_RE.test(e.termVi)) {
          itemAuth -= 50000000;
        }
        if (e.notes) itemAuth += 1000;
        if (e.descVi) itemAuth += 500;

        const existing = store.map.get(key);
        if (!existing) {
          store.map.set(key, {
            termEn: e.termEn,
            termVi: e.termVi,
            descVi: e.descVi,
            notes: e.notes,
            polysemy: detectPolysemy(e.termEn, e.notes),
            sourceBooks: [book.slug],
            primarySource: `${book.slug} (${src.label})`,
            _auth: itemAuth
          });
        } else {
          if (!existing.sourceBooks.includes(book.slug)) existing.sourceBooks.push(book.slug);
          if (existing.termVi.toLowerCase() !== e.termVi.toLowerCase()) {
            // Ghi nhận xung đột liên sách và chọn bản có authority cao hơn (editor mới nhất / chuẩn GDPT 2018)
            const winner = itemAuth > existing._auth ? 'incoming' : 'existing';
            const keptVal = winner === 'incoming' ? e.termVi : existing.termVi;
            const discVal = winner === 'incoming' ? existing.termVi : e.termVi;
            const discBook = winner === 'incoming' ? existing.sourceBooks[0] : book.slug;
            store.conflicts.push({
              termEn: e.termEn,
              kept: keptVal,
              keptFrom: winner === 'incoming' ? `${book.slug} (${src.label})` : existing.primarySource,
              discarded: discVal,
              discardedFrom: winner === 'incoming' ? existing.primarySource : `${book.slug} (${src.label})`
            });
            if (!existing.variants) existing.variants = [];
            if (!existing.variants.some(v => v.termVi.toLowerCase() === discVal.toLowerCase())) {
              existing.variants.push({ termVi: discVal, book: discBook });
            }
            existing.polysemy = true;
            if (winner === 'incoming') {
              existing.termVi = e.termVi;
              if (e.descVi) existing.descVi = e.descVi;
              if (e.notes) existing.notes = e.notes;
              existing.primarySource = `${book.slug} (${src.label})`;
              existing._auth = itemAuth;
            }
            existing.variants = existing.variants.filter(v => v.termVi.toLowerCase() !== existing.termVi.toLowerCase());
            if (existing.variants.length) {
              const varSummary = `Biến thể chuyên ngành hẹp: ${existing.variants.map(v => `"${v.termVi}" (${v.book})`).join('; ')}.`;
              if (!existing.notes) existing.notes = varSummary;
              else if (!existing.notes.includes('Biến thể chuyên ngành hẹp:')) existing.notes = `${existing.notes} ${varSummary}`;
            }
          } else {
            // Cùng cách dịch → bổ sung descVi / notes nếu bản cũ thiếu
            if (!existing.descVi && e.descVi) existing.descVi = e.descVi;
            if (!existing.notes && e.notes) existing.notes = e.notes;
          }
          existing.polysemy = existing.polysemy || detectPolysemy(e.termEn, existing.notes);
        }
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    domains: {}
  };

  for (const [fSlug, store] of Object.entries(domainStores)) {
    const sortedTerms = [...store.map.values()]
      .sort((a, b) => a.termEn.toLowerCase().localeCompare(b.termEn.toLowerCase(), 'en'))
      .map(({ _auth, ...rest }) => rest);

    const polysemyCount = sortedTerms.filter(t => t.polysemy).length;
    const withNotesCount = sortedTerms.filter(t => t.notes).length;

    const payload = {
      domainSlug: fSlug,
      domainNameVi: DOMAIN_METADATA[fSlug].nameVi,
      domainNameEn: DOMAIN_METADATA[fSlug].nameEn,
      generatedAt: report.generatedAt,
      standards: DOMAIN_METADATA[fSlug].standards,
      prohibitedLegacyTerms: DOMAIN_METADATA[fSlug].prohibitedLegacyTerms,
      totalTerms: sortedTerms.length,
      polysemyTerms: polysemyCount,
      sources: store.sources,
      terms: sortedTerms
    };

    const outPath = path.join(DOMAIN_GLOSS_DIR, `${fSlug}.json`);
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');

    report.domains[fSlug] = {
      nameVi: DOMAIN_METADATA[fSlug].nameVi,
      sourceBooksCount: store.sources.length,
      uniqueTerms: sortedTerms.length,
      polysemyTerms: polysemyCount,
      withNotes: withNotesCount,
      conflictsResolved: store.conflicts.length,
      sampleConflicts: store.conflicts.slice(0, 15)
    };
    console.log(`✅ [${fSlug.padEnd(20)}] ${String(sortedTerms.length).padStart(5)} thuật ngữ chuẩn (${polysemyCount} đa nghĩa, ${store.conflicts.length} xung đột đã giải quyết theo bản editor mới nhất)`);
  }

  fs.writeFileSync(path.join(DOMAIN_GLOSS_DIR, 'build-report.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. BUILD MASTER SYSTEM TERMS (GLOBAL + PER-DOMAIN CALLOUT/EOC LABELS)
// ─────────────────────────────────────────────────────────────────────────────
function parseCsvLine(line) {
  const cells = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === ',' && !inQ) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function buildSystemTerms() {
  const baseCsvPath = path.join(WORKSPACE_ROOT, 'Các thuật ngữ hệ thống.csv');
  const map = new Map();

  if (fs.existsSync(baseCsvPath)) {
    const lines = fs.readFileSync(baseCsvPath, 'utf8').split(/\r?\n/);
    for (const l of lines) {
      const cells = parseCsvLine(l);
      if (cells.length >= 3 && /^\d+$/.test(cells[0]) && cells[1] && cells[2]) {
        const en = normSpace(cells[1]);
        const vi = normSpace(cells[2]);
        map.set(en.toLowerCase(), { en, vi, scope: 'global', source: 'Các thuật ngữ hệ thống.csv' });
      }
    }
  }

  // Bổ sung đầy đủ các nhãn hệ thống & hộp chuyên đề đã chốt trong Giai đoạn 1 và file 03
  const additions = [
    // Chuẩn 3 vùng file 03 & OpenStax chung
    { en: 'About the Author', vi: 'Về tác giả', scope: 'global' },
    { en: 'About the Authors', vi: 'Về các tác giả', scope: 'global' },
    { en: 'About OpenStax Resources', vi: 'Về các tài nguyên của OpenStax', scope: 'global' },
    { en: 'Art Attribution', vi: 'Ghi công hình ảnh', scope: 'global' },
    { en: 'Academic Integrity', vi: 'Liêm chính học thuật', scope: 'global' },
    { en: 'Unit Introduction', vi: 'Giới thiệu phần', scope: 'global' },
    { en: 'Footnotes', vi: 'Chú thích cuối trang', scope: 'global' },
    { en: 'Endnotes', vi: 'Ghi chú cuối chương', scope: 'global' },
    { en: 'Example', vi: 'Ví dụ', scope: 'global' },
    { en: 'Solution', vi: 'Lời giải', scope: 'global' },
    { en: 'Solutions', vi: 'Đáp án', scope: 'global' },
    { en: 'Answer:', vi: 'Đáp án:', scope: 'global' },
    { en: 'Analysis', vi: 'Phân tích', scope: 'global' },
    { en: 'Significance', vi: 'Ý nghĩa', scope: 'global' },
    { en: 'Strategy', vi: 'Chiến lược', scope: 'global' },
    { en: 'Interactive', vi: 'Tương tác', scope: 'global' },
    { en: 'Attribution:', vi: 'Ghi công:', scope: 'global' },
    { en: 'credit:', vi: 'nguồn ảnh:', scope: 'global' },
    { en: 'modification of work by', vi: 'chỉnh sửa từ tác phẩm của', scope: 'global' },
    { en: 'By the end of this section, you will be able to:', vi: 'Đến cuối phần này, bạn sẽ có thể:', scope: 'global' },
    { en: 'By the end of this section, you will be able to do the following:', vi: 'Đến cuối phần này, bạn sẽ có thể:', scope: 'global' },
    { en: 'Summary', vi: 'Tóm tắt chương', scope: 'global' },
    { en: 'Key Equations', vi: 'Công thức chính', scope: 'global' },
    { en: 'Key Concepts and Summary', vi: 'Khái niệm cốt lõi và tóm tắt', scope: 'global' },
    { en: 'Assessment Questions', vi: 'Câu hỏi đánh giá', scope: 'global' },
    { en: 'Conceptual Questions', vi: 'Câu hỏi khái niệm', scope: 'global' },
    { en: 'Practice Exercises', vi: 'Bài tập thực hành', scope: 'global' },
    { en: 'Self-Check Exercises', vi: 'Bài tập tự kiểm tra', scope: 'global' },
    { en: 'Critical Thinking Exercises', vi: 'Bài tập tư duy phản biện', scope: 'global' },
    { en: 'Review Exercises', vi: 'Bài tập ôn tập', scope: 'global' },
    { en: 'Additional Problems', vi: 'Bài tập bổ sung', scope: 'global' },
    { en: 'Challenge Problems', vi: 'Bài tập nâng cao', scope: 'global' },
    { en: 'Further Reading', vi: 'Tài liệu đọc thêm', scope: 'global' },
    { en: 'Answers to Selected Exercises', vi: 'Đáp án các bài tập chọn lọc', scope: 'global' },
    { en: 'True or False?', vi: 'Đúng hay sai?', scope: 'global' },

    // Khoa học tự nhiên (Biology, Chemistry, Physics, Astronomy, Microbiology, Anatomy)
    { en: 'Visual Connection', vi: 'Kết nối trực quan', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Visual Connection Questions', vi: 'Câu hỏi kết nối trực quan', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Scientific Method Connection', vi: 'Kết nối phương pháp khoa học', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Check Your Learning', vi: 'Kiểm tra việc học', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Check Your Understanding', vi: 'Kiểm tra mức độ hiểu bài', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Chemistry in Everyday Life', vi: 'Hóa học trong đời sống hằng ngày', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Portrait of a Chemist', vi: 'Chân dung nhà hóa học', scope: 'khoa-hoc-tu-nhien' },
    { en: 'How Sciences Interconnect', vi: 'Sự kết nối liên ngành khoa học', scope: 'khoa-hoc-tu-nhien' },
    { en: 'Problem-Solving Strategy', vi: 'Chiến lược giải bài tập', scope: 'khoa-hoc-tu-nhien' },

    // Toán học (Calculus, Statistics, Precalculus, Algebra)
    { en: 'Checkpoint', vi: 'Kiểm tra nhanh', scope: 'toan-hoc' },
    { en: 'Definition', vi: 'Định nghĩa', scope: 'toan-hoc' },
    { en: 'Theorem', vi: 'Định lý', scope: 'toan-hoc' },
    { en: 'Rule', vi: 'Quy tắc', scope: 'toan-hoc' },
    { en: 'Proof', vi: 'Chứng minh', scope: 'toan-hoc' },
    { en: 'Student Project', vi: 'Dự án sinh viên', scope: 'toan-hoc' },
    { en: 'Homework', vi: 'Bài tập về nhà', scope: 'toan-hoc' },
    { en: 'Practice', vi: 'Thực hành', scope: 'toan-hoc' },
    { en: 'Chapter Review', vi: 'Ôn tập chương', scope: 'toan-hoc' },
    { en: 'Formula Review', vi: 'Ôn tập công thức', scope: 'toan-hoc' },
    { en: 'Bringing It Together', vi: 'Tổng hợp kiến thức', scope: 'toan-hoc' },
    { en: 'Lab', vi: 'Thực hành phòng lab', scope: 'toan-hoc' },

    // Kinh doanh (Accounting, Finance, Management, Marketing, Economics, Business Ethics, OB)
    { en: 'Why It Matters', vi: 'Ý nghĩa thực tiễn', scope: 'kinh-doanh' },
    { en: 'Think It Through', vi: 'Suy ngẫm', scope: 'kinh-doanh' },
    { en: 'Concepts In Practice', vi: 'Khái niệm trong thực tiễn', scope: 'kinh-doanh' },
    { en: 'Continuing Application', vi: 'Ứng dụng xuyên suốt', scope: 'kinh-doanh' },
    { en: 'IFRS Connection', vi: 'Kết nối IFRS', scope: 'kinh-doanh' },
    { en: 'Cases from the Real World', vi: 'Tình huống thực tế', scope: 'kinh-doanh' },
    { en: 'What Would You Do?', vi: 'Bạn sẽ làm gì?', scope: 'kinh-doanh' },
    { en: 'Ethics Across Time and Cultures', vi: 'Đạo đức qua các thời đại và văn hóa', scope: 'kinh-doanh' },
    { en: 'Managing Change', vi: 'Quản trị sự thay đổi', scope: 'kinh-doanh' },
    { en: 'Managerial Leadership', vi: 'Năng lực lãnh đạo quản trị', scope: 'kinh-doanh' },
    { en: 'Ethics in Practice', vi: 'Đạo đức trong thực tiễn', scope: 'kinh-doanh' },
    { en: 'Catching the Entrepreneurial Spirit', vi: 'Nắm bắt tinh thần khởi nghiệp', scope: 'kinh-doanh' },
    { en: 'Sustainability and Responsible Management', vi: 'Phát triển bền vững và quản trị có trách nhiệm', scope: 'kinh-doanh' },
    { en: 'Management Skills Application Exercises', vi: 'Bài tập vận dụng kỹ năng quản trị', scope: 'kinh-doanh' },
    { en: 'Managerial Decision Exercises', vi: 'Bài tập ra quyết định quản trị', scope: 'kinh-doanh' },
    { en: 'Exercise Set A', vi: 'Tập bài tập A', scope: 'kinh-doanh' },
    { en: 'Exercise Set B', vi: 'Tập bài tập B', scope: 'kinh-doanh' },
    { en: 'Problem Set A', vi: 'Tập bài toán tổng hợp A', scope: 'kinh-doanh' },
    { en: 'Problem Set B', vi: 'Tập bài toán tổng hợp B', scope: 'kinh-doanh' },
    { en: 'Thought Provokers', vi: 'Tình huống gợi mở tư duy', scope: 'kinh-doanh' },
    { en: 'Video Activity', vi: 'Hoạt động video', scope: 'kinh-doanh' },

    // Nhân văn & Khoa học xã hội
    { en: 'Read Like a Philosopher', vi: 'Đọc như một nhà triết học', scope: 'nhan-van' },
    { en: 'Think Like a Philosopher', vi: 'Tư duy như một nhà triết học', scope: 'nhan-van' },
    { en: 'Write Like a Philosopher', vi: 'Viết như một nhà triết học', scope: 'nhan-van' },
    { en: 'Connections', vi: 'Kết nối', scope: 'nhan-van' },

    // Khoa học máy tính & Dữ liệu
    { en: 'Data Projects', vi: 'Dự án dữ liệu thực hành', scope: 'khoa-hoc-may-tinh' },
    { en: 'Labs', vi: 'Thực hành phòng lab', scope: 'khoa-hoc-may-tinh' }
  ];

  for (const item of additions) {
    const k = item.en.toLowerCase();
    // Ghi đè các mục chuẩn hóa mới hơn từ file 03 & editor (vd Summary, Answer Key, About OpenStax resources)
    map.set(k, { en: item.en, vi: item.vi, scope: item.scope, source: 'Phase 1 Editor Consolidated (v2.1)' });
  }

  const list = [...map.values()].sort((a, b) => a.scope.localeCompare(b.scope) || a.en.localeCompare(b.en, 'en'));
  const jsonPayload = {
    version: '2.1.0',
    generatedAt: new Date().toISOString(),
    totalTerms: list.length,
    terms: list
  };
  fs.writeFileSync(path.join(STANDARDS_DIR, 'system-terms.json'), JSON.stringify(jsonPayload, null, 2), 'utf8');

  // Xuất CSV tương thích để người dùng/biên tập viên mở trực tiếp trên Excel
  const csvEsc = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const csvRows = ['STT,Thuật ngữ Tiếng Anh,Dịch Tiếng Việt,Phạm vi,Nguồn'];
  list.forEach((it, i) => {
    csvRows.push([i + 1, csvEsc(it.en), csvEsc(it.vi), csvEsc(it.scope), csvEsc(it.source)].join(','));
  });
  fs.writeFileSync(path.join(STANDARDS_DIR, 'system-terms.csv'), '\uFEFF' + csvRows.join('\n') + '\n', 'utf8');
  console.log(`✅ [system-terms] Đã xuất ${list.length} thuật ngữ hệ thống chuẩn (global + 6 lĩnh vực)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. BUILD GLOBAL STYLE RULES (FROM FILES 01, 02, 03 & EDITOR CONSENSUS)
// ─────────────────────────────────────────────────────────────────────────────
function extractFrozenPrefaceTemplates() {
  const f03 = path.join(WORKSPACE_ROOT, '03 – Sửa nội dung trong sách_ Đầu sách, Chương, Cuối sách.xlsx');
  const templates = {
    welcomePattern: 'Chào mừng bạn đến với {titleVi}, một học liệu của OpenStax. Giáo trình này được biên soạn nhằm mở rộng khả năng tiếp cận của sinh viên đối với các tài liệu học tập chất lượng cao, đồng thời duy trì những chuẩn mực học thuật cao nhất.',
    aboutOpenStaxShort: '',
    aboutOpenStaxLong30: '',
    aboutOpenStaxLong25: ''
  };
  if (!fs.existsSync(f03)) return templates;
  const wb = XLSX.readFile(f03);
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['1. Đầu sách'], { header: 1, defval: '' });
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const type = normSpace(r[1]);
    const sug = normSpace(r[8]);
    const note = normSpace(r[10]);
    if (type.includes('Về OpenStax') && sug) {
      if (/chuẩn ngắn/i.test(note) && !templates.aboutOpenStaxShort) templates.aboutOpenStaxShort = sug;
      else if (/hơn 30 đầu sách/i.test(note) && !templates.aboutOpenStaxLong30) templates.aboutOpenStaxLong30 = sug;
      else if (/hơn 25 đầu sách/i.test(note) && !templates.aboutOpenStaxLong25) templates.aboutOpenStaxLong25 = sug;
    }
  }
  return templates;
}

function buildGlobalStyleRules() {
  const prefaceTemplates = extractFrozenPrefaceTemplates();
  const rules = {
    version: '2.1.0',
    mode: 'ZERO_HITL_AUTONOMOUS',
    generatedAt: new Date().toISOString(),
    bookNaming: {
      ruleSource: '01 – Đổi tên sách trên trang chủ.xlsx',
      generalCasing: 'Sentence case: chỉ viết hoa chữ cái đầu nhan đề và tên riêng.',
      prefixSubjectCapitalization: {
        prefixes: ['Nhập môn ', 'Nguyên lý '],
        rule: 'Viết hoa chữ cái đầu tiên của cụm tên ngành đứng ngay sau "Nhập môn" hoặc "Nguyên lý" (vd: "Nhập môn Khoa học máy tính", "Nguyên lý Kế toán tài chính", "Nguyên lý Marketing").'
      },
      editionFormat: '(Ấn bản N) — cấm "(2e)", "(3e)", "(Tái bản lần thứ 2)".',
      volumeFormat: '(Tập N) — đặt trong ngoặc đơn, viết hoa "Tập".'
    },
    openstaxCategories: [
      { field: 'Kinh doanh', fieldSlug: 'kinh-doanh', openstax: 'Business' },
      { field: 'Khoa học xã hội', fieldSlug: 'khoa-hoc-xa-hoi', openstax: 'Social Sciences' },
      { field: 'Toán học', fieldSlug: 'toan-hoc', openstax: 'Math' },
      { field: 'Khoa học máy tính', fieldSlug: 'khoa-hoc-may-tinh', openstax: 'Computer Science' },
      { field: 'Khoa học tự nhiên', fieldSlug: 'khoa-hoc-tu-nhien', openstax: 'Science' },
      { field: 'Nhân văn', fieldSlug: 'nhan-van', openstax: 'Humanities' }
    ],
    threeRegionStructure: {
      ruleSource: '03 – Sửa nội dung trong sách_ Đầu sách, Chương, Cuối sách.xlsx',
      frontMatter: {
        firstTocTitle: 'Lời nói đầu',
        artAttributionHeading: 'Ghi công hình ảnh',
        prefaceTemplates
      },
      chapters: {
        introPageTitle: 'Giới thiệu',
        chapterOutlineBoxTitle: 'Đề cương chương',
        unitIntroTitle: 'Giới thiệu phần',
        learningObjectivesLeadIn: 'Đến cuối phần này, bạn sẽ có thể:',
        chapterTitleRules: 'Sentence case; bỏ "Chương N:" ở đầu tên chương; không dùng ký tự "&"; khớp 100% giữa toc.json, đầu trang, Đề cương chương, Tóm tắt chương và dẫn chiếu chéo.'
      },
      backMatter: {
        appendixGroupTitle: 'Phụ lục',
        appendixPageFormat: 'Phụ lục {letter}: {titleVi}',
        answerKeyGroupTitle: 'Đáp án',
        answerKeyChildFormat: 'Chương {N}',
        referencesTitle: 'Tài liệu tham khảo',
        indexPolicy: 'KHÔNG dịch Chỉ mục (Index) theo quy định dự án.'
      }
    },
    currency: {
      lockedFormat: 'NUMBER_PLUS_USD',
      rule: 'Luôn ghi "số + USD" (vd: "100 USD", "27.000 USD", "892,50 USD") đồng bộ trên thân văn, bảng biểu, MathML và hình ảnh. Không để sót ký hiệu "$" ở phía tiếng Việt. Chỉ giữ "đô la" khi chỉ tên đồng tiền nói chung ("đô la Mỹ lên giá", "một đô la hôm nay").'
    },
    numbersAndUnits: {
      decimalSeparator: ',',
      thousandsSeparator: '.',
      thousandsMinDigits: 4,
      thousandsExceptions: 'Không chèn dấu chấm cho năm (2026), mã số, số điều luật, số hiệu hình/bảng/chương.',
      coordinateSeparatorWhenDecimal: ';',
      percentFormat: 'Viết liền không khoảng trắng: 15%, 36,4%.',
      unitSpacing: 'Cách số đúng 1 khoảng trắng: 50 kg, 30,0 °C, 1 m, 1 lít (cấm "50-kg", "độ °C", "kgm", cấm đổi "mL" thành "ML").',
      unitCasing: 'Tên đơn vị tiếng Việt viết thường theo Nghị định 86/2012/NĐ-CP (kelvin, joule, pascal, newton, watt, hertz, dalton).',
      imperialUnitsPolicy: 'Giữ nguyên con số hệ đo Anh để không sai đáp án bài tập; chỉ dịch tên đơn vị (dặm, pound, gallon, dặm/giờ, bỏ dấu chấm sau "in").',
      centuries: 'Luôn viết bằng chữ số La Mã: thế kỷ XVIII (cấm "thế kỷ 18", "thế kỷ thứ 18").',
      dates: 'Định dạng Việt Nam: ngày/tháng/năm (không để MM/DD/YYYY trong bảng/văn bản).',
      eras: 'BCE → TCN, CE → CN, c./circa → k./khoảng.'
    },
    languageAndStyle: {
      forbidEmDash: true,
      emDashRule: 'TUYỆT ĐỐI KHÔNG dùng dấu gạch ngang dài (—) trong thân văn tiếng Việt. Thay bằng dấu phẩy, hai chấm, ngoặc đơn, hoặc tách câu.',
      orthographyIY: {
        standard: 'QĐ 1989/QĐ-BGDĐT',
        rule: 'Thống nhất viết "i" sau phụ âm đầu (kì, kĩ, lí, mĩ, tỉ: chu kì, kì đầu, kĩ thuật, vật lí, sinh lí, tỉ lệ, ti thể, kí sinh, phân li, cách li), trừ tên riêng (Hoa Kỳ, Mỹ). Tuyệt đối không dùng lẫn i/y trong cùng cuốn.'
      },
      usNaming: {
        hoaKy: 'Tên cơ quan nhà nước, luật pháp, thể chế, hiến pháp, văn kiện nhà nước, số liệu thống kê vĩ mô quốc gia, tên đầy đủ "Hợp chúng quốc Hoa Kỳ".',
        my: 'Mặc định cho con người, doanh nghiệp, thị trường, văn hóa, địa danh, "đô la Mỹ".'
      },
      pronouns: 'Xưng hô nhất quán "bạn" (you) và "chúng ta" (we); dùng "chúng tôi" khi tác giả tự nói về nhóm biên soạn.',
      antiAIese: {
        maxRecommendedSentenceWords: 55,
        forbidMergingMultipleSentences: true,
        preserveModality: ['may', 'might', 'perhaps', 'potentially', 'some', 'often', 'typically'],
        bannedFillerClichés: ['bài toán', 'bệ phóng', 'lăng kính', 'tay chơi lớn', 'ngọn hải đăng']
      },
      capitalization: {
        headingsAndLabels: 'Sentence case — cấm Title Case kiểu tiếng Anh; cấm mở ngoặc tiếng Anh thừa "(English)" trong tiêu đề/ToC.',
        midSentence: 'Viết thường toàn bộ thuật ngữ và danh từ chung giữa câu; chỉ viết hoa tên riêng.',
        keyTermsDefinitions: 'Viết hoa chữ cái đầu định nghĩa, không dấu chấm cuối (nhất quán toàn sách).'
      }
    },
    doNotTranslateZones: [
      'Tên công ty, doanh nghiệp nước ngoài (giữ nguyên tiếng Anh, KHÔNG tự thêm "Công ty" hay "Công ty cổ phần" phía trước).',
      'Toàn bộ mục Tài liệu tham khảo (References) và Ghi chú cuối chương (Endnotes): giữ nguyên tên tác giả, bài báo, sách, tạp chí, nhà xuất bản.',
      'Mã nguồn (code, pre), tên biến, hàm lập trình, tên hàm/menu Excel, lệnh R/Python/SQL.',
      'Đường dẫn URL (giữ nguyên 100% ký tự và hoa/thường).',
      'Danh pháp khoa học hai phần Latin in nghiêng (Homo sapiens, Escherichia coli...).',
      'Ký hiệu SI, ký hiệu toán học/hóa học chuẩn quốc tế (sin, cos, lim, mol, pH, DNA, RNA, ATP, H2O, CO2...).'
    ],
    imageStandardCriteria: 13
  };

  fs.writeFileSync(path.join(STANDARDS_DIR, 'global-style-rules.json'), JSON.stringify(rules, null, 2), 'utf8');
  console.log(`✅ [global-style-rules] Đã xuất bộ quy chuẩn cứng toàn dự án (kèm mẫu Lời nói đầu đóng băng)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────
console.log('🔨 Đang tổng hợp Kho Chân lý Theo Lĩnh vực (Domain Truth Packs v2.1)...\n');
buildDomainGlossaries();
buildSystemTerms();
buildGlobalStyleRules();
console.log('\n🎉 Hoàn tất biên dịch Kho Chân lý tại:', STANDARDS_DIR);
