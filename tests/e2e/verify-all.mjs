// Pragmatic Playwright E2E smoke, feature, offline & screenshot runner for Hoerlabor Pocket.
// Starts a zero-dependency local HTTP server, runs browser unit tests + mobile (390x844)
// flows with fake audio capture, verifies zero console/page errors, and saves screenshots.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { zipSync, strToU8 } from '../../vendor/fflate.esm.js';
import { encodeWAV16 } from '../../core/audio/dsp.js';
import { ensureFixtures } from './make-fixture-wav.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const TMP_DIR = path.join(__dirname, '.tmp');
const SHOTS_DIR = path.join(ROOT, 'docs', 'screenshots');
const PC_SAMPLE_ZIP = 'C:\\Users\\Nico-\\Documents\\Hoerlabor-PC\\out\\looper_real_3songs.zip';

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

// Build a tiny synthetic loop package ZIP (with WAV audio matching our fake A4=440 Hz capture)
// so E2E recording+scoring works deterministically even on a clean checkout.
function createSyntheticLoopZip(outPath) {
  const sr = 16000;
  const len = Math.round(2.4 * sr);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  const wav = new Uint8Array(encodeWAV16(pcm, sr));
  const manifest = {
    format: 'hoerlabor-loops',
    version: 1,
    created: new Date().toISOString(),
    person: 'nico',
    loops: [
      {
        id: 'e2e_a4_match',
        artist: 'Test Lab',
        title: 'A4 Match Song',
        line_index: 0,
        line_text: 'Halte A vier klar',
        start_s: 0,
        end_s: 2.2,
        preroll_s: 0.3,
        bpm: 120,
        oktave_pruefen: false,
        syllables: [
          { text: 'Hal', start_s: 0.3, dur_s: 0.45, midi: 69, golden: false, word_start: true },
          { text: 'te', start_s: 0.75, dur_s: 0.45, midi: 69, golden: false, word_start: false },
          { text: 'A4', start_s: 1.2, dur_s: 0.5, midi: 69, golden: true, word_start: true },
        ],
        files: { mix: 'audio/e2e_a4_mix.wav', vocals: 'audio/e2e_a4_voc.wav' },
        flow_tip: {
          atemzeichen: 'Ruhig vor „Halte“ atmen.',
          silben_gruppen: 'Hal-te | A4.',
          tipp: 'Schmal im Twang bleiben.',
        },
      },
      {
        id: 'e2e_c4_detuned',
        artist: 'Test Lab',
        title: 'Detuned Target',
        line_index: 1,
        line_text: 'Tiefer Zielton C4',
        start_s: 0,
        end_s: 2.0,
        preroll_s: 0.3,
        bpm: 120,
        oktave_pruefen: false,
        syllables: [
          { text: 'Tief', start_s: 0.3, dur_s: 0.6, midi: 60, golden: false, word_start: true },
          { text: 'C4', start_s: 0.9, dur_s: 0.6, midi: 60, golden: false, word_start: true },
        ],
        files: { mix: 'audio/e2e_c4_mix.wav' },
        flow_tip: { atemzeichen: '', silben_gruppen: '', tipp: '' },
      },
    ],
  };
  const zip = zipSync({
    'loops.json': strToU8(JSON.stringify(manifest, null, 2)),
    'audio/e2e_a4_mix.wav': wav,
    'audio/e2e_a4_voc.wav': wav,
    'audio/e2e_c4_mix.wav': wav,
  });
  fs.writeFileSync(outPath, zip);
  return outPath;
}

