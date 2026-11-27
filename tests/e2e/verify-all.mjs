// Pragmatic Playwright E2E smoke & screenshot runner for Hoerlabor Pocket.
// Starts a zero-dependency local HTTP server, runs browser unit tests + mobile (390x844)
// smoke flows with fake audio capture, verifies zero console/page errors, and saves screenshots.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { ensureFixtures } from './make-fixture-wav.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const TMP_DIR = path.join(__dirname, '.tmp');
const SHOTS_DIR = path.join(ROOT, 'docs', 'screenshots');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  // Fallback to locally installed Playwright Chromium
  const pwRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    const dirs = fs.readdirSync(pwRoot).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const d of dirs) {
      for (const rel of ['chrome-win\\chrome.exe', 'chrome-win64\\chrome.exe']) {
        const exe = path.join(pwRoot, d, rel);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return undefined;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const { a4Path } = ensureFixtures(TMP_DIR);
  const { server, url } = await startStaticServer(ROOT);
  const executablePath = findBrowserExecutable();
  console.log(`E2E server: ${url} | browser: ${executablePath || 'default'}`);

  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${a4Path}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      permissions: ['microphone'],
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message || String(err));
    });

    // 1. Browser unit test page
    await page.goto(`${url}/tests/index.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => {
      const txt = document.body.innerText || '';
      return txt.includes('bestanden') || txt.includes('passed') || txt.includes('FAIL');
    }, { timeout: 15000 });
    const unitSummary = await page.evaluate(() => document.body.innerText);
    assert(!unitSummary.includes('FAIL'), `Browser unit tests failed:\n${unitSummary}`);
    console.log('[E2E] Browser unit tests: PASS');

    // 2. Main app boot + Live pitch check
    await page.goto(`${url}/#live`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.section-title', { timeout: 10000 });

    const micBtn = page.locator('button', { hasText: /Mikro starten/i }).first();
    if (await micBtn.isVisible()) {
      await micBtn.click();
      await page.waitForTimeout(1400);
    }
    const liveText = await page.locator('#app-main').innerText();
    assert(liveText.includes('A4'), `Live view did not detect A4 from fake audio:\n${liveText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-live.png') });
    console.log('[E2E] Live A4 detection + screenshot: PASS');

    // 3. Visit core modules via navigate() & capture baseline screenshots
    const routes = [
      { id: 'timer', shot: '02-timer.png' },
      { id: 'ampel', shot: '03-ampel.png' },
      { id: 'log', shot: '04-log.png' },
      { id: 'falsett', shot: '05-falsett.png' },
      { id: 'vokalmap', shot: '06-vokalmap.png' },
      { id: 'karten', shot: '07-karten.png' },
      { id: 'check', shot: '08-check.png' },
      { id: 'schnellcheck', shot: '09-schnellcheck.png' },
      { id: 'settings', shot: '10-settings.png' },
    ];

    for (const r of routes) {
      await page.evaluate((id) => window.__HOERLABOR__.navigate(id), r.id);
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(SHOTS_DIR, r.shot) });
    }
    console.log(`[E2E] Visited ${routes.length} baseline modules: PASS`);

    // 4. Person switch Nico -> Thomas -> Nico
    await page.locator('.person-btn[data-person="thomas"]').click();
    await page.waitForTimeout(250);
    const activeThomas = await page.evaluate(() => window.__HOERLABOR__.appState.activePersonId);
    assert(activeThomas === 'thomas', `Expected thomas, got ${activeThomas}`);
    await page.locator('.person-btn[data-person="nico"]').click();
    await page.waitForTimeout(200);
    console.log('[E2E] Person switch Nico <-> Thomas: PASS');

    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assert(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);
    console.log('[E2E] Zero console/page errors: PASS');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[E2E] FAILED:', err);
  process.exit(1);
});
