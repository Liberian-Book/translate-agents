'use strict';
/**
 * translate-agents/pipeline-v2/paths_v2.js
 * Giải quyết đường dẫn di động (Portable Path Resolver) cho Phase 2 v2.1:
 *   - Hoạt động đồng bộ trong cả 2 chế độ:
 *     (1) Clone độc lập repo `Liberian-Book/translate-agents` (dùng `bot-web/` và `books/<slug>/` ngay trong repo)
 *     (2) Workspace đa thư mục hiện tại (tự nhận diện `../<slug>/` hoặc `../bot-preview/` nếu tồn tại)
 */

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const PARENT_ROOT = path.resolve(REPO_ROOT, '..');
const STANDARDS_DIR = path.join(REPO_ROOT, 'standards');

function resolveBotDir(cliBotDir) {
  if (cliBotDir) return path.resolve(cliBotDir);
  if (process.env.BOT_DIR) return path.resolve(process.env.BOT_DIR);
  const siblingWebSite = path.join(PARENT_ROOT, 'web-site');
  if (fs.existsSync(path.join(siblingWebSite, 'data', 'books', 'books.json'))) {
    return siblingWebSite;
  }
  const parentBot = path.join(PARENT_ROOT, 'bot-preview');
  if (fs.existsSync(path.join(parentBot, 'data', 'books', 'books.json'))) {
    return parentBot;
  }
  const inRepoBot = path.join(REPO_ROOT, 'bot-web');
  if (fs.existsSync(path.join(inRepoBot, 'data', 'books', 'books.json'))) {
    return inRepoBot;
  }
  return siblingWebSite;
}

function resolveBookDir(bookSlug, cliBooksRoot) {
  if (cliBooksRoot) return path.join(path.resolve(cliBooksRoot), bookSlug);
  if (process.env.BOOKS_ROOT) return path.join(path.resolve(process.env.BOOKS_ROOT), bookSlug);
  const inRepoBook = path.join(REPO_ROOT, 'books', bookSlug);
  if (fs.existsSync(inRepoBook)) return inRepoBook;
  const parentBook = path.join(PARENT_ROOT, bookSlug);
  if (fs.existsSync(parentBook)) return parentBook;
  return inRepoBook;
}

function loadEnv() {
  let dotenv = null;
  try {
    dotenv = require(path.join(REPO_ROOT, 'node_modules', 'dotenv'));
  } catch (_) {
    try { dotenv = require('dotenv'); } catch (__) {}
  }
  if (!dotenv) return;
  const repoEnv = path.join(REPO_ROOT, '.env');
  const parentEnv = path.join(PARENT_ROOT, '.env');
  if (fs.existsSync(repoEnv)) dotenv.config({ path: repoEnv });
  if (fs.existsSync(parentEnv)) dotenv.config({ path: parentEnv });
}

function loadSharp() {
  const candidates = [
    path.join(REPO_ROOT, 'node_modules', 'sharp'),
    'sharp',
    path.join(PARENT_ROOT, 'liberosis-review', 'node_modules', 'sharp')
  ];
  for (const c of candidates) {
    try { return require(c); } catch (_) {}
  }
  return null;
}

function detectChromeExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined; // Cho phép Puppeteer tự dùng Chromium đi kèm
}

module.exports = {
  REPO_ROOT,
  PARENT_ROOT,
  WORKSPACE_ROOT: PARENT_ROOT,
  STANDARDS_DIR,
  resolveBotDir,
  resolveBookDir,
  loadEnv,
  loadSharp,
  detectChromeExecutable
};