function createSyntheticSongcardsZip(outPath, { tipText = 'Schmal im Twang bleiben.' } = {}) {
  const sr = 16000;
  const len = Math.round(2.5 * sr);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    pcm[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr);
  }
  const wav = new Uint8Array(encodeWAV16(pcm, sr));
  const manifest = {
    format: 'hoerlabor-songcards',
    version: 1,
    created: new Date().toISOString(),
    songs: [
      {
        song_id: 'e2e_bonjovi_life',
        artist: 'Bon Jovi',
        title: "It's My Life",
        mode: 'Twang',
        oktave_pruefen: false,
        transpose: 0,
        cards: [
          {
            id: 'e2e_sc_life_h1',
            type: 'high',
            person: 'beide',
            word: 'life',
            line: "It's my life, it's now or never",
            start_s: 12.4,
            dur_s: 0.72,
            midi: 69,
            note: 'A4',
            hints: {
              held_vowel_ipa: 'aɪ',
              vokal_id: 'aI',
              halte_vokal_hinweis: 'Offenes „ah“ /a/ halten, Kiefer locker.',
              diphthong_split: '90 % „ah“ → am Ende kurzes „i“.',
              konsonant_hinweis: 'End-„f“ weich erst beim Loslassen.',
              tipp: tipText,
            },
            audio: 'audio/e2e_sc_life_h1.wav',
          },
          {
            id: 'e2e_sc_life_h2',
            type: 'high',
            person: 'nico',
            word: 'never',
            line: "It's now or never",
            start_s: 14.0,
            dur_s: 0.65,
            midi: 72,
            note: 'C5',
            hints: {
              held_vowel_ipa: 'ɛ',
              vokal_id: 'E',
              halte_vokal_hinweis: 'Offenes „eh“ wie Bett halten.',
              diphthong_split: '',
              konsonant_hinweis: 'Weiches „v“ ohne Druck.',
              tipp: 'Magengrubenanker vor dem Sprung.',
            },
            audio: 'audio/e2e_sc_life_h2.wav',
          },
          {
            id: 'e2e_sc_life_f1',
            type: 'flow',
            person: 'beide',
            word: '',
            line: "It's my life it's now or never I ain't gonna live forever",
            start_s: 12.0,
            dur_s: 3.1,
            midi: 0,
            note: '',
            hints: {
              atemzeichen: "It's my life | it's now or never | I ain't gonna live forever",
              silben_gruppen: "It's my LIFE · it's NOW or ne-ver · I ain't gon-na LIVE for-e-ver",
              aussprache: ["ain't → ehnt", 'gonna → gan-na'],
              tipp: 'Konsonanten klein halten und auf dem Puls bleiben.',
            },
            audio: '',
          },
        ],
      },
    ],
  };
  const zip = zipSync({
    'cards.json': strToU8(JSON.stringify(manifest, null, 2)),
    'audio/e2e_sc_life_h1.wav': wav,
    'audio/e2e_sc_life_h2.wav': wav,
  });
  fs.writeFileSync(outPath, zip);
  return outPath;
}

function createLegacyBackupZip(outPath) {
  const manifest = {
    app: 'hoerlabor-pocket',
    version: '1.0.0',
    person: 'nico',
    created: '2026-10-01T12:00:00.000Z',
    items: [
      {
        id: 'legacy_log_1',
        type: 'evening_log',
        module: 'M-C',
        timestamp: '2026-10-01T21:00:00.000Z',
        values: { freshness: 4, singMinutes: 18, note: 'Alt-Backup-Import Test' },
        files: [],
        ai_feedback: null,
      },
    ],
  };
  const zip = zipSync({ 'session.json': strToU8(JSON.stringify(manifest, null, 2)) });
  fs.writeFileSync(outPath, zip);
  return outPath;
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const { a4Path } = ensureFixtures(TMP_DIR);
  const synthLoopZip = createSyntheticLoopZip(path.join(TMP_DIR, 'synth_loops.zip'));
  const synthCardsZipV1 = createSyntheticSongcardsZip(path.join(TMP_DIR, 'synth_songcards_v1.zip'), {
    tipText: 'Schmal im Twang bleiben.',
  });
  const synthCardsZipV2 = createSyntheticSongcardsZip(path.join(TMP_DIR, 'synth_songcards_v2.zip'), {
    tipText: 'Aktualisierter Tipp nach Re-Import.',
  });
  const legacyZip = createLegacyBackupZip(path.join(TMP_DIR, 'legacy_backup.zip'));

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

    // 1. Browser unit tests (all 13 tests)
    await page.goto(`${url}/tests/index.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => {
      const txt = document.body.innerText || '';
      return txt.includes('bestanden') || txt.includes('passed') || txt.includes('FAIL');
    }, { timeout: 15000 });
    const unitSummary = await page.evaluate(() => document.body.innerText);
    assert(!unitSummary.includes('FAIL'), `Browser unit tests failed:\n${unitSummary}`);
    console.log('[E2E] Browser unit tests: PASS');

    // 2. Main app boot + Live A4 check
    await page.goto(`${url}/#live`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.section-title', { timeout: 10000 });
    const micBtn = page.locator('button', { hasText: /Mikro starten/i }).first();
    if (await micBtn.isVisible()) {
      await micBtn.click();
      await page.waitForTimeout(1300);
    }
    const liveText = await page.locator('#app-main').innerText();
    assert(liveText.includes('A4'), `Live view did not detect A4:\n${liveText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-live.png') });
    console.log('[E2E] Live A4 detection: PASS');

    // 3. New grouped navigation ("Mehr"-Sheet) + 5 primary tabs
    const navCount = await page.locator('#app-nav .nav-item').count();
    assert(navCount === 6, `Expected 5 primary tabs + Mehr (=6), got ${navCount}`);
    await page.locator('#btn-nav-more').click();
    await page.waitForTimeout(250);
    const sheetText = await page.locator('#more-sheet').innerText();
    assert(sheetText.includes('SONG-TRAINING') || sheetText.includes('Song-Training'), 'Mehr sheet missing Song-Training group');
    assert(sheetText.includes('SPIELE') || sheetText.includes('Spiele'), 'Mehr sheet missing Spiele group');
    assert(sheetText.includes('SYSTEM') || sheetText.includes('System'), 'Mehr sheet missing System group');
    await page.screenshot({ path: path.join(SHOTS_DIR, '11-more-sheet.png') });
    await page.locator('#btn-close-more').click();
    console.log('[E2E] Grouped navigation + Mehr sheet: PASS');

    // 4. Baseline modules regression check + screenshots
    const baselineRoutes = [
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
    for (const r of baselineRoutes) {
      await page.evaluate((id) => window.__HOERLABOR__.navigate(id), r.id);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS_DIR, r.shot) });
    }

    // 5. Legacy v1.0.0 export ZIP still imports cleanly via Settings
    await page.setInputFiles('#inp-import-json', legacyZip);
    await page.waitForTimeout(450);
    const toastLegacy = await page.locator('#toast').innerText();
    assert(toastLegacy.includes('Backup importiert'), `Legacy backup ZIP failed to import: ${toastLegacy}`);
    console.log('[E2E] Legacy v1.0.0 export ZIP import: PASS');

    // 6. Diagnose & Kalibrier-Assistent
    await page.locator('#btn-open-diagnose').click();
    await page.waitForTimeout(350);
    const diagText = await page.locator('#app-main').innerText();
    assert(diagText.includes('Round-Trip-Latenztest') && diagText.includes('Ring-Kalibrier-Assistent'), 'Diagnose sections missing');
    // Save a device latency value & verify it persists
    await page.fill('#inp-lat-manual', '95');
    await page.locator('#btn-lat-save').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#diag-lat-badge').innerText()).includes('95 ms'), 'Latency badge did not update');
    await page.screenshot({ path: path.join(SHOTS_DIR, '12-diagnose.png') });
    console.log('[E2E] Diagnose & Calibration page: PASS');

    // 7. Looper M-K: import synthetic + real 3-song ZIP (if present), play @ 75% WSOLA, record & score, Gold link
    await page.evaluate(() => window.__HOERLABOR__.navigate('looper'));
    await page.waitForTimeout(300);
    await page.setInputFiles('#looper-import-file', synthLoopZip);
    await page.waitForTimeout(500);
    if (fs.existsSync(PC_SAMPLE_ZIP)) {
      await page.setInputFiles('#looper-import-file', PC_SAMPLE_ZIP);
      await page.waitForTimeout(700);
    }
    const libText = await page.locator('#app-main').innerText();
    assert(libText.includes('A4 Match Song') && libText.includes('Guide ✓'), `Imported loops not visible:\n${libText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '13-looper-library.png') });

    // Open matching A4 loop
    await page.locator('[data-open-loop]', { hasText: /Halte A vier klar/i }).click();
    await page.waitForTimeout(350);
    const playerText = await page.locator('#app-main').innerText();
    assert(playerText.includes('Latenz-Ausgleich: 95 ms'), `Looper did not pick up saved 95 ms latency:\n${playerText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '14-looper-player.png') });

    // Switch tempo to 75% (WSOLA) and start/stop playback
    await page.locator('[data-tempo="75"]').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-looper-play').click();
    await page.waitForTimeout(700);
    await page.locator('#btn-looper-play').click();
    await page.waitForTimeout(250);
    console.log('[E2E] Looper 75% WSOLA playback: PASS');

    // Back to 100%, turn off count-in for fast deterministic recording pass against A4 fake audio
    await page.locator('[data-tempo="100"]').click();
    await page.waitForTimeout(200);
    await page.locator('#chk-countin').uncheck();
    await page.locator('#btn-looper-rec').click();
    await page.waitForTimeout(3200);
    const scoredText = await page.locator('#app-main').innerText();
    assert(scoredText.includes('Letzter Versuch') && scoredText.includes('100 %'), `Matching A4 take should score high:\n${scoredText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '15-looper-scored.png') });

    // Save sustained syllable as Gold-Take -> verify it appears in vokalmap
    await page.locator('#btn-save-gold-syl').click();
    await page.waitForTimeout(400);
    assert((await page.locator('#toast').innerText()).includes('Gold-Take'), 'Gold-Take toast missing');
    console.log('[E2E] Looper record + high score + Gold-Take link: PASS');

    // 7b. Song-Karten M-J: import -> training -> sing (5s A4 fake take) -> getroffen ✓ -> Gold in vokalmap -> A5 link -> re-import keeps progress
    await page.evaluate(() => window.__HOERLABOR__.navigate('songkarten'));
    await page.waitForTimeout(300);
    await page.setInputFiles('#sc-import-file', synthCardsZipV1);
    await page.waitForTimeout(500);
    const scInitText = await page.locator('#app-main').innerText();
    assert(scInitText.includes('life') && scInitText.includes('A4'), `Song-Karten card not rendered:\n${scInitText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '16-songkarten-training.png') });

    // Play snippet, then record ~1.8s (stop manually for fast deterministic E2E) on A4 card -> "getroffen ✓"
    await page.locator('#btn-sc-snippet').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-sc-sing').click();
    await page.waitForTimeout(1600);
    await page.locator('#btn-sc-sing').click();
    await page.waitForTimeout(450);
    const scScoredText = await page.locator('#app-main').innerText();
    assert(scScoredText.includes('getroffen ✓'), `Song-Karten A4 take did not report getroffen:\n${scScoredText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '17-songkarten-scored.png') });

    // Save Gold-Take & A5 Challenge card
    await page.locator('#btn-sc-gold').click();
    await page.waitForTimeout(350);
    assert((await page.locator('#toast').innerText()).includes('Gold-Take'), 'Song-Karten Gold-Take toast missing');
    await page.locator('#btn-sc-a5-link').click();
    await page.waitForTimeout(350);
    assert((await page.locator('#toast').innerText()).includes('A5-Challenge-Karte'), 'A5 link toast missing');

    // Rate "life" as "Sitzt" (advances to "never" @ C5), verify "never" gives "zu tief" on A4 fake audio
    await page.locator('#btn-sc-rate-sitzt').click();
    await page.waitForTimeout(350);
    assert((await page.locator('#sc-card-word').innerText()).toLowerCase() === 'never', 'Did not advance to next due card');
    await page.locator('#btn-sc-sing').click();
    await page.waitForTimeout(1400);
    await page.locator('#btn-sc-sing').click();
    await page.waitForTimeout(400);
    const scLowText = await page.locator('#app-main').innerText();
    assert(scLowText.includes('zu tief'), `A4 take on C5 card should say zu tief:\n${scLowText}`);

    // Re-import v2 ZIP -> verify "Sitzt: 1" progress preserved AND updated hint text applied!
    await page.setInputFiles('#sc-import-file', synthCardsZipV2);
    await page.waitForTimeout(500);
    const scAfterReimport = await page.locator('#app-main').innerText();
    assert(scAfterReimport.includes('Sitzt: 1'), `Re-import lost Sitzt progress:\n${scAfterReimport}`);

    // Verify Songs, Vokale & Vor dem Song views + screenshots
    await page.locator('[data-sctab="songs"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-open-song="e2e_bonjovi_life"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS_DIR, '18-songkarten-songs.png') });

    // Click "life" card from song detail -> verify updated v2 hint text is present!
    await page.locator('[data-practice-card="e2e_sc_life_h1"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#app-main').innerText()).includes('Aktualisierter Tipp nach Re-Import.'), 'Re-import did not update card hints');

    await page.locator('[data-sctab="vokale"]').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS_DIR, '19-songkarten-vokale.png') });

    await page.locator('[data-sctab="vor_dem_song"]').click();
    await page.waitForTimeout(250);
    const flowViewText = await page.locator('#app-main').innerText();
    assert(flowViewText.includes('gonna') && flowViewText.includes('Bildschirm an'), 'Vor dem Song view missing flow hints');
    await page.screenshot({ path: path.join(SHOTS_DIR, '20-songkarten-flow.png') });

    // Verify Gold-Take from Song-Karten shows up in Vokal-Map (aI @ A4)
    await page.evaluate(() => window.__HOERLABOR__.navigate('vokalmap', { vowelId: 'aI', pitchNote: 'A4' }));
    await page.waitForTimeout(350);
    const vmapText = await page.locator('#app-main').innerText();
    assert(vmapText.includes('Song-Karte: life'), `Song-Karten Gold-Take not visible in vokalmap:\n${vmapText}`);

    // Verify A5 Challenge card shows up in karten (M-G)
    await page.evaluate(() => window.__HOERLABOR__.navigate('karten'));
    await page.waitForTimeout(350);
    const kartenText = await page.locator('#app-main').innerText();
    assert(kartenText.includes("life (A4) – It's My Life"), `A5 Challenge card from Song-Karten not visible in karten:\n${kartenText}`);
    console.log('[E2E] Song-Karten (import, sing/hit/low, Gold->Vokalmap, A5->Karten, re-import progress, 4 views): PASS');

    // 7c. Duo-Spiele M-L: complete evening smoke run + mock AI + Ampel yellow -> Pause -> Reset -> Bingo line -> Summary in M-C log
    await page.evaluate(() => {
      window.__HOERLABOR__.aiClient.transport = async ({ body }) => {
        const schema = body?.generationConfig?.responseSchema;
        let payload = {};
        if (schema?.properties?.freier) {
          payload = {
            freier: 'A',
            gehört: [
              { take: 'A', zeit: '0:01–0:02', text: 'Ruhiger, offener Ansatz ohne Druck.' },
              { take: 'B', zeit: '0:01–0:02', text: 'Etwas enger im Ansatz.' },
            ],
            worauf_achten: 'Auf den lockeren Kiefer beim ersten Vokal achten.',
          };
        } else if (schema?.properties?.tipp) {
          payload = { tipp: 'Entspannter Pop-Groove mit klarem Refrain-Sprung nach oben.' };
        } else if (schema?.properties?.cards) {
          payload = {
            deck: 'roulette',
            cards: [
              {
                titel: 'Mock-Bühnen-Twang',
                anweisung: 'Schmal und charmant nach vorn singen.',
                alternative: 'Leiser im lockeren Neutral.',
              },
            ],
          };
        }
        return {
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
          usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 80, thoughtsTokenCount: 60 },
        };
      };
    });

    await page.evaluate(() => window.__HOERLABOR__.navigate('duo'));
    await page.waitForTimeout(350);
    await page.fill('#inp-duo-guests', 'Lisa');
    await page.locator('#btn-duo-start-evening').click();
    await page.waitForTimeout(350);
    const duoHubText = await page.locator('#app-main').innerText();
    assert(duoHubText.includes('Abend läuft') && duoHubText.includes('Lisa') && duoHubText.includes('Song-Challenge'), `Duo hub failed:\n${duoHubText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '21-duo-hub.png') });

    // Game 1: Technik-Roulette (privacy -> flip card -> guess -> reveal)
    await page.locator('[data-duo-game="roulette"]').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-roul-draw').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#app-main').innerText()).includes('Handy zu'), 'Roulette privacy screen missing');
    await page.locator('#btn-roul-show-card').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS_DIR, '22-duo-roulette-card.png') });
    await page.locator('#btn-roul-hide').click();
    await page.waitForTimeout(250);
    await page.locator('[data-roul-guess]').first().click();
    await page.waitForTimeout(300);
    assert((await page.locator('#app-main').innerText()).includes('Nächste Runde'), 'Roulette reveal failed');
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Game 2: Sofa-Regisseur + Regie-Joker
    await page.locator('[data-duo-game="regisseur"]').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-reg-draw').click();
    await page.waitForTimeout(200);
    await page.locator('#btn-reg-show').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#app-main').innerText()).includes('Regie-Karte'), 'Regisseur card missing');
    await page.locator('#btn-reg-hide').click();
    await page.waitForTimeout(200);
    await page.locator('[data-use-joker="nico"]').click();
    await page.waitForTimeout(250);
    assert(await page.locator('#duo-joker-reveal').isVisible(), 'Regie-Joker did not reveal');
    await page.locator('#btn-reg-done-hit').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Game 4: Echo-Battle (co-op with fake audio -> sensible score)
    await page.locator('[data-duo-game="echo"]').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-echo-play').click();
    await page.waitForSelector('#btn-echo-sing', { timeout: 8000 });
    // Player 1 sings ~900ms, stops manually
    await page.locator('#btn-echo-sing').click();
    await page.waitForTimeout(900);
    await page.locator('#btn-echo-stop-sing').click();
    await page.waitForTimeout(250);
    // Player 2 sings ~900ms, stops manually
    await page.locator('#btn-echo-sing').click();
    await page.waitForTimeout(900);
    await page.locator('#btn-echo-stop-sing').click();
    await page.waitForTimeout(300);
    const echoText = await page.locator('#app-main').innerText();
    assert(echoText.includes('%') && echoText.includes('Nächste Echo-Runde'), `Echo-Battle score missing:\n${echoText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '23-duo-echo.png') });
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Game 3: Blind-A/B-Quiz (uses audio takes already recorded by Looper & Song-Karten) + Mock AI explanation
    await page.locator('[data-duo-game="quiz"]').click();
    await page.waitForTimeout(350);
    await page.locator('#btn-quiz-play-a').click();
    await page.waitForTimeout(200);
    await page.locator('[data-quiz-pick="nico:A"]').click();
    await page.locator('[data-quiz-pick="thomas:A"]').click();
    await page.locator('#btn-quiz-reveal').click();
    await page.waitForTimeout(300);
    assert(await page.locator('#quiz-reveal-box').isVisible(), 'Quiz reveal box missing');
    await page.locator('#btn-quiz-ai').click();
    await page.waitForTimeout(400);
    const quizAiText = await page.locator('#app-main').innerText();
    assert(quizAiText.includes('KI findet Take A freier'), `Quiz mock AI failed:\n${quizAiText}`);
    await page.screenshot({ path: path.join(SHOTS_DIR, '24-duo-quiz.png') });
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Game 5: Summ-Rätsel + Mock AI hint after 2 wrong guesses
    await page.locator('[data-duo-game="summ"]').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-summ-rec').click();
    await page.waitForTimeout(1000);
    await page.locator('#btn-summ-rec').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-summ-to-guess').click();
    await page.waitForTimeout(200);
    await page.locator('#btn-summ-wrong').click();
    await page.locator('#btn-summ-wrong').click();
    await page.waitForTimeout(200);
    await page.locator('#btn-summ-ai-hint').click();
    await page.waitForTimeout(350);
    assert((await page.locator('#app-main').innerText()).includes('Pop-Groove'), 'Summ mock AI hint missing');
    await page.locator('#btn-summ-to-reveal').click();
    await page.fill('#inp-summ-title', 'Wonderwall');
    await page.locator('#btn-summ-finish-hit').click();
    await page.waitForTimeout(250);
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Game 8: Song-Challenge (conditional on songkarten)
    await page.locator('[data-duo-game="songchallenge"]').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#app-main').innerText()).includes('Song-Challenge'), 'Song-Challenge failed');
    await page.locator('#btn-duosc-ok').click();
    await page.waitForTimeout(250);

    // Ampel Yellow -> Pausen-Spiel button -> Reset logged -> Ampel back to Green!
    await page.evaluate(() => window.__HOERLABOR__.navigate('ampel'));
    await page.waitForTimeout(300);
    await page.locator('[data-log-kind="heavy"]').click();
    await page.waitForTimeout(200);
    await page.locator('[data-log-kind="heavy"]').click();
    await page.waitForTimeout(300);
    assert((await page.locator('#ampel-circle').innerText()).includes('GELB'), 'Ampel did not turn GELB after 2x heavy');
    assert(await page.locator('#btn-open-pause-game').isVisible(), 'Pausen-Spiel button missing on yellow Ampel');
    await page.locator('#btn-open-pause-game').click();
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SHOTS_DIR, '25-duo-pausen.png') });
    await page.locator('#btn-pausen-log-reset').click();
    await page.waitForTimeout(350);
    // Confirm Ampel is back to GRÜN!
    await page.evaluate(() => window.__HOERLABOR__.navigate('ampel'));
    await page.waitForTimeout(300);
    assert((await page.locator('#ampel-circle').innerText()).includes('GRÜN'), 'Reset from Pausen-Spiel did not reset Ampel to GRÜN');

    // Game 6: Bingo 3x3 -> verify Reset auto-tick worked (mutex fix!) + complete top row line -> celebration
    await page.evaluate(() => window.__HOERLABOR__.navigate('duo', { game: 'bingo' }));
    await page.waitForTimeout(350);
    const resetCell = page.locator('.duo-bingo-cell', { hasText: /Reset eingehalten/i });
    if (await resetCell.count()) {
      const rCls = await resetCell.first().getAttribute('class');
      assert(rCls && rCls.includes('checked'), 'Bingo auto-tick for ampel:reset did not persist!');
    }
    // Tick top row [0, 1, 2] (only those not already auto-ticked)
    for (const idx of [0, 1, 2]) {
      const cell = page.locator(`[data-bingo-idx="${idx}"]`);
      const cls = await cell.getAttribute('class');
      if (!cls || !cls.includes('checked')) {
        await cell.click();
        await page.waitForTimeout(150);
      }
    }
    await page.waitForTimeout(250);
    assert(await page.locator('#duo-bingo-celebration').isVisible(), 'Bingo line celebration did not appear');
    await page.screenshot({ path: path.join(SHOTS_DIR, '26-duo-bingo.png') });
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // Deck Editor + Mock AI card generation review
    await page.locator('#btn-duo-decks').click();
    await page.waitForTimeout(300);
    await page.locator('#btn-deck-ai-gen').click();
    await page.waitForTimeout(350);
    assert(await page.locator('#duo-ai-review').isVisible(), 'AI card generation review missing');
    await page.locator('#btn-gen-commit').click();
    await page.waitForTimeout(250);
    assert((await page.locator('#app-main').innerText()).includes('Mock-Bühnen-Twang'), 'Committed AI card not in deck');
    await page.locator('#btn-duo-back').click();
    await page.waitForTimeout(250);

    // End Evening -> Summary card -> Copy to M-C Tagesform-Log -> Verify in M-C!
    await page.locator('#btn-duo-end-evening').click();
    await page.waitForTimeout(350);
    assert(await page.locator('#duo-summary-card').isVisible(), 'Evening summary card missing');
    await page.screenshot({ path: path.join(SHOTS_DIR, '27-duo-summary.png') });
    await page.locator('#btn-duo-copy-log').click();
    await page.waitForTimeout(350);
    await page.evaluate(() => window.__HOERLABOR__.navigate('log'));
    await page.waitForTimeout(350);
    const logAfterDuo = await page.locator('#app-main').innerText();
    assert(logAfterDuo.includes('Duo-Spiele-Abend'), `Duo evening summary missing in M-C log:\n${logAfterDuo}`);
    // Clear mock AI transport before offline check
    await page.evaluate(() => { window.__HOERLABOR__.aiClient.transport = null; });
    console.log('[E2E] Duo-Spiele full evening smoke run (8 games + mock AI + Ampel->Pause->Reset + Bingo + Log): PASS');

    // 8. Person switch Nico -> Thomas -> Nico
    await page.locator('.person-btn[data-person="thomas"]').click();
    await page.waitForTimeout(200);
    assert((await page.evaluate(() => window.__HOERLABOR__.appState.activePersonId)) === 'thomas', 'Person switch failed');
    await page.locator('.person-btn[data-person="nico"]').click();
    await page.waitForTimeout(200);

    // 9. Offline check: ensure SW is active, go offline, reload #looper, confirm loops still load & play
    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
      }
    });
    await page.waitForTimeout(600);
    await context.setOffline(true);
    await page.goto(`${url}/#looper`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-open-loop]', { timeout: 10000 });
    const offlineText = await page.locator('#app-main').innerText();
    assert(offlineText.includes('A4 Match Song'), 'Imported loops not available offline');
    await page.locator('[data-open-loop]', { hasText: /Halte A vier klar/i }).click();
    await page.waitForTimeout(300);
    await page.locator('#btn-looper-play').click();
    await page.waitForTimeout(500);
    await page.locator('#btn-looper-play').click();
    // Offline Song-Karten check too
    await page.goto(`${url}/#songkarten`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#sc-active-card', { timeout: 10000 });
    assert((await page.locator('#app-main').innerText()).includes("It's My Life"), 'Imported Song-Karten not available offline');
    // Offline Duo-Spiele check: decks load & AI button degrades gracefully ("offline – später")
    await page.goto(`${url}/#duo`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#btn-duo-decks', { timeout: 10000 });
    await page.locator('#btn-duo-decks').click();
    await page.waitForTimeout(300);
    await page.locator('#btn-deck-ai-gen').click();
    await page.waitForTimeout(250);
    const duoOfflineText = await page.locator('#app-main').innerText();
    assert(duoOfflineText.includes('Offline') && duoOfflineText.includes('später'), `Duo offline AI fallback missing:\n${duoOfflineText}`);
    await context.setOffline(false);
    console.log('[E2E] Offline SW reload + Looper, Song-Karten & Duo-Spiele: PASS');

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
